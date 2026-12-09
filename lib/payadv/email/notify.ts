/**
 * Payment Desk emails: the functions every workflow step calls. Same names, same order of arguments as the
 * original Payment Advice app's `lib/email/notify.ts`, plus the organisation first (its name, address,
 * logo and "from" name brand the email) and an audit link that names the record a failed send belongs to.
 *
 * Rules (as in the original): an email is a notification, never a gate. These functions never throw for a
 * failed send (they log it and write an EMAIL_SEND_FAILED audit row when a link is given), and they never
 * fail the workflow step that called them. Without email credentials they only preview in the server log.
 *
 * THIS FILE IS A PLACEHOLDER written by the lead so every worker can call the final signatures now.
 * The notifications worker replaces the bodies (templates, transport, preview/live modes, per-organisation
 * branding) WITHOUT changing any exported name or signature.
 */
import type {
  AuthorityApprovalEmailData,
  EmailAttachment,
  PaEmailAuditLink,
  PaEmailOrg,
  PaymentDoneEmailData,
  PaymentEntryEmailData,
  RefundAuthorityEmailData,
  RefundRecommendedEmailData,
  RefundRejectedEmailData,
  RefundSentBackEmailData,
  RefundSubmittedEmailData,
  SendOutcome,
  SentBackEmailData,
  SubmissionConfirmationEmailData,
  SubmissionRecommendedEmailData,
  SubmissionRejectedEmailData,
  VendorMsmeRequestEmailData,
  VerifiedEmailData,
} from "./types";

export type { SendOutcome } from "./types";

async function placeholder(kind: string, org: PaEmailOrg, to: string | null, data: unknown): Promise<SendOutcome> {
  console.info(`[Payment Desk email preview: ${kind}] org=${org.name} to=${to ?? "(none)"}`, data);
  return "preview";
}

/** To the recommending authority: "please review and recommend" with the emailed link. `to` is null when the authority has no email on file. */
export const notifyAuthorityApproval = (org: PaEmailOrg, data: AuthorityApprovalEmailData, to: string | null, link?: PaEmailAuditLink) => placeholder("authority recommendation", org, to, data);
/** To the submitter: sent back with remarks and the link to correct and resubmit. */
export const notifySentBack = (org: PaEmailOrg, data: SentBackEmailData, to: string, link?: PaEmailAuditLink) => placeholder("sent back", org, to, data);
/** To the submitter: "submitted, routed to <authority>", with the PDF link for its kind. */
export const notifySubmissionConfirmation = (org: PaEmailOrg, data: SubmissionConfirmationEmailData, to: string, link?: PaEmailAuditLink) => placeholder("submission confirmation", org, to, data);
/** To the submitter: the authority recommended it. */
export const notifySubmissionRecommended = (org: PaEmailOrg, data: SubmissionRecommendedEmailData, to: string, link?: PaEmailAuditLink) => placeholder("submission recommended", org, to, data);
/** To the submitter: permanently rejected, with the reason. */
export const notifySubmissionRejected = (org: PaEmailOrg, data: SubmissionRejectedEmailData, to: string, link?: PaEmailAuditLink) => placeholder("submission rejected", org, to, data);
/** To the submitter: Finance verified it (Ready for Payment). */
export const notifyVerified = (org: PaEmailOrg, data: VerifiedEmailData, to: string, link?: PaEmailAuditLink) => placeholder("verified", org, to, data);
/** To the submitter: Cash payment done. */
export const notifyPaymentDone = (org: PaEmailOrg, data: PaymentDoneEmailData, to: string, link?: PaEmailAuditLink) => placeholder("payment done", org, to, data);
/** To the submitter: one NEFT payment entry recorded (partial or final). */
export const notifyPaymentEntry = (org: PaEmailOrg, data: PaymentEntryEmailData, to: string, link?: PaEmailAuditLink) => placeholder("payment entry", org, to, data);

export const notifyRefundAuthority = (org: PaEmailOrg, data: RefundAuthorityEmailData, to: string | null, refundId: string) => placeholder("refund authority", org, to, { data, refundId });
export const notifyRefundSubmitted = (org: PaEmailOrg, data: RefundSubmittedEmailData, to: string, refundId: string) => placeholder("refund submitted", org, to, { data, refundId });
export const notifyRefundRecommended = (org: PaEmailOrg, data: RefundRecommendedEmailData, to: string, refundId: string) => placeholder("refund recommended", org, to, { data, refundId });
export const notifyRefundSentBack = (org: PaEmailOrg, data: RefundSentBackEmailData, to: string, refundId: string) => placeholder("refund sent back", org, to, { data, refundId });
export const notifyRefundRejected = (org: PaEmailOrg, data: RefundRejectedEmailData, to: string, refundId: string) => placeholder("refund rejected", org, to, { data, refundId });

/**
 * The MSME statutory notice, sent straight to the vendor on the submitter's behalf. Unlike every notify
 * function above this IS the action the person pressed, so in live mode a provider failure is thrown
 * (the route shows an error); in preview mode it only logs and returns {}.
 */
export async function sendVendorMsmeRequestEmail(
  org: PaEmailOrg,
  data: VendorMsmeRequestEmailData,
  to: string,
  cc: string[],
  attachments: EmailAttachment[],
): Promise<{ messageId?: string }> {
  console.info(`[Payment Desk email preview: vendor MSME request] org=${org.name} to=${to} cc=${cc.join(",")} attachments=${attachments.length}`, data);
  return {};
}
