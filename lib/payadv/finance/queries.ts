/**
 * What the Finance dashboard and the Finance request page read. Everything takes the database, the person's context and "now" as
 * arguments (no Next.js, no clock), so the database tests call exactly what the pages call. The loaders in lib/payadv/data/finance.ts
 * only add the access check (`needPa("finance.view")`) in front.
 *
 * Every query filters on `ctx.org.id` (through `requestScopeWhere` for lists and the request's own `org_id` for everything that
 * hangs off one request). The list, its tab counts and the pipeline summary all start from the same condition
 * (`buildFinanceListWhere` in ./filters.ts), so they can never disagree about which rows exist; the Excel export starts from the
 * same scope and filter boxes (`buildFinanceExportWhere`) but, as in the original, not the tab.
 */
import { and, asc, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { DB } from "@/db/client";
import { approvalRecordsFor, maxApprovalLevelsInFlight } from "@/db/payadv/approval-writer";
import { loadTdsRates } from "@/db/payadv/finance-writer";
import { loadRequestTypeLabels } from "@/db/payadv/request-state-writer";
import {
  paAttachments,
  paAuditLog,
  paAuthorities,
  paCashVoucherItems,
  paPaymentEntries,
  paRequestApprovals,
  paRequests,
  type PaRequest,
} from "@/db/schema-payadv";
import { paCan, type PaContext } from "@/lib/payadv/context";
import { canViewRequest, requestScopeWhere } from "@/lib/payadv/access/request-scope";
import { financialYearFor } from "@/lib/payadv/serial";
import { documentLabelFor, displayNoFor, requestHeadingFor, submissionTypeLabelFor, type PaymentMode, type RequestTypeLabels } from "@/lib/payadv/document-identity";
import { payableIsSet, payableNotSetLabel } from "@/lib/payadv/payable-status";
import { requestPdfPath, financeRequestPath } from "@/lib/payadv/links";
import { sentBackStatus, type SentBackStatus } from "@/lib/payadv/send-back-status";
import {
  canActOnStage,
  compareByCurrentStageAge,
  pipelineStageFor,
  pipelineStageInfo,
  stageAging,
  stageCondition,
  type ApprovalRecord,
  type StageAgingRow,
  type StageTab,
} from "@/lib/payadv/pipeline";
import type { PaRequestType } from "@/lib/payadv/permissions";
import { buildFinanceAnalytics, type FinanceAnalytics } from "./analytics";
import { bulkActionForTab, type BulkAction } from "./bulk";
import { basicAmountOf } from "./display";
import type { ExportRow } from "./export";
import {
  FINANCE_LIST_PAGE_SIZE,
  STAGE_AGE_SORT,
  buildFinanceFilters,
  buildFinanceExportOrderBy,
  buildFinanceExportWhere,
  buildFinanceListWhere,
  buildFinanceOrderBy,
  defaultPaymentModeForPerms,
  financeTabLabel,
  financeTabs,
  needsPayableCondition,
  parseFinanceQuery,
  type ParsedFinanceQuery,
  type SearchParamsRecord,
} from "./filters";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------------------------
// Counts and sums per stage tab
// ---------------------------------------------------------------------------------------------

export interface StageMetric {
  tab: StageTab;
  count: number;
  /** Rupees. */
  sum: number;
}

/** One query: how many requests (and how much money) sit in each stage tab, over `where`. */
export async function stageMetrics(db: DB, where: SQL, tabs: readonly StageTab[]): Promise<StageMetric[]> {
  const fields: Record<string, SQL> = {};
  tabs.forEach((tab, i) => {
    const cond = stageCondition(tab);
    fields[`c${i}`] = cond ? sql`count(*) filter (where ${cond})::int` : sql`count(*)::int`;
    fields[`s${i}`] = cond ? sql`coalesce(sum(${paRequests.amount}) filter (where ${cond}), 0)::text` : sql`coalesce(sum(${paRequests.amount}), 0)::text`;
  });
  const [row] = (await db.select(fields).from(paRequests).where(where)) as Record<string, unknown>[];
  return tabs.map((tab, i) => ({ tab, count: Number(row?.[`c${i}`] ?? 0), sum: Number(row?.[`s${i}`] ?? 0) }));
}

// ---------------------------------------------------------------------------------------------
// The dashboard
// ---------------------------------------------------------------------------------------------

export interface FinanceListRow {
  id: string;
  reference: string;
  typeLabel: string;
  requestType: string;
  formDate: string;
  payeeName: string;
  amount: string;
  paymentMode: "NEFT" | "CASH";
  submittedByName: string;
  submittedByDepartment: string;
  status: string;
  /** The stage label (see pipelineStageFor), e.g. "Verified - Ready for Payment". */
  stage: string;
  adminRemarks: string | null;
  sentBack: SentBackStatus | null;
  rejectedBy: string | null;
  rejectedAt: string | null;
  rejectionRemarks: string | null;
  bankDetailsMismatch: boolean;
  payableAmount: string | null;
  billPassedFor: string | null;
  /** The effective Basic amount (see basicAmountOf). */
  basicAmount: string | null;
  gstAmount: string | null;
  totalPaid: string;
  payableSet: boolean;
  payableNotSet: string;
  aging: { label: string; days: number; isStale: boolean } | null;
  attachments: { id: string; fileName: string }[];
  pdfHref: string;
  pdfLabel: string;
  href: string;
  /** False when this person may not run the bulk action on this row (a payment of the other kind). */
  selectable: boolean;
}

export interface FinanceDashboard {
  query: ParsedFinanceQuery;
  defaultMode: "NEFT" | "CASH" | undefined;
  tabs: { tab: StageTab; label: string; count: number | null }[];
  summary: { tab: StageTab; label: string; count: number; sum: number }[];
  levels: number;
  total: { count: number; amount: number };
  page: number;
  totalPages: number;
  rows: FinanceListRow[];
  /** The bulk action this tab offers this person (null when none, or when they may not use it). */
  bulkAction: BulkAction | null;
  needsPayableCount: number;
  analytics: FinanceAnalytics;
  financialYear: string;
  staleAfterDays: number;
  bulkLimit: number;
  can: { export: boolean; bulk: boolean };
}

/** The permission(s) the bulk action of a tab needs on top of finance.bulk. */
function mayBulk(ctx: PaContext, action: BulkAction): boolean {
  if (!paCan(ctx, "finance.bulk")) return false;
  if (action === "receive") return paCan(ctx, "finance.receive");
  if (action === "verify") return paCan(ctx, "finance.verify");
  return paCan(ctx, ["finance.pay_neft", "finance.pay_cash"]);
}

/** The columns every list row needs; the stage and aging are derived from them. */
const listColumns = {
  id: paRequests.id,
  serialNo: paRequests.serialNo,
  cashVoucherNo: paRequests.cashVoucherNo,
  requestType: paRequests.requestType,
  formDate: paRequests.formDate,
  payeeName: paRequests.payeeName,
  amount: paRequests.amount,
  paymentMode: paRequests.paymentMode,
  submittedByName: paRequests.submittedByName,
  submittedByDepartment: paRequests.submittedByDepartment,
  status: paRequests.status,
  adminRemarks: paRequests.adminRemarks,
  sentBackAt: paRequests.sentBackAt,
  editTokenExpiresAt: paRequests.editTokenExpiresAt,
  rejectedAt: paRequests.rejectedAt,
  rejectedBy: paRequests.rejectedBy,
  rejectionRemarks: paRequests.rejectionRemarks,
  authorityApprovedAt: paRequests.authorityApprovedAt,
  financeReceivedAt: paRequests.financeReceivedAt,
  verifiedAt: paRequests.verifiedAt,
  paymentDoneAt: paRequests.paymentDoneAt,
  totalPaid: paRequests.totalPaid,
  bankDetailsMismatch: paRequests.bankDetailsMismatch,
  payableAmount: paRequests.payableAmount,
  billPassedFor: paRequests.billPassedFor,
  basicAmount: paRequests.basicAmount,
  gstAmount: paRequests.gstAmount,
  stagePlan: paRequests.stagePlan,
  revisionCount: paRequests.revisionCount,
  submittedAt: paRequests.submittedAt,
  updatedAt: paRequests.updatedAt,
};

type ListRecord = Pick<PaRequest, keyof typeof listColumns>;

/** The first payment time of each request (a "Partial Payment Done" request has been in that stage since then). */
async function firstPaymentTimes(db: DB, orgId: string, ids: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (!ids.length) return out;
  const rows = await db
    .select({ requestId: paPaymentEntries.requestId, first: sql<Date>`min(${paPaymentEntries.paidAt})` })
    .from(paPaymentEntries)
    .where(and(eq(paPaymentEntries.orgId, orgId), inArray(paPaymentEntries.requestId, ids)))
    .groupBy(paPaymentEntries.requestId);
  for (const r of rows) out.set(r.requestId, new Date(r.first));
  return out;
}

const agingSubject = (r: ListRecord, approvals: ApprovalRecord[], firstPaymentAt: Date | null) => ({
  row: { ...r, firstPaymentAt } satisfies StageAgingRow,
  plan: r.stagePlan,
  approvals,
});

/**
 * Everything the Finance dashboard shows for one set of address-bar parameters: the tabs with their counts, the pipeline summary,
 * the matching page of rows, and the overview panels. `now` decides "stale" and the financial year.
 */
export async function loadFinanceDashboard(db: DB, ctx: PaContext, raw: SearchParamsRecord | URLSearchParams, now: Date): Promise<FinanceDashboard> {
  const orgId = ctx.org.id;
  const defaultMode = defaultPaymentModeForPerms(ctx.perms);
  const query = parseFinanceQuery(raw, defaultMode);
  const { tab, filters } = query;
  const scope = requestScopeWhere(ctx);
  const base = and(scope, buildFinanceFilters(filters))!;
  const where = buildFinanceListWhere(ctx, query);
  const roleScope = defaultMode ? and(scope, eq(paRequests.paymentMode, defaultMode))! : scope;
  const bulkAction = bulkActionForTab(tab);
  const bulk = bulkAction && mayBulk(ctx, bulkAction) ? bulkAction : null;
  const financialYear = financialYearFor(now);

  const levels = await maxApprovalLevelsInFlight(db, orgId);
  const tabList = financeTabs(levels);
  const summaryTabs = tabList.filter((t) => t !== "all");
  const staleAfterDays = ctx.settings.staleAfterDays;

  const [tabMetrics, summaryMetrics, totalRow, needsPayableRow, analyticsRows, labels] = await Promise.all([
    stageMetrics(db, base, tabList),
    stageMetrics(db, roleScope, summaryTabs),
    db.select({ count: count(), sum: sql<string>`coalesce(sum(${paRequests.amount}), 0)::text` }).from(paRequests).where(where),
    tab === "verified_ready_payment"
      ? db.select({ count: count() }).from(paRequests).where(and(base, stageCondition(tab), needsPayableCondition()))
      : Promise.resolve([{ count: 0 }]),
    db
      .select({
        submittedAt: paRequests.submittedAt,
        authorityApprovedAt: paRequests.authorityApprovedAt,
        payeeName: paRequests.payeeName,
        amount: paRequests.amount,
        totalPaid: paRequests.totalPaid,
        paymentMode: paRequests.paymentMode,
        paymentDoneAt: paRequests.paymentDoneAt,
      })
      .from(paRequests)
      .where(and(roleScope, eq(paRequests.financialYear, financialYear))),
    loadRequestTypeLabels(db, orgId),
  ]);

  const totalCount = totalRow[0]?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / FINANCE_LIST_PAGE_SIZE));
  const page = Math.min(query.page, totalPages);

  // The page of rows. "Longest in its stage" cannot be a SQL ORDER BY (it depends on the stage plan and the approvals), so that
  // sort reads the few columns it needs for every matching row, sorts, and then loads only the page.
  let pageRecords: ListRecord[];
  let approvalsById: Map<string, ApprovalRecord[]>;
  let firstPayment: Map<string, Date>;
  if (query.sort === STAGE_AGE_SORT) {
    const all = (await db.select(listColumns).from(paRequests).where(where)) as ListRecord[];
    const allApprovals = await approvalRecordsFor(db, orgId, all.map((r) => r.id));
    const allFirstPayment = await firstPaymentTimes(db, orgId, all.filter((r) => r.paymentMode === "NEFT" && Number(r.totalPaid) > 0).map((r) => r.id));
    const subject = (r: ListRecord) => agingSubject(r, allApprovals.get(r.id) ?? [], allFirstPayment.get(r.id) ?? null);
    all.sort((a, b) => compareByCurrentStageAge(subject(a), subject(b)) * (query.dir === "desc" ? -1 : 1));
    pageRecords = all.slice((page - 1) * FINANCE_LIST_PAGE_SIZE, page * FINANCE_LIST_PAGE_SIZE);
    approvalsById = allApprovals;
    firstPayment = allFirstPayment;
  } else {
    pageRecords = (await db
      .select(listColumns)
      .from(paRequests)
      .where(where)
      .orderBy(...buildFinanceOrderBy(tab, query.sort, query.dir))
      .limit(FINANCE_LIST_PAGE_SIZE)
      .offset((page - 1) * FINANCE_LIST_PAGE_SIZE)) as ListRecord[];
    const ids = pageRecords.map((r) => r.id);
    approvalsById = await approvalRecordsFor(db, orgId, ids);
    firstPayment = await firstPaymentTimes(db, orgId, pageRecords.filter((r) => r.paymentMode === "NEFT" && Number(r.totalPaid) > 0).map((r) => r.id));
  }

  const pageIds = pageRecords.map((r) => r.id);
  const attachmentRows = pageIds.length
    ? await db
        .select({ id: paAttachments.id, requestId: paAttachments.requestId, fileName: paAttachments.fileName })
        .from(paAttachments)
        .where(and(eq(paAttachments.orgId, orgId), inArray(paAttachments.requestId, pageIds)))
        .orderBy(asc(paAttachments.uploadedAt), asc(paAttachments.id))
    : [];
  const attachmentsByRequest = new Map<string, { id: string; fileName: string }[]>();
  for (const a of attachmentRows) attachmentsByRequest.set(a.requestId, [...(attachmentsByRequest.get(a.requestId) ?? []), { id: a.id, fileName: a.fileName }]);

  const rows = pageRecords.map((r): FinanceListRow => {
    const mode = r.paymentMode as PaymentMode;
    const approvals = approvalsById.get(r.id) ?? [];
    const aging = stageAging(agingSubject(r, approvals, firstPayment.get(r.id) ?? null), { now, staleAfterDays });
    const basic = basicAmountOf(r);
    return {
      id: r.id,
      reference: displayNoFor(mode, r.serialNo, r.cashVoucherNo),
      typeLabel: submissionTypeLabelFor(mode, labels),
      requestType: r.requestType,
      formDate: r.formDate,
      payeeName: r.payeeName,
      amount: r.amount,
      paymentMode: mode,
      submittedByName: r.submittedByName,
      submittedByDepartment: r.submittedByDepartment,
      status: r.status,
      stage: pipelineStageFor(r, r.stagePlan, approvals),
      adminRemarks: r.adminRemarks,
      sentBack: sentBackStatus(r.sentBackAt, r.editTokenExpiresAt, now, staleAfterDays),
      rejectedBy: r.rejectedBy,
      rejectedAt: r.rejectedAt ? r.rejectedAt.toISOString() : null,
      rejectionRemarks: r.rejectionRemarks,
      bankDetailsMismatch: r.bankDetailsMismatch,
      payableAmount: r.payableAmount,
      billPassedFor: r.billPassedFor,
      basicAmount: basic,
      gstAmount: r.gstAmount,
      totalPaid: r.totalPaid,
      payableSet: payableIsSet(r),
      payableNotSet: payableNotSetLabel(r),
      aging: aging ? { label: aging.label, days: aging.days, isStale: aging.isStale } : null,
      attachments: attachmentsByRequest.get(r.id) ?? [],
      pdfHref: requestPdfPath(r.id),
      pdfLabel: `Download ${documentLabelFor(mode, labels)}`,
      href: financeRequestPath(r.id),
      selectable: bulk !== "payment" || paCan(ctx, mode === "NEFT" ? "finance.pay_neft" : "finance.pay_cash"),
    };
  });

  const metricOf = (list: StageMetric[], t: StageTab) => list.find((m) => m.tab === t) ?? { tab: t, count: 0, sum: 0 };
  return {
    query: { ...query, page },
    defaultMode,
    tabs: tabList.map((t) => ({ tab: t, label: financeTabLabel(t), count: t === "all" ? null : metricOf(tabMetrics, t).count })),
    summary: summaryTabs.map((t) => ({ tab: t, label: financeTabLabel(t), count: metricOf(summaryMetrics, t).count, sum: metricOf(summaryMetrics, t).sum })),
    levels,
    total: { count: totalCount, amount: Number(totalRow[0]?.sum ?? 0) },
    page,
    totalPages,
    rows,
    bulkAction: bulk,
    needsPayableCount: needsPayableRow[0]?.count ?? 0,
    analytics: buildFinanceAnalytics(analyticsRows, now),
    financialYear,
    staleAfterDays,
    bulkLimit: ctx.settings.bulkLimit,
    can: { export: paCan(ctx, "finance.export"), bulk: paCan(ctx, "finance.bulk") },
  };
}

// ---------------------------------------------------------------------------------------------
// The Excel export (the filter boxes only, as in the original)
// ---------------------------------------------------------------------------------------------

/**
 * The Excel export (port of app/api/admin/export/route.ts): every request of this organisation the person may see that matches the
 * filter boxes (status, dates, payee, department, payment mode, search), across all pages, in the chosen sort (otherwise newest first).
 * As in the original the tab and the default payment mode are not applied: the file holds every stage.
 */
export async function loadFinanceExportRows(db: DB, ctx: PaContext, raw: SearchParamsRecord | URLSearchParams): Promise<ExportRow[]> {
  const { filters, sort, dir } = parseFinanceQuery(raw);
  const rows = await db
    .select()
    .from(paRequests)
    .where(buildFinanceExportWhere(ctx, filters))
    .orderBy(buildFinanceExportOrderBy(sort, dir));
  const authorityIds = [...new Set(rows.map((r) => r.recommendingAuthorityId))];
  const names = new Map<string, string>();
  if (authorityIds.length) {
    for (const a of await db.select({ id: paAuthorities.id, name: paAuthorities.name }).from(paAuthorities).where(and(eq(paAuthorities.orgId, ctx.org.id), inArray(paAuthorities.id, authorityIds)))) names.set(a.id, a.name);
  }
  return rows.map((request) => ({ request, authorityName: names.get(request.recommendingAuthorityId) ?? null }));
}

// ---------------------------------------------------------------------------------------------
// One request
// ---------------------------------------------------------------------------------------------

export interface FinanceRequestDetail {
  request: PaRequest;
  heading: string;
  documentLabel: string;
  displayNo: string;
  stage: string;
  authorityName: string | null;
  attachments: { id: string; fileName: string; docType: string; sizeBytes: number }[];
  voucherItems: (typeof paCashVoucherItems.$inferSelect)[];
  paymentEntries: { id: string; amount: string; remarks: string; paidAt: Date; paidBy: string }[];
  audit: { id: string; action: string; actor: string; createdAt: Date; ipAddress: string | null }[];
  /** Every approval-level decision (all submission rounds), oldest first. */
  approvals: { id: string; stageName: string; decision: string; actedByName: string; remarks: string | null; actedAt: Date; revision: number }[];
  /** Which Finance steps the stage guard allows right now (the writer checks again). */
  allowed: { receive: boolean; verify: boolean; payment: boolean };
  /** The authority or approval level the request is waiting on (Finance cannot act before it), or null. */
  waitingOn: { kind: "AUTHORITY" | "APPROVAL"; name: string } | null;
  sentBack: SentBackStatus | null;
  labels: RequestTypeLabels;
  tdsRates: number[];
}

/** One request for the Finance page, or null when it does not exist in this organisation or this person may not see it. */
export async function loadFinanceRequest(db: DB, ctx: PaContext, id: string, now: Date): Promise<FinanceRequestDetail | null> {
  if (!UUID_RE.test(id)) return null;
  const orgId = ctx.org.id;
  const [request] = await db.select().from(paRequests).where(and(eq(paRequests.id, id), eq(paRequests.orgId, orgId)));
  if (!request || !(await canViewRequest(db, ctx, request))) return null;

  const [authority, attachments, voucherItems, paymentEntries, audit, approvals, labels, tdsRates] = await Promise.all([
    db.select({ name: paAuthorities.name }).from(paAuthorities).where(and(eq(paAuthorities.id, request.recommendingAuthorityId), eq(paAuthorities.orgId, orgId))),
    db
      .select({ id: paAttachments.id, fileName: paAttachments.fileName, docType: paAttachments.docType, sizeBytes: paAttachments.sizeBytes })
      .from(paAttachments)
      .where(and(eq(paAttachments.orgId, orgId), eq(paAttachments.requestId, id)))
      .orderBy(asc(paAttachments.uploadedAt), asc(paAttachments.id)),
    db.select().from(paCashVoucherItems).where(and(eq(paCashVoucherItems.orgId, orgId), eq(paCashVoucherItems.requestId, id))).orderBy(asc(paCashVoucherItems.sortOrder), asc(paCashVoucherItems.createdAt)),
    db
      .select({ id: paPaymentEntries.id, amount: paPaymentEntries.amount, remarks: paPaymentEntries.remarks, paidAt: paPaymentEntries.paidAt, paidBy: paPaymentEntries.paidBy })
      .from(paPaymentEntries)
      .where(and(eq(paPaymentEntries.orgId, orgId), eq(paPaymentEntries.requestId, id)))
      .orderBy(asc(paPaymentEntries.paidAt), asc(paPaymentEntries.createdAt)),
    db
      .select({ id: paAuditLog.id, action: paAuditLog.action, actor: paAuditLog.actor, createdAt: paAuditLog.createdAt, ipAddress: paAuditLog.ipAddress })
      .from(paAuditLog)
      .where(and(eq(paAuditLog.orgId, orgId), eq(paAuditLog.requestId, id)))
      .orderBy(desc(paAuditLog.createdAt), desc(paAuditLog.id)),
    db
      .select({
        id: paRequestApprovals.id,
        stageName: paRequestApprovals.stageName,
        decision: paRequestApprovals.decision,
        actedByName: paRequestApprovals.actedByName,
        remarks: paRequestApprovals.remarks,
        actedAt: paRequestApprovals.actedAt,
        revision: paRequestApprovals.revision,
      })
      .from(paRequestApprovals)
      .where(and(eq(paRequestApprovals.orgId, orgId), eq(paRequestApprovals.requestId, id)))
      .orderBy(asc(paRequestApprovals.actedAt), asc(paRequestApprovals.position)),
    loadRequestTypeLabels(db, orgId),
    loadTdsRates(db, orgId),
  ]);

  const records = (await approvalRecordsFor(db, orgId, [id])).get(id) ?? [];
  const guard = (target: "RECEIVE" | "VERIFY" | "PAYMENT") => canActOnStage(target, request, request.stagePlan, records);
  const receive = guard("RECEIVE");
  const verify = guard("VERIFY");
  const payment = guard("PAYMENT");
  const info = pipelineStageInfo(request, request.stagePlan, records);
  const mode = request.paymentMode as PaymentMode;
  return {
    request,
    heading: requestHeadingFor({ requestType: request.requestType as PaRequestType, paymentMode: mode }, labels),
    documentLabel: documentLabelFor(mode, labels),
    displayNo: displayNoFor(mode, request.serialNo, request.cashVoucherNo),
    stage: pipelineStageFor(request, request.stagePlan, records),
    authorityName: authority[0]?.name ?? null,
    attachments,
    voucherItems,
    paymentEntries,
    audit,
    approvals,
    allowed: { receive: receive.ok, verify: verify.ok, payment: payment.ok },
    waitingOn: request.status === "SUBMITTED" && (info.stage?.kind === "AUTHORITY" || info.stage?.kind === "APPROVAL") ? { kind: info.stage.kind, name: info.stage.name } : null,
    sentBack: request.status === "SENT_BACK" ? sentBackStatus(request.sentBackAt, request.editTokenExpiresAt, now, ctx.settings.staleAfterDays) : null,
    labels,
    tdsRates,
  };
}
