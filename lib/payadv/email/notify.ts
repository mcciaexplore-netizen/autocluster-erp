/**
 * Payment Desk emails: the functions every workflow step calls. Same names, same order of arguments as the
 * original Payment Advice app's `lib/email/notify.ts`, plus the organisation first (its name, address,
 * logo and "from" name brand the email) and an audit link that names the record a failed send belongs to.
 *
 * Rules (as in the original): an email is a notification, never a gate. These functions never throw for a
 * failed send (they log it and write an EMAIL_SEND_FAILED audit row when a link is given), and they never
 * fail the workflow step that called them. Without EMAIL_MODE=live they only preview: the email is logged
 * and recorded as an EMAIL_PREVIEW audit row (read it at /settings/payment-desk/emails), nothing is sent.
 *
 * Call them AFTER the transaction of the step has committed (the audit rows are written on their own
 * connection and refer to the record). Each answers "sent" | "preview" | "failed"; callers may ignore it.
 *
 * Templates: ./templates.ts. Mode, provider and credentials: ./transport.ts. Logo: ../logo.ts.
 * Out of scope here (as in the brief): Cash Receipt and Forwarding Memo emails.
 */
import { loadOrgLogo } from "../logo";
import { fitLogo, imageSize } from "./image-size";
import { sendEmail, sendMsmeEmail } from "./transport";
import {
  emailBrandFor,
  renderAuthorityApprovalEmail,
  renderPaymentDoneEmail,
  renderPaymentEntryEmail,
  renderRefundAuthorityEmail,
  renderRefundRecommendedEmail,
  renderRefundRejectedEmail,
  renderRefundSentBackEmail,
  renderRefundSubmittedEmail,
  renderSentBackEmail,
  renderSubmissionConfirmationEmail,
  renderSubmissionRecommendedEmail,
  renderSubmissionRejectedEmail,
  renderVendorMsmeRequestEmail,
  renderVerifiedEmail,
  type EmailBrand,
} from "./templates";
import type {
  AuthorityApprovalEmailData,
  EmailAttachment,
  EmailMessage,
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

/** The organisation's logo (if it has a usable one) and the brand the templates need: loaded once per email. */
async function brandAndLogo(org: PaEmailOrg) {
  const logo = await loadOrgLogo(org);
  const brand: EmailBrand = emailBrandFor(org, logo ? fitLogo(imageSize(logo.data, logo.format)) : null);
  return { logo, brand };
}

/** Renders and previews / sends one email. Never throws: anything unexpected is logged and answers "failed". */
async function deliver(kind: string, org: PaEmailOrg, to: string | null, render: (brand: EmailBrand) => EmailMessage, link?: PaEmailAuditLink): Promise<SendOutcome> {
  try {
    const { logo, brand } = await brandAndLogo(org);
    return await sendEmail({ org, kind, to, message: render(brand), logo, link });
  } catch (error) {
    console.error(`[Email] Could not prepare "${kind}":`, error instanceof Error ? error.message : error);
    return "failed";
  }
}

/** To the recommending authority: "please review and recommend" with the emailed link. `to` is null when the authority has no email on file. */
export async function notifyAuthorityApproval(org: PaEmailOrg, data: AuthorityApprovalEmailData, to: string | null, link?: PaEmailAuditLink): Promise<SendOutcome> {
  // No email on file is a benign, expected case (not a provider failure): it stays a plain warning + preview, never an EMAIL_SEND_FAILED row.
  if (!to) console.warn(`No email on file for authority ${data.authorityName}, falling back to preview.`);
  return deliver("authority recommendation", org, to, (brand) => renderAuthorityApprovalEmail(data, brand), link);
}

/** To the submitter: sent back with remarks and the link to correct and resubmit. */
export const notifySentBack = (org: PaEmailOrg, data: SentBackEmailData, to: string, link?: PaEmailAuditLink): Promise<SendOutcome> => deliver("sent back", org, to, (brand) => renderSentBackEmail(data, brand), link);

/** To the submitter: "submitted, routed to <authority>", with the PDF link for its kind. */
export const notifySubmissionConfirmation = (org: PaEmailOrg, data: SubmissionConfirmationEmailData, to: string, link?: PaEmailAuditLink): Promise<SendOutcome> =>
  deliver("submission confirmation", org, to, (brand) => renderSubmissionConfirmationEmail(data, brand), link);

/** To the submitter: the authority recommended it. */
export const notifySubmissionRecommended = (org: PaEmailOrg, data: SubmissionRecommendedEmailData, to: string, link?: PaEmailAuditLink): Promise<SendOutcome> =>
  deliver("submission recommended", org, to, (brand) => renderSubmissionRecommendedEmail(data, brand), link);

/** To the submitter: permanently rejected, with the reason. */
export const notifySubmissionRejected = (org: PaEmailOrg, data: SubmissionRejectedEmailData, to: string, link?: PaEmailAuditLink): Promise<SendOutcome> =>
  deliver("submission rejected", org, to, (brand) => renderSubmissionRejectedEmail(data, brand), link);

// No email is sent for "Received & In Process": not requested, dashboard-only. Payment Done is the only terminal notification.
/** To the submitter: Finance verified it (Ready for Payment). */
export const notifyVerified = (org: PaEmailOrg, data: VerifiedEmailData, to: string, link?: PaEmailAuditLink): Promise<SendOutcome> => deliver("verified", org, to, (brand) => renderVerifiedEmail(data, brand), link);

/** To the submitter: Cash payment done. */
export const notifyPaymentDone = (org: PaEmailOrg, data: PaymentDoneEmailData, to: string, link?: PaEmailAuditLink): Promise<SendOutcome> =>
  deliver("payment done", org, to, (brand) => renderPaymentDoneEmail(data, brand), link);

/**
 * To the submitter: one NEFT payment entry recorded (partial or final). One email per payment entry, not a
 * cumulative summary. (Cash's one-shot "Mark Payment Done" uses notifyPaymentDone.)
 */
export const notifyPaymentEntry = (org: PaEmailOrg, data: PaymentEntryEmailData, to: string, link?: PaEmailAuditLink): Promise<SendOutcome> =>
  deliver(data.isFinal ? "payment entry (final)" : "payment entry (partial)", org, to, (brand) => renderPaymentEntryEmail(data, brand), link);

/** Refund requests: the recommending authority is asked to review. `to` is null when the authority has no email on file. */
export async function notifyRefundAuthority(org: PaEmailOrg, data: RefundAuthorityEmailData, to: string | null, refundId: string): Promise<SendOutcome> {
  if (!to) console.warn(`[Email] No email on file for ${data.authorityName}; refund ${data.displayNo} authority email not sent.`);
  return deliver("refund authority", org, to, (brand) => renderRefundAuthorityEmail(data, brand), { refundId });
}

/** Refund requests: confirmation to the submitter. */
export const notifyRefundSubmitted = (org: PaEmailOrg, data: RefundSubmittedEmailData, to: string, refundId: string): Promise<SendOutcome> =>
  deliver("refund submitted", org, to, (brand) => renderRefundSubmittedEmail(data, brand), { refundId });

/** Refund requests: the authority recommended it. */
export const notifyRefundRecommended = (org: PaEmailOrg, data: RefundRecommendedEmailData, to: string, refundId: string): Promise<SendOutcome> =>
  deliver("refund recommended", org, to, (brand) => renderRefundRecommendedEmail(data, brand), { refundId });

/** Refund requests: the authority sent it back with remarks. */
export const notifyRefundSentBack = (org: PaEmailOrg, data: RefundSentBackEmailData, to: string, refundId: string): Promise<SendOutcome> =>
  deliver("refund sent back", org, to, (brand) => renderRefundSentBackEmail(data, brand), { refundId });

/** Refund requests: the authority rejected it (final), with the reason. */
export const notifyRefundRejected = (org: PaEmailOrg, data: RefundRejectedEmailData, to: string, refundId: string): Promise<SendOutcome> =>
  deliver("refund rejected", org, to, (brand) => renderRefundRejectedEmail(data, brand), { refundId });

/**
 * The MSME statutory notice, sent straight to the vendor on the submitter's behalf. Unlike every notify
 * function above this IS the action the person pressed, so in live mode a provider failure is thrown
 * (the route shows an error); in preview mode it only logs, records an EMAIL_PREVIEW row and returns {}.
 * `cc` is the caller's list (the submitter, and the organisation's own extra address from its settings):
 * nobody is hard-coded here. `link` (optional) names the vendor request the preview row is filed against.
 */
export async function sendVendorMsmeRequestEmail(
  org: PaEmailOrg,
  data: VendorMsmeRequestEmailData,
  to: string,
  cc: string[],
  attachments: EmailAttachment[],
  link?: PaEmailAuditLink,
): Promise<{ messageId?: string }> {
  const { logo, brand } = await brandAndLogo(org);
  return sendMsmeEmail({ org, to, cc, attachments, message: renderVendorMsmeRequestEmail(data, brand), logo, link });
}
