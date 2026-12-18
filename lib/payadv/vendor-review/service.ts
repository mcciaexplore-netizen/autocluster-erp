/**
 * What Finance's vendor request actions do beyond the transactions of db/payadv/vendor-review-writer.ts:
 * read the browser's input with the original's schemas and messages, call the writer with the signed-in
 * person's organisation, and e-mail the submitter AFTER a send back commits.
 *
 * Shared by the server actions (lib/payadv/actions/vendor-requests.ts, what the screens call) and the API
 * routes (app/api/payment-desk/vendor-requests/[id]/*, app/api/payment-desk/vendor-review/[id]), so both
 * entry points answer the same words and codes. The caller has ALREADY checked `vendors.manage`; every id
 * from the browser is re-checked as belonging to `ctx.org` inside the writer.
 */
import "server-only";
import { db } from "@/db";
import {
  approveVendorRequest,
  performVendorReviewAction,
  sendBackVendorRequest,
  type ApproveResult,
  type Failure,
  type PaActor,
  type ReviewResult,
} from "@/db/payadv/vendor-review-writer";
import type { PaContext } from "@/lib/payadv/context";
import { canViewRequestRow } from "@/lib/payadv/access/request-scope";
import { displayNoFor, type PaymentMode } from "@/lib/payadv/document-identity";
import { notifySentBack } from "@/lib/payadv/email/notify";
import { absoluteLink } from "@/lib/payadv/server-links";
import { editLinkPath } from "@/lib/payadv/links";
import { sendBackSchema } from "@/lib/payadv/validation/finance-actions";
import { approveVendorRequestSchema, vendorReviewActionSchema } from "@/lib/payadv/validation/vendor-requests";
import { VENDOR_REQUEST_MESSAGES as M } from "./vendor-requests";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The signed-in person as the audit log and the e-mails name them (the original wrote the person's full name). */
export const actorOf = (ctx: PaContext): PaActor => ({ name: ctx.user.name, memberId: ctx.member.id, userId: ctx.user.id });

const firstIssue = (e: { issues: { message: string }[] }, fallback: string) => e.issues[0]?.message ?? fallback;

/** Approves a vendor request with what the approval form sent: { companyName, address, gstin? }. */
export async function approveVendorRequestForPerson(ctx: PaContext, requestId: string, body: unknown, ip: string | null): Promise<ApproveResult> {
  const parsed = approveVendorRequestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, error: firstIssue(parsed.error, "Invalid vendor details.") };
  if (!UUID_RE.test(requestId)) return { ok: false, status: 404, error: M.requestNotFound };
  return approveVendorRequest(db, {
    orgId: ctx.org.id,
    requestId,
    editedName: parsed.data.companyName,
    editedAddress: parsed.data.address,
    editedGstin: parsed.data.gstin,
    actor: actorOf(ctx),
    ip,
  });
}

export type SendBackVendorForPerson = Failure | { ok: true; editToken: string; editTokenExpiresAt: Date };

/**
 * Sends the vendor request's Payment Advice back to the submitter with Finance's remarks, then e-mails
 * the submitter (the sent-back e-mail with the one-time edit link). The e-mail is a notification, never
 * a gate: it never fails the step.
 */
export async function sendBackVendorRequestForPerson(ctx: PaContext, requestId: string, body: unknown, ip: string | null): Promise<SendBackVendorForPerson> {
  if (!UUID_RE.test(requestId)) return { ok: false, status: 404, error: M.requestNotFound };
  const parsedBody = sendBackSchema.safeParse(body);
  const remarks = parsedBody.success ? parsedBody.data.adminRemarks : "";
  const result = await sendBackVendorRequest(db, { orgId: ctx.org.id, requestId, remarks, actor: actorOf(ctx), settings: ctx.settings, ip });
  if (!result.ok) return result;

  const request = result.request;
  try {
    await notifySentBack(
      ctx.org,
      {
        displayNo: displayNoFor(request.paymentMode as PaymentMode, request.serialNo, request.cashVoucherNo),
        documentLabel: result.documentLabel,
        submittedByName: request.submittedByName,
        sentBackBy: ctx.user.name,
        remarks,
        payeeName: request.payeeName,
        amount: Number(request.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
        editLink: await absoluteLink(editLinkPath(result.editToken)),
      },
      request.submittedByEmail,
      { requestId: request.id },
    );
  } catch (error) {
    console.error("[Payment Desk] the vendor request send-back e-mail failed", error);
  }
  return { ok: true, editToken: result.editToken, editTokenExpiresAt: result.editTokenExpiresAt };
}

/** Resolves a Payment Advice without a vendor link: { action: "link", vendorId } or { action: "create", companyName, address? }. */
export async function reviewVendorForPerson(ctx: PaContext, adviceId: string, body: unknown, ip: string | null): Promise<ReviewResult> {
  const parsed = vendorReviewActionSchema.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, error: firstIssue(parsed.error, "Invalid vendor review action.") };
  if (!UUID_RE.test(adviceId)) return { ok: false, status: 404, error: M.submissionNotFound };
  return performVendorReviewAction(db, {
    orgId: ctx.org.id,
    adviceId,
    action: parsed.data,
    actor: actorOf(ctx),
    ip,
    // The queue is a list of requests, so it follows the same visibility as every other list of requests.
    canView: (row) => canViewRequestRow(ctx, row),
  });
}
