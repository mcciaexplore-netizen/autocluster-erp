/**
 * Filters for the Authority / Team dashboard tables (History, My requests, Team): port of the original
 * lib/advice/dashboard-filters.ts over `pa_requests`. Every condition here is only ever ANDed onto the
 * dashboard's server-side scope (lib/payadv/access/request-scope.ts + ./scope.ts), so a filter can narrow
 * what a person already sees but never widen it. Pure: it builds SQL and reads address-bar parameters, no database.
 *
 * Differences from the original, all because the pipeline is configurable: the stage filter also knows the
 * extra "Waiting on level N" tabs (see lib/payadv/pipeline.ts `stageCondition`), and the History tab's Decision
 * can also describe what an approval LEVEL decided (an approver sees their own decisions there).
 */
import { and, asc, desc, eq, gte, ilike, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { paRequests } from "../../../db/schema-payadv";
import { addCalendarDays } from "../date-time";
import { parseStageTab, stageCondition, type StageTab } from "../pipeline";
import { stageButtons } from "./stages";

export type { StageTab } from "../pipeline";

/** The stage filter never offers "All" as a stage: not choosing one means all. */
export type FilterStageTab = Exclude<StageTab, "all">;

/** The History tab's Decision column, exactly as it is shown there. */
export const DECISIONS = [
  { value: "recommended", label: "Recommended" },
  { value: "sent_back", label: "Sent Back" },
  { value: "rejected", label: "Rejected" },
] as const;
export type Decision = (typeof DECISIONS)[number]["value"];

/**
 * How the table (and the Excel report) is ordered. Not a filter: it never changes which rows show, only their
 * order. No sort means the dashboard's own default (oldest time in the current stage first, newest first on History).
 */
export const SORTS = [
  { value: "amount_desc", label: "Amount: High to Low" },
  { value: "amount_asc", label: "Amount: Low to High" },
  { value: "submitted_desc", label: "Submitted: Newest first" },
  { value: "submitted_asc", label: "Submitted: Oldest first" },
] as const;
export type DashboardSort = (typeof SORTS)[number]["value"];

export type DashboardFilters = { stage?: FilterStageTab; decision?: Decision; q?: string; dateFrom?: string; dateTo?: string; sort?: DashboardSort };

/** ORDER BY for a chosen sort; the submitted time breaks amount ties so the order is stable. */
export function dashboardOrderBy(sort: DashboardSort | undefined): SQL[] | undefined {
  switch (sort) {
    case "amount_desc": return [desc(paRequests.amount), desc(paRequests.submittedAt)];
    case "amount_asc": return [asc(paRequests.amount), desc(paRequests.submittedAt)];
    case "submitted_desc": return [desc(paRequests.submittedAt)];
    case "submitted_asc": return [asc(paRequests.submittedAt)];
    default: return undefined;
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string | undefined) => {
  if (!value || !DATE.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined;
};
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Reads the filters from the address bar; anything unknown or malformed is ignored. */
export function parseDashboardFilters(params: Record<string, string | string[] | undefined>, options: { decision: boolean }): DashboardFilters {
  const stage = parseStageTab(first(params.stage));
  const decision = first(params.decision);
  const q = first(params.q)?.trim().slice(0, 100);
  const sort = first(params.sort);
  return {
    stage: stage && stage !== "all" ? stage : undefined,
    decision: options.decision && DECISIONS.some((option) => option.value === decision) ? (decision as Decision) : undefined,
    q: q || undefined,
    dateFrom: validDate(first(params.dateFrom)),
    dateTo: validDate(first(params.dateTo)),
    sort: SORTS.find((option) => option.value === sort)?.value,
  };
}

/** Sort is deliberately left out: it reorders rows, it never hides any. */
export function hasActiveFilters(filters: DashboardFilters): boolean {
  return Boolean(filters.stage || filters.decision || filters.q || filters.dateFrom || filters.dateTo);
}

/** Who is looking at the History tab: their Recommending Authority (if any) and their member id (for approval-level decisions). */
export interface DecisionViewer {
  authorityId: string | null;
  memberId: string;
}

/** What the viewer's latest approval-level decision on a request was (a scalar subquery over pa_request_approvals). */
function myLevelDecision(memberId: string): SQL {
  return sql`(select a.decision from pa_request_approvals a
    where a.org_id = ${paRequests.orgId} and a.request_id = ${paRequests.id} and a.acted_by_member_id = ${memberId}
    order by a.acted_at desc limit 1)`;
}

/**
 * Decision as the History column shows it. For the Recommending Authority this is the original: Rejected when the
 * submission is finally rejected, else Recommended when the authority recommended it, else Sent Back. When the
 * request is not one the viewer recommends, it is what the viewer's approval level decided (Approved = Recommended).
 */
export function decisionCondition(decision: Decision, viewer?: DecisionViewer): SQL {
  const notRejected = ne(paRequests.status, "REJECTED");
  const authorityPart: SQL =
    decision === "rejected"
      ? sql`${paRequests.status} = 'REJECTED'`
      : decision === "recommended"
        ? and(notRejected, isNotNull(paRequests.authorityApprovedAt))!
        : and(notRejected, isNull(paRequests.authorityApprovedAt))!;
  if (!viewer) return authorityPart;
  const levelDecision = decision === "rejected" ? "REJECTED" : decision === "recommended" ? "APPROVED" : "SENT_BACK";
  const mine = sql`${myLevelDecision(viewer.memberId)} = ${levelDecision}`;
  if (!viewer.authorityId) return mine;
  const actedAsAuthority = and(
    eq(paRequests.recommendingAuthorityId, viewer.authorityId),
    or(isNotNull(paRequests.authorityApprovedAt), isNotNull(paRequests.authorityRejectedAt), eq(paRequests.status, "REJECTED")),
  )!;
  return or(and(actedAsAuthority, authorityPart), and(sql`not (${actedAsAuthority})`, mine))!;
}

/** Reference number (serial or Cash Voucher number), payee or particulars, case-insensitive, with LIKE wildcards in the input escaped. */
export function searchCondition(q: string): SQL {
  const term = `%${q.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
  return or(ilike(paRequests.serialNo, term), ilike(paRequests.cashVoucherNo, term), ilike(paRequests.payeeName, term), ilike(paRequests.natureOfExpenditure, term))!;
}

/** Submitted date range, inclusive, by the IST calendar day. */
export function submittedRangeConditions(dateFrom?: string, dateTo?: string): SQL[] {
  const conditions: SQL[] = [];
  if (dateFrom) conditions.push(gte(paRequests.submittedAt, new Date(`${dateFrom}T00:00:00+05:30`)));
  if (dateTo) conditions.push(lt(paRequests.submittedAt, new Date(`${addCalendarDays(dateTo, 1)}T00:00:00+05:30`)));
  return conditions;
}

/** Everything except stage and decision: these apply to every count. */
export function baseFilterCondition(filters: DashboardFilters): SQL | undefined {
  const conditions = [...(filters.q ? [searchCondition(filters.q)] : []), ...submittedRangeConditions(filters.dateFrom, filters.dateTo)];
  return conditions.length ? and(...conditions) : undefined;
}

/** All filters together, for the table rows. */
export function dashboardFilterCondition(filters: DashboardFilters, viewer?: DecisionViewer): SQL | undefined {
  const conditions = [
    baseFilterCondition(filters),
    filters.stage ? stageCondition(filters.stage) : undefined,
    filters.decision ? decisionCondition(filters.decision, viewer) : undefined,
  ].filter((condition): condition is SQL => Boolean(condition));
  return conditions.length ? and(...conditions) : undefined;
}

export type DashboardCounts = { total: number; all: number; stages: Record<string, number>; decisions: Record<Decision, number> };

const always = sql`true`;

/**
 * Select list for one query over the dashboard's scope: `total` (the scope, no filters), `all` (all filters except
 * stage), one count per stage button (other filters applied, so the buttons always add up to `all` when no stage is
 * chosen) and one per decision (stage applied, decision not). `levels` is how many extra approval levels exist.
 */
export function dashboardCountFields(filters: DashboardFilters, levels = 0, viewer?: DecisionViewer) {
  const base = baseFilterCondition(filters) ?? always;
  const decision = filters.decision ? decisionCondition(filters.decision, viewer) : always;
  const stage = filters.stage ? (stageCondition(filters.stage) ?? always) : always;
  const fields: Record<string, SQL<number>> = {
    total: sql<number>`count(*)::int`,
    all: sql<number>`count(*) filter (where ${base} and ${decision})::int`,
  };
  for (const { tab } of stageButtons(levels)) fields[`stage_${tab}`] = sql<number>`count(*) filter (where ${base} and ${decision} and ${stageCondition(tab) ?? always})::int`;
  for (const { value } of DECISIONS) fields[`decision_${value}`] = sql<number>`count(*) filter (where ${base} and ${stage} and ${decisionCondition(value, viewer)})::int`;
  return fields;
}

export function readDashboardCounts(row: Record<string, unknown> | undefined, levels = 0): DashboardCounts {
  const value = (key: string) => Number(row?.[key] ?? 0) || 0;
  return {
    total: value("total"),
    all: value("all"),
    stages: Object.fromEntries(stageButtons(levels).map(({ tab }) => [tab, value(`stage_${tab}`)])),
    decisions: Object.fromEntries(DECISIONS.map(({ value: decision }) => [decision, value(`decision_${decision}`)])) as Record<Decision, number>,
  };
}
