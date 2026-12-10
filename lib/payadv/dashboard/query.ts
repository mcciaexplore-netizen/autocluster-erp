/**
 * The database side of the Authority / Team dashboards, shared by the page loaders (lib/payadv/data/approvals.ts) and the
 * Excel report route, so a report is built from the SAME scope and filters as the table it came from:
 *
 *   scope  = this organisation's requests the person may see (requestScopeWhere), AND the tab's own base (./scope.ts)
 *   table  = scope AND the filters (./filters.ts)
 *   report = table, without the row limit
 *
 * Every query filters by the organisation. Nothing here reads a request by an id that came from the browser without
 * the organisation in the condition. No Next.js imports: callers pass the database and the signed-in context.
 */
import { and, asc, desc, eq, inArray, isNull, min, sql, type SQL } from "drizzle-orm";
import type { DB } from "../../../db/client";
import { pendingApprovalsForMember, approvalRecordsFor, maxApprovalLevelsInFlight } from "../../../db/payadv/approval-writer";
import { loadRequestTypeLabels } from "../../../db/payadv/request-state-writer";
import { paAttachments, paAuthorities, paPaymentEntries, paRefundRequests, paRefundReviews, paRequestApprovals, paRequests } from "../../../db/schema-payadv";
import { requestIdsActedOnBy, requestScopeWhere } from "../access/request-scope";
import { paCan, type PaContext } from "../context";
import { stageCondition, type ApprovalRecord } from "../pipeline";
import { dashboardCountFields, dashboardFilterCondition, dashboardOrderBy, readDashboardCounts, type DashboardCounts, type DashboardFilters, type DecisionViewer } from "./filters";
import { dashboardColumns, shapeDashboardRows, type DashboardRecord, type DashboardRow, type LevelDecision } from "./rows";
import { approvalsWhere, ownRequestsWhere, resolveTeamGrant, teamGrantWhere, teamGrantsFor, type ApprovalsScope, type TeamGrant } from "./scope";
import { PIPELINE_SUMMARY_STAGES } from "./stages";
import { approvalTab, type StageTab } from "../pipeline";
import type { IntervalRow, SummaryMetric } from "./executive";
import { displayNoFor, type PaymentMode } from "../document-identity";

/** The most rows one table shows (the counts above it still count everything); the Excel report is not limited by this. */
export const DASHBOARD_ROW_LIMIT = 1000;
export const REPORT_ROW_LIMIT = 20000;

export type DashboardKind = "pending" | "history" | "requests" | "team";

/** One tab of one dashboard: what it lists, before any filter. */
export interface DashboardView {
  kind: DashboardKind;
  /** Organisation + visibility + the tab's own base. Filters are ANDed on top, never instead. */
  where: SQL;
  viewer?: DecisionViewer;
  /** The Team tab's chosen branch / department. */
  grant?: TeamGrant;
  grants?: TeamGrant[];
}

/** The signed-in person's own Recommending Authority, when they may act as one. */
export async function viewerAuthority(db: DB, ctx: PaContext) {
  if (!paCan(ctx, "authority.act") || !ctx.member.authorityId) return null;
  const [authority] = await db
    .select({ id: paAuthorities.id, name: paAuthorities.name, isExecutive: paAuthorities.isExecutive })
    .from(paAuthorities)
    .where(and(eq(paAuthorities.id, ctx.member.authorityId), eq(paAuthorities.orgId, ctx.org.id)));
  return authority ?? null;
}

/** The approval levels' side of a person's queue: requests waiting on a level they may act on, and those they have already acted on. */
export async function approvalsScopeFor(db: DB, ctx: PaContext): Promise<ApprovalsScope> {
  const canLevels = paCan(ctx, "approval.act");
  const pending = canLevels ? (await pendingApprovalsForMember(db, ctx.org.id, ctx.member.id)).filter((p) => p.kind === "REQUEST").map((p) => p.id) : [];
  const acted = canLevels ? await requestIdsActedOnBy(db, ctx) : [];
  return {
    authorityId: ctx.member.authorityId,
    canAuthority: paCan(ctx, "authority.act") && !!ctx.member.authorityId,
    pendingLevelRequestIds: pending,
    actedRequestIds: acted,
  };
}

/** The Pending or History tab of the Approvals page. */
export async function approvalsView(db: DB, ctx: PaContext, tab: "pending" | "history"): Promise<DashboardView> {
  const scope = await approvalsScopeFor(db, ctx);
  const visible = requestScopeWhere(ctx, [...scope.pendingLevelRequestIds, ...scope.actedRequestIds]);
  return {
    kind: tab,
    where: and(visible, approvalsWhere(tab, scope))!,
    viewer: { authorityId: scope.canAuthority ? scope.authorityId : null, memberId: ctx.member.id },
  };
}

/** My requests: what this person submitted. */
export function myRequestsView(ctx: PaContext): DashboardView {
  return { kind: "requests", where: and(requestScopeWhere(ctx), ownRequestsWhere(ctx))! };
}

/** Team: one branch or department at a time, chosen from the ones the person's roles were given (never from a value they typed). */
export function teamView(ctx: PaContext, requested: string | undefined): DashboardView | null {
  const grants = teamGrantsFor(ctx);
  const grant = resolveTeamGrant(grants, requested);
  if (!grant) return null;
  return { kind: "team", where: and(requestScopeWhere(ctx), teamGrantWhere(grant))!, grant, grants };
}

function whereWith(view: DashboardView, filters: DashboardFilters): SQL {
  const filter = dashboardFilterCondition(filters, view.viewer);
  return filter ? and(view.where, filter)! : view.where;
}

/** Requests of the view with their filters, ready for a table or the Excel report. */
export async function selectDashboardRecords(db: DB, view: DashboardView, filters: DashboardFilters, limit: number): Promise<DashboardRecord[]> {
  const rows = await db
    .select(dashboardColumns)
    .from(paRequests)
    .leftJoin(paAuthorities, and(eq(paAuthorities.id, paRequests.recommendingAuthorityId), eq(paAuthorities.orgId, paRequests.orgId)))
    .where(whereWith(view, filters))
    .orderBy(...(dashboardOrderBy(filters.sort) ?? [desc(paRequests.submittedAt)]))
    .limit(limit);
  return rows as DashboardRecord[];
}

/** The earliest payment entry of each request (the moment a part-paid NEFT request entered "Partial Payment Done"). */
async function firstPaymentsFor(db: DB, orgId: string, ids: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: paPaymentEntries.requestId, at: min(paPaymentEntries.paidAt) })
    .from(paPaymentEntries)
    .where(and(eq(paPaymentEntries.orgId, orgId), inArray(paPaymentEntries.requestId, ids)))
    .groupBy(paPaymentEntries.requestId);
  for (const r of rows) if (r.at) out.set(r.id, new Date(r.at));
  return out;
}

/** What the signed-in person decided at an approval level, per request (their latest decision). */
async function levelDecisionsFor(db: DB, ctx: PaContext, ids: string[]): Promise<Map<string, LevelDecision>> {
  const out = new Map<string, LevelDecision>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: paRequestApprovals.requestId, decision: paRequestApprovals.decision, stageName: paRequestApprovals.stageName, remarks: paRequestApprovals.remarks, actedAt: paRequestApprovals.actedAt })
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, ctx.org.id), eq(paRequestApprovals.actedByMemberId, ctx.member.id), inArray(paRequestApprovals.requestId, ids)))
    .orderBy(asc(paRequestApprovals.actedAt));
  for (const r of rows) if (r.id) out.set(r.id, { decision: r.decision, stageName: r.stageName, remarks: r.remarks, actedAt: r.actedAt });
  return out;
}

export interface SubmissionAttachment {
  id: string;
  fileName: string;
}

/** File names (never storage addresses) of the requests' attachments, for the Download column. */
async function attachmentsFor(db: DB, orgId: string, ids: string[]): Promise<Map<string, SubmissionAttachment[]>> {
  const out = new Map<string, SubmissionAttachment[]>();
  if (!ids.length) return out;
  const files = await db
    .select({ id: paAttachments.id, requestId: paAttachments.requestId, fileName: paAttachments.fileName })
    .from(paAttachments)
    .where(and(eq(paAttachments.orgId, orgId), inArray(paAttachments.requestId, ids)))
    .orderBy(asc(paAttachments.uploadedAt));
  for (const f of files) {
    const list = out.get(f.requestId) ?? [];
    list.push({ id: f.id, fileName: f.fileName });
    out.set(f.requestId, list);
  }
  return out;
}

export interface DashboardTable {
  rows: DashboardRow[];
  counts: DashboardCounts;
  /** How many approval levels the filter buttons offer. */
  levels: number;
  attachments: Record<string, SubmissionAttachment[]>;
  /** The table stopped at DASHBOARD_ROW_LIMIT rows. */
  truncated: boolean;
}

/** The table of a view: rows (shaped), the filter counts over the whole view, and what the Download column needs. */
export async function loadDashboardTable(db: DB, ctx: PaContext, view: DashboardView, filters: DashboardFilters, opts: { downloads: boolean; filtersEnabled: boolean; now?: Date }): Promise<DashboardTable> {
  const now = opts.now ?? new Date();
  const orgId = ctx.org.id;
  const levels = await maxApprovalLevelsInFlight(db, orgId);
  const effective = opts.filtersEnabled ? filters : {};
  const [records, countRows] = await Promise.all([
    selectDashboardRecords(db, view, effective, DASHBOARD_ROW_LIMIT + 1),
    opts.filtersEnabled
      ? db.select(dashboardCountFields(effective, levels, view.viewer)).from(paRequests).where(view.where)
      : Promise.resolve([] as Record<string, unknown>[]),
  ]);
  const truncated = records.length > DASHBOARD_ROW_LIMIT;
  const shown = truncated ? records.slice(0, DASHBOARD_ROW_LIMIT) : records;
  const ids = shown.map((r) => r.id);
  const [approvals, firstPayments, labels, attachments, levelDecisions] = await Promise.all([
    approvalRecordsFor(db, orgId, ids),
    firstPaymentsFor(db, orgId, ids),
    loadRequestTypeLabels(db, orgId),
    opts.downloads ? attachmentsFor(db, orgId, ids) : Promise.resolve(new Map<string, SubmissionAttachment[]>()),
    view.kind === "history" ? levelDecisionsFor(db, ctx, ids) : Promise.resolve(new Map<string, LevelDecision>()),
  ]);
  const rows = shapeDashboardRows(
    shown,
    { now, staleAfterDays: ctx.settings.staleAfterDays, labels, approvals, firstPayments, authorityId: view.viewer?.authorityId, levelDecisions },
    // A chosen sort is already applied by the query; only the default order is the oldest-in-stage-first one (never on History).
    view.kind !== "history" && !effective.sort,
  );
  const counts = readDashboardCounts(countRows[0], levels);
  return { rows, counts: opts.filtersEnabled ? counts : { ...counts, total: rows.length }, levels, attachments: Object.fromEntries(attachments), truncated };
}

/** The rows of the Excel report for a view (the table's own query, no row limit beyond a safety cap) with what its Current Stage column needs. */
export async function loadReportData(db: DB, ctx: PaContext, view: DashboardView, filters: DashboardFilters) {
  const records = await selectDashboardRecords(db, view, filters, REPORT_ROW_LIMIT);
  const [approvals, labels] = await Promise.all([approvalRecordsFor(db, ctx.org.id, records.map((r) => r.id)), loadRequestTypeLabels(db, ctx.org.id)]);
  return { records, approvals: approvals as ReadonlyMap<string, readonly ApprovalRecord[]>, labels };
}

/** Refunds waiting on this person (their authority's refunds with no decision yet, and refunds waiting on an approval level they hold). */
export async function pendingRefundCount(db: DB, ctx: PaContext): Promise<number> {
  const orgId = ctx.org.id;
  let count = 0;
  if (paCan(ctx, "authority.act") && ctx.member.authorityId) {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(paRefundRequests)
      .leftJoin(paRefundReviews, and(eq(paRefundReviews.refundId, paRefundRequests.id), eq(paRefundReviews.orgId, paRefundRequests.orgId)))
      .where(and(eq(paRefundRequests.orgId, orgId), eq(paRefundRequests.authorityId, ctx.member.authorityId), isNull(paRefundReviews.refundId)));
    count += r?.n ?? 0;
  }
  if (paCan(ctx, "approval.act")) count += (await pendingApprovalsForMember(db, orgId, ctx.member.id)).filter((p) => p.kind === "REFUND").length;
  return count;
}

// ---------------------------------------------------------------------------------------------
// The executive dashboard (organisation-wide aggregates)
// ---------------------------------------------------------------------------------------------

export async function loadExecutiveData(db: DB, orgId: string) {
  const levels = await maxApprovalLevelsInFlight(db, orgId);
  const tabs: StageTab[] = [...PIPELINE_SUMMARY_STAGES.map((s) => s.tab), ...Array.from({ length: levels }, (_, i) => approvalTab(i + 1))];
  const fields: Record<string, SQL> = {};
  for (const tab of tabs) {
    const condition = stageCondition(tab) ?? sql`true`;
    fields[`c_${tab}`] = sql`count(*) filter (where ${condition})::int`;
    fields[`s_${tab}`] = sql`coalesce(sum(${paRequests.amount}) filter (where ${condition}), 0)`;
  }
  const [summary] = await db.select(fields).from(paRequests).where(eq(paRequests.orgId, orgId));
  const metrics: SummaryMetric[] = tabs.map((tab) => ({ tab, count: Number(summary?.[`c_${tab}`] ?? 0), sum: Number(summary?.[`s_${tab}`] ?? 0) }));

  const [requests, entries] = await Promise.all([
    db
      .select({
        id: paRequests.id,
        serialNo: paRequests.serialNo,
        cashVoucherNo: paRequests.cashVoucherNo,
        paymentMode: paRequests.paymentMode,
        status: paRequests.status,
        submittedAt: paRequests.submittedAt,
        authorityApprovedAt: paRequests.authorityApprovedAt,
        financeReceivedAt: paRequests.financeReceivedAt,
        paymentDoneAt: paRequests.paymentDoneAt,
      })
      .from(paRequests)
      .where(eq(paRequests.orgId, orgId)),
    db
      .select({ id: paPaymentEntries.requestId, at: min(paPaymentEntries.paidAt) })
      .from(paPaymentEntries)
      .where(eq(paPaymentEntries.orgId, orgId))
      .groupBy(paPaymentEntries.requestId),
  ]);
  const firstPayment = new Map(entries.filter((e) => e.at).map((e) => [e.id, new Date(e.at!)]));
  const intervalRows: IntervalRow[] = requests.map((r) => ({
    id: r.id,
    reference: displayNoFor(r.paymentMode as PaymentMode, r.serialNo, r.cashVoucherNo),
    status: r.status,
    submittedAt: r.submittedAt,
    authorityApprovedAt: r.authorityApprovedAt,
    financeReceivedAt: r.financeReceivedAt,
    paymentDoneAt: r.paymentDoneAt,
    firstPaymentAt: firstPayment.get(r.id) ?? null,
  }));
  return { levels, metrics, intervalRows };
}
