/**
 * Finance's Reimbursements tab (the original's app/admin/reimbursements/page.tsx and the section of the
 * Finance dashboard). A Reimbursement is an ordinary request with `requestType = 'REIMBURSEMENT'`; this
 * only lists them, every action stays on the request's own Finance page.
 *
 * Needs `finance.view`. Visibility is EXACTLY the Finance dashboard's: `requestScopeWhere(ctx)` (the
 * organisation is always part of the condition), then the type, the filters and the stage tab on top.
 * Stage tabs and badges come from lib/payadv/pipeline.ts, so they always agree with the dashboard.
 */
import "server-only";
import { and, count, desc, eq, gte, ilike, lte, or, sql, sum, type SQL } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { approvalRecordsFor } from "@/db/payadv/approval-writer";
import { loadRequestTypeLabels } from "@/db/payadv/request-state-writer";
import { paRequests, type PaRequest } from "@/db/schema-payadv";
import { requestScopeWhere } from "@/lib/payadv/access/request-scope";
import { needPa } from "@/lib/payadv/context";
import { requestTypeLabelFor } from "@/lib/payadv/document-identity";
import { likeContains, pageNumber } from "@/lib/payadv/masters/paging";
import { pipelineStageInfo, stageCondition, type StageTab } from "@/lib/payadv/pipeline";
import {
  REIMBURSEMENT_PAGE_SIZE,
  REIMBURSEMENT_STAGE_TABS,
  defaultPaymentModeForPerms,
  parseReimbursementFilters,
  parseReimbursementTab,
  reimbursementTabs,
  sentBackRowFlag,
  type PaymentModeFilter,
  type ReimbursementFilters,
  type ReimbursementTabItem,
} from "@/lib/payadv/vendor-review/reimbursements";

type SearchParams = Record<string, string | string[] | undefined>;

export interface ReimbursementRow {
  id: string;
  serialNo: string;
  cashVoucherNo: string | null;
  formDate: string;
  amount: string;
  paymentMode: string;
  submittedByName: string;
  submittedByEmail: string;
  submittedByDepartment: string;
  branch: string | null;
  /** The stage label of the Finance dashboard ("Waiting on Authority", ..., or "Waiting on <level>"). */
  stageLabel: string;
  /** Sent Back tab only: the row's highlight (edit link expired / sent back too long). */
  sendBackFlag: "expired" | "stale" | null;
}

const rowColumns = {
  id: paRequests.id,
  serialNo: paRequests.serialNo,
  cashVoucherNo: paRequests.cashVoucherNo,
  formDate: paRequests.formDate,
  amount: paRequests.amount,
  paymentMode: paRequests.paymentMode,
  submittedByName: paRequests.submittedByName,
  submittedByEmail: paRequests.submittedByEmail,
  submittedByDepartment: paRequests.submittedByDepartment,
  branch: paRequests.branch,
  status: paRequests.status,
  sentBackAt: paRequests.sentBackAt,
  editTokenExpiresAt: paRequests.editTokenExpiresAt,
  authorityApprovedAt: paRequests.authorityApprovedAt,
  financeReceivedAt: paRequests.financeReceivedAt,
  verifiedAt: paRequests.verifiedAt,
  paymentDoneAt: paRequests.paymentDoneAt,
  totalPaid: paRequests.totalPaid,
  revisionCount: paRequests.revisionCount,
  stagePlan: paRequests.stagePlan,
};

/** The original's `buildAdviceWhere`: status, form date range, payee, department, mode and the search box. */
function filtersWhere(f: ReimbursementFilters): SQL | undefined {
  const conditions: SQL[] = [];
  if (f.status) conditions.push(eq(paRequests.status, f.status));
  if (f.dateFrom) conditions.push(gte(paRequests.formDate, f.dateFrom));
  if (f.dateTo) conditions.push(lte(paRequests.formDate, f.dateTo));
  if (f.payee) conditions.push(ilike(paRequests.payeeName, likeContains(f.payee)));
  if (f.department) conditions.push(ilike(paRequests.submittedByDepartment, likeContains(f.department)));
  if (f.paymentMode) conditions.push(eq(paRequests.paymentMode, f.paymentMode));
  if (f.q) {
    const term = likeContains(f.q);
    // Serial / bill number plus the submitter's name or email (not the payee, which has its own filter).
    conditions.push(or(ilike(paRequests.serialNo, term), ilike(paRequests.billNo, term), ilike(paRequests.submittedByName, term), ilike(paRequests.submittedByEmail, term))!);
  }
  return conditions.length ? and(...conditions) : undefined;
}

/** How many extra approval levels the organisation's reimbursements in progress have: the "Waiting on level N" tabs to show. */
async function approvalLevelsInFlight(orgId: string): Promise<number> {
  const result = await db.execute<{ n: number | null }>(sql`
    select coalesce(max((select count(*) from jsonb_array_elements(r.stage_plan) e where e->>'kind' = 'APPROVAL')), 0)::int as n
    from pa_requests r
    where r.org_id = ${orgId} and r.request_type = 'REIMBURSEMENT' and r.status = 'SUBMITTED' and jsonb_typeof(r.stage_plan) = 'array'`);
  return Number(result.rows[0]?.n ?? 0);
}

type LoadedRow = Pick<PaRequest, keyof typeof rowColumns>;

/** Adds each row's stage label (from its own plan and approvals) and the Sent Back highlight. */
async function withStages(orgId: string, rows: LoadedRow[], now: Date, staleAfterDays: number): Promise<ReimbursementRow[]> {
  const approvals = await approvalRecordsFor(db, orgId, rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    serialNo: r.serialNo,
    cashVoucherNo: r.cashVoucherNo,
    formDate: r.formDate,
    amount: r.amount,
    paymentMode: r.paymentMode,
    submittedByName: r.submittedByName,
    submittedByEmail: r.submittedByEmail,
    submittedByDepartment: r.submittedByDepartment,
    branch: r.branch,
    stageLabel: pipelineStageInfo(r, r.stagePlan, approvals.get(r.id) ?? []).label,
    sendBackFlag: sentBackRowFlag(r.sentBackAt, r.editTokenExpiresAt, now, staleAfterDays),
  }));
}

/** The Reimbursements list: stage tabs with counts, filters, 25 per page, the total count and amount of what matches. */
export async function getReimbursementsPage(sp: SearchParams) {
  await connection();
  const ctx = await needPa("finance.view");
  const orgId = ctx.org.id;
  const levels = await approvalLevelsInFlight(orgId);
  const tabs: ReimbursementTabItem[] = reimbursementTabs(levels);
  const tab: StageTab = parseReimbursementTab(sp.tab, levels);
  const filters = parseReimbursementFilters(sp, defaultPaymentModeForPerms(ctx.perms));
  const page = pageNumber(sp.page);

  const base = and(requestScopeWhere(ctx), eq(paRequests.requestType, "REIMBURSEMENT"), filtersWhere(filters));
  const where = and(base, stageCondition(tab));
  const now = new Date();

  const [labels, rows, totals, ...tabCounts] = await Promise.all([
    loadRequestTypeLabels(db, orgId),
    db
      .select(rowColumns)
      .from(paRequests)
      .where(where)
      .orderBy(desc(paRequests.submittedAt), desc(paRequests.id))
      .limit(REIMBURSEMENT_PAGE_SIZE)
      .offset((page - 1) * REIMBURSEMENT_PAGE_SIZE),
    db.select({ n: count(), total: sum(paRequests.amount) }).from(paRequests).where(where),
    ...tabs.filter((t) => t.tab !== "all").map((t) => db.select({ n: count() }).from(paRequests).where(and(base, stageCondition(t.tab)))),
  ]);

  const countByTab: Record<string, number> = {};
  tabs.filter((t) => t.tab !== "all").forEach((t, i) => (countByTab[t.tab] = tabCounts[i][0]?.n ?? 0));
  return {
    tab,
    /** The organisation's own name for the request type (default "Staff Reimbursement"). */
    label: requestTypeLabelFor("REIMBURSEMENT", labels),
    tabs: tabs.map((t) => ({ ...t, count: t.tab === "all" ? null : (countByTab[t.tab] ?? 0) })),
    page,
    filters,
    rows: await withStages(orgId, rows, now, ctx.settings.staleAfterDays),
    totalCount: totals[0]?.n ?? 0,
    totalAmount: Number(totals[0]?.total ?? 0),
    totalPages: Math.max(1, Math.ceil((totals[0]?.n ?? 0) / REIMBURSEMENT_PAGE_SIZE)),
  };
}

export interface ReimbursementStageMetric {
  tab: string;
  label: string;
  count: number;
  sum: number;
}

/**
 * The Reimbursements section of the Finance dashboard: one card per stage (never an Advance card), the
 * latest five. `roleMode` is the dashboard's own Mode scope (a Cash admin sees Cash, a Payment Advice
 * admin Online); left out it is worked out from the person's permissions, `null` means everything.
 */
export async function getReimbursementsDashboard(roleMode?: PaymentModeFilter | null) {
  await connection();
  const ctx = await needPa("finance.view");
  const orgId = ctx.org.id;
  const mode = roleMode === undefined ? defaultPaymentModeForPerms(ctx.perms) : (roleMode ?? undefined);
  const scope = and(requestScopeWhere(ctx), eq(paRequests.requestType, "REIMBURSEMENT"), mode ? eq(paRequests.paymentMode, mode) : undefined);
  const [labels, metrics, latest] = await Promise.all([
    loadRequestTypeLabels(db, orgId),
    Promise.all(
      REIMBURSEMENT_STAGE_TABS.map(async ({ tab, label }): Promise<ReimbursementStageMetric> => {
        const [r] = await db.select({ n: count(), total: sum(paRequests.amount) }).from(paRequests).where(and(scope, stageCondition(tab)));
        return { tab, label, count: r?.n ?? 0, sum: Number(r?.total ?? 0) };
      }),
    ),
    db.select(rowColumns).from(paRequests).where(scope).orderBy(desc(paRequests.submittedAt), desc(paRequests.id)).limit(5),
  ]);
  return { roleMode: mode ?? null, label: requestTypeLabelFor("REIMBURSEMENT", labels), metrics, rows: await withStages(orgId, latest, new Date(), ctx.settings.staleAfterDays) };
}
