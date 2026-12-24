/**
 * What the Approvals, Approval detail, My requests and Team pages show. Every loader starts with `connection()` and
 * the access layer (`needPa`), and every query is filtered by the person's own organisation; a row the person may not
 * see is "not found" (404), never "forbidden". The tables are built by lib/payadv/dashboard/query.ts (the Excel report
 * uses the same functions, so the report can never hold a row the table would not).
 */
import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { approvalRecordsFor, canMemberActOnStage, listApprovals } from "@/db/payadv/approval-writer";
import { loadRequestTypeLabels } from "@/db/payadv/request-state-writer";
import { paAttachments, paAuthorities, paCashVoucherItems, paDocumentRules, paRequests } from "@/db/schema-payadv";
import { canViewRequest } from "@/lib/payadv/access/request-scope";
import { DOC_TYPE_NAMES } from "@/lib/payadv/attachments/document-rules";
import { needPa, paCan } from "@/lib/payadv/context";
import { hasActiveFilters, parseDashboardFilters } from "@/lib/payadv/dashboard/filters";
import { approvalsView, loadDashboardTable, loadExecutiveData, myRequestsView, pendingRefundCount, teamView, viewerAuthority } from "@/lib/payadv/dashboard/query";
import { resolveApprovalsTab, teamGrantsFor } from "@/lib/payadv/dashboard/scope";
import { buildExecutiveSummaryMetrics, calculateIntervalMetrics, requestsPerMonth } from "@/lib/payadv/dashboard/executive";
import { displayNoFor, documentLabelFor, type PaymentMode } from "@/lib/payadv/document-identity";
import { pipelineStageInfo } from "@/lib/payadv/pipeline";

type Sp = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------------------------
// Approvals (the Recommending Authority's and the approval levels' queue)
// ---------------------------------------------------------------------------------------------

export async function getApprovalsPage(sp: Sp) {
  await connection();
  const ctx = await needPa(["authority.act", "approval.act"]);
  const now = new Date();
  const authority = await viewerAuthority(db, ctx);
  const isExecutive = !!authority?.isExecutive;
  const tab = resolveApprovalsTab(first(sp.tab), isExecutive);
  const pendingRefunds = await pendingRefundCount(db, ctx);
  const base = { isExecutive, canAuthority: !!authority, authorityName: authority?.name ?? null, pendingRefunds };

  if (tab === "executive") {
    const data = await loadExecutiveData(db, ctx.org.id);
    return {
      ...base,
      tab: "executive" as const,
      metrics: buildExecutiveSummaryMetrics(data.metrics, data.levels > 0),
      intervals: calculateIntervalMetrics(data.intervalRows, now),
      perMonth: requestsPerMonth(data.intervalRows, now),
      withApprovalLevels: data.levels > 0,
    };
  }

  const view = await approvalsView(db, ctx, tab);
  // Pending has no filters (as in the original); History has stage, decision, search, dates and sort.
  const filters = tab === "history" ? parseDashboardFilters(sp, { decision: true }) : {};
  const table = await loadDashboardTable(db, ctx, view, filters, { downloads: false, filtersEnabled: tab === "history", now });
  return { ...base, tab, filters, table, hasFilters: hasActiveFilters(filters), orgName: ctx.org.name };
}

// ---------------------------------------------------------------------------------------------
// My requests (the original "My Submissions") and Team
// ---------------------------------------------------------------------------------------------

export async function getMyRequestsPage(sp: Sp) {
  await connection();
  // The same rule as the desk's "My requests" tab (see components/payadv/desk-shell.tsx).
  const ctx = await needPa(["view.own", "submit.create"]);
  const filters = parseDashboardFilters(sp, { decision: false });
  const table = await loadDashboardTable(db, ctx, myRequestsView(ctx), filters, { downloads: true, filtersEnabled: true });
  return { filters, table, hasFilters: hasActiveFilters(filters), email: ctx.user.email };
}

export async function getTeamPage(sp: Sp) {
  await connection();
  const ctx = await needPa(["view.branch", "view.department"]);
  const view = teamView(ctx, first(sp.scope));
  const filters = parseDashboardFilters(sp, { decision: false });
  if (!view?.grant) return { grants: teamGrantsFor(ctx), grant: null, filters, table: null, hasFilters: false };
  const table = await loadDashboardTable(db, ctx, view, filters, { downloads: true, filtersEnabled: true });
  return { grants: view.grants ?? [], grant: view.grant, filters, table, hasFilters: hasActiveFilters(filters) };
}

// ---------------------------------------------------------------------------------------------
// One request, for an approver
// ---------------------------------------------------------------------------------------------

async function documentLabeler(orgId: string, requestType: string) {
  const rules = await db
    .select({ docType: paDocumentRules.docType, label: paDocumentRules.label })
    .from(paDocumentRules)
    .where(and(eq(paDocumentRules.orgId, orgId), eq(paDocumentRules.requestType, requestType)));
  return (docType: string) => rules.find((r) => r.docType === docType)?.label?.trim() || DOC_TYPE_NAMES[docType] || docType;
}

export async function getApprovalDetail(id: string) {
  await connection();
  const ctx = await needPa(["authority.act", "approval.act"]);
  if (!UUID.test(id)) notFound();
  const orgId = ctx.org.id;
  const [row] = await db
    .select()
    .from(paRequests)
    .where(and(eq(paRequests.id, id), eq(paRequests.orgId, orgId)));
  // Another organisation's request, or one this person may not see: "not found", the same answer as an id that does not exist.
  if (!row || !(await canViewRequest(db, ctx, row))) notFound();

  const [authority, files, voucherItems, history, labels, labelOf, approvals] = await Promise.all([
    db
      .select({ id: paAuthorities.id, name: paAuthorities.name, isExecutive: paAuthorities.isExecutive })
      .from(paAuthorities)
      .where(and(eq(paAuthorities.id, row.recommendingAuthorityId), eq(paAuthorities.orgId, orgId)))
      .then((r) => r[0] ?? null),
    db.select().from(paAttachments).where(and(eq(paAttachments.requestId, row.id), eq(paAttachments.orgId, orgId))).orderBy(asc(paAttachments.uploadedAt)),
    db.select().from(paCashVoucherItems).where(and(eq(paCashVoucherItems.requestId, row.id), eq(paCashVoucherItems.orgId, orgId))).orderBy(asc(paCashVoucherItems.sortOrder)),
    listApprovals(db, orgId, row.id),
    loadRequestTypeLabels(db, orgId),
    documentLabeler(orgId, row.requestType),
    approvalRecordsFor(db, orgId, [row.id]),
  ]);

  // What this person may do here. Every action re-checks this on the server (lib/payadv/actions/approvals.ts).
  const isOwnAuthority = paCan(ctx, "authority.act") && !!ctx.member.authorityId && ctx.member.authorityId === row.recommendingAuthorityId;
  const isExecutive = isOwnAuthority && !!authority?.isExecutive;
  const waitingForAuthority = row.status === "SUBMITTED" && !row.authorityApprovedAt && !row.authorityRejectedAt;
  const canActAsAuthority = isOwnAuthority && !isExecutive && waitingForAuthority;

  const records = approvals.get(row.id) ?? [];
  const info = pipelineStageInfo(
    { status: row.status, paymentMode: row.paymentMode, totalPaid: row.totalPaid, authorityApprovedAt: row.authorityApprovedAt, financeReceivedAt: row.financeReceivedAt, verifiedAt: row.verifiedAt, paymentDoneAt: row.paymentDoneAt, revisionCount: row.revisionCount },
    row.stagePlan,
    records,
  );
  let levelAction: { stageId: string; stageName: string } | null = null;
  if (row.status === "SUBMITTED" && paCan(ctx, "approval.act") && info.stage?.kind === "APPROVAL") {
    const mayAct = await canMemberActOnStage(db, orgId, ctx.member.id, info.stage, {
      submittedByMemberId: row.submittedByMemberId,
      submittedByEmail: row.submittedByEmail,
      submittedByDepartment: row.submittedByDepartment,
      recommendingAuthorityId: row.recommendingAuthorityId,
    });
    if (mayAct) levelAction = { stageId: info.stage.id, stageName: info.stage.name };
  }

  const paymentMode = row.paymentMode as PaymentMode;
  return {
    id: row.id,
    requestType: row.requestType,
    reference: displayNoFor(paymentMode, row.serialNo, row.cashVoucherNo),
    internalRef: paymentMode === "CASH" ? row.serialNo : null,
    documentLabel: documentLabelFor(paymentMode, labels),
    status: row.status,
    stageLabel: info.label,
    revisionCount: row.revisionCount,
    previousRemarks: row.adminRemarks,
    // Never the tokens: only what the page prints.
    request: {
      submittedByName: row.submittedByName,
      submittedByEmail: row.submittedByEmail,
      submittedByDepartment: row.submittedByDepartment,
      branch: row.branch,
      submittedAt: row.submittedAt,
      formDate: row.formDate,
      payeeName: row.payeeName,
      payeeAddress: row.payeeAddress,
      payeeEmail: row.payeeEmail,
      payeeContactPerson: row.payeeContactPerson,
      payeeContactPhone: row.payeeContactPhone,
      payeeGstin: row.payeeGstin,
      payeeUdyamNumber: row.payeeUdyamNumber,
      poNumber: row.poNumber,
      poDate: row.poDate,
      deliveryChallanNo: row.deliveryChallanNo,
      deliveryChallanDate: row.deliveryChallanDate,
      billNo: row.billNo,
      billDate: row.billDate,
      amount: row.amount,
      basicAmount: row.basicAmount,
      gstAmount: row.gstAmount,
      natureOfExpenditure: row.natureOfExpenditure,
      enclosures: row.enclosures,
      specialRemarks: row.specialRemarks,
      paymentMode: row.paymentMode,
      bankAccountNo: row.bankAccountNo,
      bankIfsc: row.bankIfsc,
      beneficiaryName: row.beneficiaryName,
      bankName: row.bankName,
    },
    authorityName: authority?.name ?? null,
    documents: files.map((f) => ({ id: f.id, fileName: f.fileName, label: labelOf(f.docType) })),
    voucherItems: voucherItems.map((v) => ({ id: v.id, description: v.description, amount: v.amount, billNo: v.billNo, billDate: v.billDate, attachmentId: v.attachmentId })),
    history,
    decision: {
      rejected: row.status === "REJECTED" ? { at: row.rejectedAt, remarks: row.rejectionRemarks } : null,
      recommended: row.authorityApprovedAt && row.status !== "REJECTED" ? { at: row.authorityApprovedAt, remarks: row.authorityRemarks } : null,
      sentBack: row.authorityRejectedAt && !row.authorityApprovedAt && row.status !== "REJECTED" ? { at: row.authorityRejectedAt, remarks: row.authorityRemarks } : null,
    },
    isExecutive,
    canActAsAuthority,
    levelAction,
  };
}
