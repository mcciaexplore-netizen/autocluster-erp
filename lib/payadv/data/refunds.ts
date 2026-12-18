/**
 * Page data for every Third Party Refund screen (both sides). Each loader starts with `await connection()`
 * and then asks the access layer (`needPa`), so a signed-out person is sent to sign in and a person without
 * the permission gets the 403 page. Every query is limited to the person's own organisation, and what a
 * person may open is decided by ONE rule (lib/payadv/refund/access.ts): anyone else gets `notFound()` (404),
 * never "forbidden", so refund ids can't be probed. Nothing returned here carries a storage address: the
 * documents are links to the permission-checked route (see lib/payadv/refund/view.ts).
 *
 *   getRefundFormData        New Third Party Refund (needs submit.create)
 *   getMyRefunds             My Third Party Refunds
 *   getRefundDetail          one refund, for everyone who may see it (submitter, named authority, approver, Finance)
 *   getRefundForEdit         the submitter's edit-and-resubmit page
 *   getRefundSubmitted       the confirmation screen
 *   getAuthorityRefunds      Refund Requests naming the person (authority.act / approval.act)
 *   getAuthorityRefundReview the authority's review page of one refund
 *   getFinanceRefunds        Finance's Refund Requests (needs refunds.view)
 *   getRefundsWaitingNotice  "N third party refund requests waiting for your recommendation" for the approvals area
 */
import "server-only";
import { and, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { isRefundId, isRefundTypeEnabled, listAuthorityChoices, listBranchNames, listDepartmentNames, listRefundDocumentRules, loadRefundBundle, loadSubmitterDefaults, refundsNewestFirst, withStandings, type RefundBundle, type RefundListRow } from "@/db/payadv/refund-writer";
import { paAuditLog, paRefundRequests } from "@/db/schema-payadv";
import { fileLimitsFrom } from "@/lib/payadv/attachments/limits";
import { blobConfigured } from "@/lib/blob";
import { needPa, paCan, type PaContext } from "@/lib/payadv/context";
import { todayInIst } from "@/lib/payadv/date-time";
import { refundPdfPath } from "@/lib/payadv/links";
import {
  REFUND_VIEW_PERMISSIONS,
  approverRefundIds,
  canViewRefund,
  decisionRoleFor,
  isNamedAuthority,
  isRefundSubmitter,
  mySubmittedRefundsWhere,
  namedAuthorityRefundsWhere,
  refundScopeWhere,
} from "@/lib/payadv/refund/access";
import { REFUND_AUDIT_ACTION, sumRupees } from "@/lib/payadv/refund/decision";
import { buildRefundWhere, hasRefundFilters, parseRefundFilterParams, REFUND_LIST_ORDER } from "@/lib/payadv/refund/filters";
import { effectiveRefundPlan, isWaiting, type RefundStanding } from "@/lib/payadv/refund/status";
import { toDocumentViews, toRefundView, type RefundDocumentView } from "@/lib/payadv/refund/view";
import type { DocumentRuleRow } from "@/lib/payadv/attachments/document-rules";

type SearchParams = Record<string, string | string[] | undefined>;

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

/** One line of a refund list. */
export interface RefundListItem {
  id: string;
  serialNo: string;
  requestDate: string;
  submittedByName: string;
  submittedByEmail: string;
  submittedByDepartment: string;
  branch: string;
  payeeName: string;
  natureOfExpenditure: string;
  totalAmount: string;
  authorityName: string;
  documentCount: number;
  /** The documents as links to the permission-checked route (never a storage address). */
  documents: RefundDocumentView[];
  standing: RefundStanding;
  /** What the person may do about it right now: decide as the authority / as an approval level. */
  canDecide: boolean;
}

const toItem = (row: RefundListRow, rules: readonly DocumentRuleRow[], canDecide = false): RefundListItem => ({
  id: row.refund.id,
  serialNo: row.refund.serialNo,
  requestDate: row.refund.requestDate,
  submittedByName: row.refund.submittedByName,
  submittedByEmail: row.refund.submittedByEmail,
  submittedByDepartment: row.refund.submittedByDepartment,
  branch: row.refund.branch,
  payeeName: row.refund.payeeName,
  natureOfExpenditure: row.refund.natureOfExpenditure,
  totalAmount: row.refund.totalAmount,
  authorityName: row.refund.recommendingAuthority,
  documentCount: row.refund.documents.length,
  documents: toDocumentViews(row.refund.id, row.refund.documents, rules),
  standing: row.standing,
  canDecide,
});

// ---------------------------------------------------------------------------------------------
// New Third Party Refund
// ---------------------------------------------------------------------------------------------

/** Everything the form needs, from the organisation's own tables: branches, departments, authorities, document rules, limits. */
export async function getRefundFormData() {
  await connection();
  const ctx = await needPa("submit.create");
  const orgId = ctx.org.id;
  // The organisation switched Third Party Refunds off: there is no such page (the original answered 404 while the feature was off).
  if (!(await isRefundTypeEnabled(db, orgId))) notFound();
  const [rules, branches, departments, authorities, defaults] = await Promise.all([
    listRefundDocumentRules(db, orgId),
    listBranchNames(db, orgId),
    listDepartmentNames(db, orgId),
    listAuthorityChoices(db, orgId),
    loadSubmitterDefaults(db, orgId, ctx.member.employeeId),
  ]);
  return {
    orgId,
    orgName: ctx.org.name,
    submitter: { name: ctx.user.name, email: ctx.user.email, department: defaults.department, branch: defaults.branch, authority: defaults.authority },
    rules,
    branches,
    departments,
    // Names and ids only: the authority's email address is not the submitter's business.
    authorities: authorities.map((a) => ({ id: a.id, name: a.name })),
    limits: fileLimitsFrom(ctx.settings),
    /** False on a copy of the app without file storage (localhost): documents cannot be uploaded there. */
    uploadsReady: blobConfigured(),
    today: todayInIst(new Date()),
  };
}

// ---------------------------------------------------------------------------------------------
// My Third Party Refunds
// ---------------------------------------------------------------------------------------------

/** The refunds this person submitted (their sign-in email, or their membership), newest first, with where each stands. */
export async function getMyRefunds() {
  await connection();
  const ctx = await needPa(["submit.create", "view.own"]);
  const where = mySubmittedRefundsWhere(ctx);
  const [rows, [totals]] = await Promise.all([
    db.select().from(paRefundRequests).where(where).orderBy(refundsNewestFirst),
    db.select({ n: count(), total: sql<string>`coalesce(sum(${paRefundRequests.totalAmount}), 0)::text` }).from(paRefundRequests).where(where),
  ]);
  const rules = await listRefundDocumentRules(db, ctx.org.id);
  const items = (await withStandings(db, ctx.org.id, rows)).map((row) => toItem(row, rules));
  return { email: ctx.user.email, items, count: totals?.n ?? 0, total: totals?.total ?? "0", canSubmit: paCan(ctx, "submit.create") };
}

// ---------------------------------------------------------------------------------------------
// One refund
// ---------------------------------------------------------------------------------------------

function historyOf(bundle: RefundBundle) {
  return bundle.history.map((h) => ({ id: h.id, revision: h.revision, decision: h.decision, decidedByName: h.decidedByName, decidedAt: h.decidedAt, remarks: h.remarks }));
}

/** The levels of the refund's own workflow: each with its name and what it has decided this round. */
function levelsOf(bundle: RefundBundle) {
  const { refund, approvals } = bundle;
  return effectiveRefundPlan(refund.stagePlan)
    .filter((stage) => stage.kind === "APPROVAL")
    .map((stage) => {
      const decided = [...approvals].reverse().find((a) => a.stageId === stage.id && a.revision === refund.revisionCount);
      return { id: stage.id, name: stage.name, decision: decided?.decision ?? null, decidedByName: decided?.actedByName ?? null, decidedAt: decided?.actedAt ?? null, remarks: decided?.remarks ?? null };
    });
}

/** A refund the person may open, with everything its screens show; 404 for one they may not (or another organisation's). */
async function loadDetail(ctx: PaContext, id: string) {
  if (!isRefundId(id)) notFound();
  const bundle = await loadRefundBundle(db, ctx.org.id, id);
  if (!bundle || !(await canViewRefund(db, ctx, bundle.refund))) notFound();
  const rules = await listRefundDocumentRules(db, ctx.org.id);
  const { refund, standing } = bundle;
  const isSubmitter = isRefundSubmitter(ctx, refund);
  return {
    refund: toRefundView(refund, rules),
    standing,
    authorityName: bundle.authority?.name ?? refund.recommendingAuthority,
    history: historyOf(bundle),
    levels: levelsOf(bundle),
    isSubmitter,
    isNamedAuthority: isNamedAuthority(ctx, refund),
    /** The submitter may correct it only while it is sent back. */
    canResubmit: isSubmitter && paCan(ctx, "submit.create") && standing.key === "SENT_BACK",
    /** Recommend / Send back / Reject: only the authority it names (or the assigned approver of its level) while it waits for them. */
    decideAs: await decisionRoleFor(db, ctx, refund, standing.waitingOn),
    pdfHref: refundPdfPath(refund.id),
    pdfDownloadHref: `${refundPdfPath(refund.id)}?download=1`,
  };
}

/** One refund for anyone who may see it: its submitter, the authority it names, an assigned approver, Finance. */
export async function getRefundDetail(id: string) {
  await connection();
  const ctx = await needPa(REFUND_VIEW_PERMISSIONS);
  return loadDetail(ctx, id);
}

/** The edit-and-resubmit page: only the person who submitted it (404 for anyone else). Once it is not waiting for corrections the page says so. */
export async function getRefundForEdit(id: string) {
  await connection();
  const ctx = await needPa("submit.create");
  if (!isRefundId(id)) notFound();
  const bundle = await loadRefundBundle(db, ctx.org.id, id);
  if (!bundle || !isRefundSubmitter(ctx, bundle.refund)) notFound();
  const { refund, standing } = bundle;
  const [rules, authorities] = await Promise.all([listRefundDocumentRules(db, ctx.org.id), listAuthorityChoices(db, ctx.org.id)]);
  const view = toRefundView(refund, rules);
  return {
    orgId: ctx.org.id,
    refund: view,
    standing,
    /** True while it waits for the submitter's corrections (the authority, or an approval level, sent it back). */
    waiting: standing.key === "SENT_BACK",
    authorityName: bundle.authority?.name ?? refund.recommendingAuthority,
    authorityKnown: authorities.some((a) => a.id === refund.authorityId),
    rules,
    limits: fileLimitsFrom(ctx.settings),
    uploadsReady: blobConfigured(),
    today: todayInIst(new Date()),
  };
}

/** The confirmation screen after a refund was submitted or resubmitted: the submitter's own refund only. */
export async function getRefundSubmitted(id: string) {
  await connection();
  const ctx = await needPa("submit.create");
  if (!isRefundId(id)) notFound();
  const bundle = await loadRefundBundle(db, ctx.org.id, id);
  if (!bundle || !isRefundSubmitter(ctx, bundle.refund)) notFound();
  return {
    id: bundle.refund.id,
    serialNo: bundle.refund.serialNo,
    totalAmount: bundle.refund.totalAmount,
    authorityName: bundle.authority?.name ?? bundle.refund.recommendingAuthority,
    pdfHref: refundPdfPath(bundle.refund.id),
    pdfDownloadHref: `${refundPdfPath(bundle.refund.id)}?download=1`,
  };
}

// ---------------------------------------------------------------------------------------------
// The authority's side
// ---------------------------------------------------------------------------------------------

/**
 * The refunds that name the person as the Recommending Authority, plus those where they are an assigned
 * approver of a level (read only except for the decision buttons on the ones waiting for them). Waiting ones first.
 */
export async function getAuthorityRefunds() {
  await connection();
  const ctx = await needPa(["authority.act", "approval.act"]);
  const approverIds = await approverRefundIds(db, ctx);
  const named = namedAuthorityRefundsWhere(ctx);
  const where = approverIds.length ? or(named, refundScopeWhereApprover(ctx, approverIds)) : named;
  const rows = await db.select().from(paRefundRequests).where(and(eq(paRefundRequests.orgId, ctx.org.id), where)).orderBy(refundsNewestFirst);
  const withS = await withStandings(db, ctx.org.id, rows);
  const rules = await listRefundDocumentRules(db, ctx.org.id);
  const items: RefundListItem[] = [];
  for (const row of withS) {
    const role = await decisionRoleFor(db, ctx, row.refund, row.standing.waitingOn);
    items.push(toItem(row, rules, !!role));
  }
  // Waiting for this person first, then the rest, each group newest first (the order the rows came in).
  items.sort((a, b) => Number(b.canDecide) - Number(a.canDecide));
  return {
    items,
    count: items.length,
    total: sumRupees(items.map((i) => i.totalAmount)),
    waitingForMe: items.filter((i) => i.canDecide).length,
    asAuthority: paCan(ctx, "authority.act") && !!ctx.member.authorityId,
  };
}

/** `refundScopeWhere` restricted to the approver part: the refunds whose id the person is an assigned approver of. */
function refundScopeWhereApprover(ctx: PaContext, approverIds: readonly string[]) {
  return and(eq(paRefundRequests.orgId, ctx.org.id), inArray(paRefundRequests.id, [...approverIds]))!;
}

/** The review page of one refund: only for the authority it names, or an assigned approver of one of its levels (404 for anyone else). */
export async function getAuthorityRefundReview(id: string) {
  await connection();
  const ctx = await needPa(["authority.act", "approval.act"]);
  if (!isRefundId(id)) notFound();
  const bundle = await loadRefundBundle(db, ctx.org.id, id);
  if (!bundle) notFound();
  const { refund } = bundle;
  const named = isNamedAuthority(ctx, refund);
  const approver = named ? false : await canViewRefund(db, ctx, refund);
  if (!named && !approver) notFound();
  const detail = await loadDetail(ctx, id);
  // The resubmission notice reads the audit log, as the original did: how many times the submitter corrected it,
  // when they last did, and the remarks that last correction answered.
  const resubmissions = await db
    .select({ details: paAuditLog.details, createdAt: paAuditLog.createdAt })
    .from(paAuditLog)
    .where(and(eq(paAuditLog.orgId, ctx.org.id), eq(paAuditLog.refundId, refund.id), eq(paAuditLog.action, REFUND_AUDIT_ACTION.RESUBMITTED)))
    .orderBy(desc(paAuditLog.createdAt));
  const last = resubmissions[0] as { details: { sentBackRemarks?: string | null } | null; createdAt: Date } | undefined;
  return {
    ...detail,
    /** How many times the submitter corrected and resubmitted it. */
    resubmissions: resubmissions.length,
    lastResubmission: last ? { at: last.createdAt, previousRemarks: last.details?.sentBackRemarks ?? null } : null,
  };
}

/** For the approvals area: how many refunds wait for this person right now (as the authority or as an approval level). */
export async function getRefundsWaitingNotice() {
  await connection();
  const ctx = await needPa(["authority.act", "approval.act"]);
  const approverIds = await approverRefundIds(db, ctx);
  const named = namedAuthorityRefundsWhere(ctx);
  const where = approverIds.length ? or(named, refundScopeWhereApprover(ctx, approverIds)) : named;
  const rows = await db.select().from(paRefundRequests).where(and(eq(paRefundRequests.orgId, ctx.org.id), where)).orderBy(refundsNewestFirst);
  let waiting = 0;
  for (const row of await withStandings(db, ctx.org.id, rows)) {
    if (!isWaiting(row.standing.key)) continue;
    if (await decisionRoleFor(db, ctx, row.refund, row.standing.waitingOn)) waiting += 1;
  }
  return { count: waiting, href: "/payment-desk/approvals/refund" };
}

// ---------------------------------------------------------------------------------------------
// Finance
// ---------------------------------------------------------------------------------------------

/** Finance's list: every refund of the organisation, newest first, narrowed by branch and date. Needs refunds.view. */
export async function getFinanceRefunds(searchParams: SearchParams = {}) {
  await connection();
  const ctx = await needPa("refunds.view");
  const branches = await listBranchNames(db, ctx.org.id);
  const filters = parseRefundFilterParams(searchParams, branches);
  // `refundScopeWhere` for a Finance person is the organisation alone; the filters go on top of it, never instead.
  const where = and(buildRefundWhere(ctx.org.id, filters), refundScopeWhere(ctx))!;
  const [rows, [totals]] = await Promise.all([
    db.select().from(paRefundRequests).where(where).orderBy(REFUND_LIST_ORDER),
    db.select({ n: count(), total: sql<string>`coalesce(sum(${paRefundRequests.totalAmount}), 0)::text` }).from(paRefundRequests).where(where),
  ]);
  const rules = await listRefundDocumentRules(db, ctx.org.id);
  const items = (await withStandings(db, ctx.org.id, rows)).map((row) => toItem(row, rules));
  return { items, count: totals?.n ?? 0, total: totals?.total ?? "0", branches, filters, filtered: hasRefundFilters(filters) };
}
