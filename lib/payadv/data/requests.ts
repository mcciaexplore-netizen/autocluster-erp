/**
 * The request forms and the submitter's own view of a request: what the pages under /payment-desk/new/<type> and
 * /payment-desk/requests/<id> show. Every loader checks access first (`submit.create` to fill a form in; any member to open
 * a request they are allowed to see) and reads only the signed-in person's own organisation.
 */
import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { loadFormSetup } from "@/db/payadv/request-writer";
import { approvalRecordsFor } from "@/db/payadv/approval-writer";
import { paAttachments, paAuthorities, paCashVoucherItems, paRequests } from "@/db/schema-payadv";
import { canViewRequest } from "@/lib/payadv/access/request-scope";
import { DOC_TYPE_NAMES } from "@/lib/payadv/attachments/document-rules";
import { needPa, paCan } from "@/lib/payadv/context";
import { displayNoFor, documentLabelFor, requestHeadingFor, requestTypeLabelFor, type PaymentMode } from "@/lib/payadv/document-identity";
import { requestPath, requestEditPath, requestPdfPath, attachmentPath, newRequestPath } from "@/lib/payadv/links";
import type { PaRequestType } from "@/lib/payadv/permissions";
import { pipelineStageInfo } from "@/lib/payadv/pipeline";
import { buildSubmitterPrefill } from "@/lib/payadv/staff-autofill";
import { requestTypeForSlug, slugForType, type FormRequestType, type RequestFormConfig } from "@/lib/payadv/form/config";
import { loadCorrection, type Correction } from "@/lib/payadv/form/correction";
import { buildFormConfig, signedInEndpoints } from "@/lib/payadv/form/load";
import { submitterPrefillValues } from "@/lib/payadv/form/values";
import type { PaymentAdviceFormInput } from "@/lib/payadv/validation/payment-advice";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NewRequestForm {
  config: RequestFormConfig;
  prefill: Partial<PaymentAdviceFormInput>;
}

/** The person's own details from their latest earlier request (found by the sign-in email alone, never by name), if any. */
async function submitterPrefill(orgId: string, user: { name: string; email: string }, branches: readonly string[]) {
  try {
    const [last] = await db
      .select({
        name: paRequests.submittedByName,
        department: paRequests.submittedByDepartment,
        branch: paRequests.branch,
        authorityId: paRequests.recommendingAuthorityId,
        authorityActive: paAuthorities.isActive,
      })
      .from(paRequests)
      .leftJoin(paAuthorities, and(eq(paAuthorities.id, paRequests.recommendingAuthorityId), eq(paAuthorities.orgId, orgId)))
      .where(and(eq(paRequests.orgId, orgId), sql`lower(trim(${paRequests.submittedByEmail})) = ${user.email.trim().toLowerCase()}`))
      .orderBy(desc(paRequests.submittedAt))
      .limit(1);
    return submitterPrefillValues(buildSubmitterPrefill({ account: { fullName: user.name, email: user.email }, last: last ?? null, branches }));
  } catch (error) {
    // The form must always open: without the prefill it is simply an empty form.
    console.warn("[Payment Desk] submitter prefill unavailable; rendering an empty form", error);
    return {};
  }
}

/**
 * A new request form: the organisation's own branches, departments, authorities, document slots and limits, with the signed-in
 * person's details filled in. A page name that is not one of the three forms, or a type the organisation switched off, is "not found".
 */
export async function getNewRequestForm(slug: string) {
  await connection();
  const ctx = await needPa("submit.create");
  const requestType = requestTypeForSlug(slug);
  if (!requestType) notFound();
  const setup = await loadFormSetup(db, ctx.org.id);
  if (!setup || !setup.types.some((t) => t.type === requestType && t.enabled)) notFound();
  const [config, prefill] = await Promise.all([
    buildFormConfig(db, {
      setup,
      requestType,
      endpoints: signedInEndpoints("/api/payment-desk/requests", !!process.env.GEMINI_API_KEY),
      afterSubmit: { kind: "redirect", pathTemplate: requestPath("{id}") },
      isResubmission: false,
    }),
    submitterPrefill(ctx.org.id, ctx.user, setup.branches),
  ]);
  return { config, prefill } satisfies NewRequestForm;
}

/** A request the signed-in person submitted that was sent back, for them to correct. Anything else is "not found" (or goes back to the request's own page). */
export async function getCorrectionForm(id: string) {
  await connection();
  const ctx = await needPa("submit.create");
  if (!UUID_RE.test(id)) notFound();
  const [row] = await db.select().from(paRequests).where(and(eq(paRequests.id, id), eq(paRequests.orgId, ctx.org.id)));
  const mine = !!row && (row.submittedByMemberId === ctx.member.id || row.submittedByEmail.trim().toLowerCase() === ctx.user.email.trim().toLowerCase());
  if (!row || !mine) notFound();
  if (row.status !== "SENT_BACK") redirect(requestPath(row.id));
  const correction = await loadCorrection(db, row, { endpoints: signedInEndpoints(`/api/payment-desk/requests/${row.id}/resubmit`, false), afterSubmit: { kind: "redirect", pathTemplate: requestPath("{id}") } });
  if (!correction) notFound();
  return correction satisfies Correction;
}

export interface RequestView {
  id: string;
  orgId: string;
  requestType: PaRequestType;
  paymentMode: PaymentMode;
  heading: string;
  /** The document's name as printed ("Cash Payment Voucher", "Payment Advice", or the organisation's own wording). */
  documentLabel: string;
  /** The kind of request as the organisation names it ("Cash Voucher", "Payment Advice", "Staff Reimbursement"). */
  typeLabel: string;
  serialNo: string;
  displayNo: string;
  internalRef: string | null;
  status: string;
  stageLabel: string;
  revisionCount: number;
  payeeName: string;
  amount: string;
  billNo: string;
  submittedByName: string;
  submittedByDepartment: string;
  branch: string;
  natureOfExpenditure: string;
  adminRemarks: string | null;
  rejectionRemarks: string | null;
  authorityName: string;
  items: { description: string; amount: string; billNo: string | null; billDate: string | null }[];
  attachments: { id: string; fileName: string; label: string; href: string }[];
  isSubmitter: boolean;
  canCorrect: boolean;
  editPath: string;
  pdfPath: string;
  newRequestPath: string;
  newRequestLabel: string;
  authorityPathTemplate: string;
}

/**
 * One request as its submitter (or anyone allowed to see it: Finance, the authority, branch and department views, approval levels)
 * is shown it. A request the person may not see is "not found", never "forbidden", so ids cannot be probed.
 */
export async function getRequestView(id: string) {
  await connection();
  const ctx = await needPa();
  if (!UUID_RE.test(id)) notFound();
  const [row] = await db.select().from(paRequests).where(and(eq(paRequests.id, id), eq(paRequests.orgId, ctx.org.id)));
  if (!row || !(await canViewRequest(db, ctx, row))) notFound();

  const [setup, items, attachments, [authority], approvals] = await Promise.all([
    loadFormSetup(db, ctx.org.id),
    db.select().from(paCashVoucherItems).where(and(eq(paCashVoucherItems.requestId, row.id), eq(paCashVoucherItems.orgId, ctx.org.id))).orderBy(asc(paCashVoucherItems.sortOrder)),
    db.select().from(paAttachments).where(and(eq(paAttachments.requestId, row.id), eq(paAttachments.orgId, ctx.org.id))).orderBy(asc(paAttachments.uploadedAt)),
    db.select({ name: paAuthorities.name }).from(paAuthorities).where(and(eq(paAuthorities.id, row.recommendingAuthorityId), eq(paAuthorities.orgId, ctx.org.id))),
    approvalRecordsFor(db, ctx.org.id, [row.id]),
  ]);
  const labels = setup?.labels ?? {};
  const paymentMode = row.paymentMode as PaymentMode;
  const requestType = row.requestType as PaRequestType;
  const displayNo = displayNoFor(paymentMode, row.serialNo, row.cashVoucherNo);
  const isSubmitter = row.submittedByMemberId === ctx.member.id || row.submittedByEmail.trim().toLowerCase() === ctx.user.email.trim().toLowerCase();
  const view: RequestView = {
    id: row.id,
    orgId: row.orgId,
    requestType,
    paymentMode,
    heading: requestHeadingFor({ requestType, paymentMode }, labels),
    documentLabel: documentLabelFor(paymentMode, labels),
    typeLabel: requestTypeLabelFor(requestType === "REFUND" ? "PAYMENT_ADVICE" : requestType, labels),
    serialNo: row.serialNo,
    displayNo,
    internalRef: displayNo !== row.serialNo ? row.serialNo : null,
    status: row.status,
    stageLabel: pipelineStageInfo(row, row.stagePlan, approvals.get(row.id) ?? []).label,
    revisionCount: row.revisionCount,
    payeeName: row.payeeName,
    amount: row.amount,
    billNo: row.billNo,
    submittedByName: row.submittedByName,
    submittedByDepartment: row.submittedByDepartment,
    branch: row.branch ?? "",
    natureOfExpenditure: row.natureOfExpenditure,
    adminRemarks: row.adminRemarks,
    rejectionRemarks: row.rejectionRemarks,
    authorityName: authority?.name ?? "Finance & Accounts",
    items: items.map((item) => ({ description: item.description, amount: item.amount, billNo: item.billNo, billDate: item.billDate })),
    attachments: attachments.map((a) => ({ id: a.id, fileName: a.fileName, label: DOC_TYPE_NAMES[a.docType] ?? a.docType, href: attachmentPath(a.id) })),
    isSubmitter,
    canCorrect: isSubmitter && row.status === "SENT_BACK" && paCan(ctx, "submit.create"),
    editPath: requestEditPath(row.id),
    pdfPath: requestPdfPath(row.id),
    // The original's "Submit another Payment Advice" always leads to the Payment Advice form (app/submitted/[serial]/page.tsx:166-173).
    newRequestPath: newRequestPath("payment_advice"),
    newRequestLabel: requestTypeLabelFor("PAYMENT_ADVICE", labels),
    authorityPathTemplate: "/pd/authority/{token}",
  };
  return view;
}
