/**
 * Email contract of the Payment Desk (data each email needs). The shapes are the original Payment Advice
 * app's (`lib/email/templates.ts`), kept field for field, so every caller can be ported without reshaping.
 * Branding (organisation name, address, logo, "from" name) is NOT in these shapes: it comes from the
 * organisation row passed as the first argument of every notify function (see notify.ts).
 * Cash Receipt and Forwarding Memo emails are out of scope and are not here.
 */
import type { PaOrganization } from "@/db/schema-payadv";

/** The organisation row (or any object with these fields). Callers pass `ctx.org` as it is. */
export type PaEmailOrg = Pick<PaOrganization, "id" | "name" | "address" | "letterheadTitle" | "logoUrl" | "settings">;

/** Which record a failed send is written against in the audit log (pa_audit_log): exactly one. */
export type PaEmailAuditLink = { requestId: string } | { refundId: string } | { vendorRequestId: string };

export type SendOutcome = "sent" | "preview" | "failed";

/** A rendered email: what is sent (live) or recorded and logged (preview). */
export interface EmailMessage {
  subject: string;
  html: string;
}

export interface AuthorityApprovalEmailData {
  displayNo: string;
  /** "Payment Advice" for NEFT, "Cash Payment Voucher" for Cash (lib/payadv/document-identity.ts). */
  documentLabel: string;
  authorityName: string;
  submittedByName: string;
  payeeName: string;
  amount: string | number;
  natureOfExpenditure: string;
  billReference: string;
  paymentMode: string;
  formDate: string;
  approvalLink: string;
  revisionCount?: number;
  previousRemarks?: string | null;
}

export interface SentBackEmailData {
  displayNo: string;
  documentLabel: string;
  submittedByName: string;
  sentBackBy: string;
  remarks: string;
  payeeName: string;
  amount: string | number;
  editLink: string;
}

export interface SubmissionRecommendedEmailData {
  displayNo: string;
  documentLabel: string;
  submittedByName: string;
  recommendedBy: string;
  payeeName: string;
  amount: string | number;
  formDate: string;
}

export interface SubmissionRejectedEmailData {
  displayNo: string;
  documentLabel: string;
  submittedByName: string;
  rejectedBy: string;
  remarks: string;
  payeeName: string;
  amount: string | number;
}

export interface SubmissionConfirmationEmailData {
  displayNo: string;
  documentLabel: string;
  authorityName: string;
  submittedByName: string;
  payeeName: string;
  amount: string | number;
  paymentMode: string;
  formDate: string;
  /** Cash submissions get only the Cash Voucher link, NEFT only the Payment Advice link. */
  paymentAdvicePdfLink?: string;
  cashVoucherPdfLink?: string;
}

export interface VerifiedEmailData {
  displayNo: string;
  submittedByName: string;
  verifiedBy: string;
  documentLabel: string;
  payeeName: string;
  amount: string | number;
  formDate: string;
}

export interface PaymentDoneEmailData {
  displayNo: string;
  submittedByName: string;
  documentLabel: string;
  payeeName: string;
  amount: string | number;
  formDate: string;
}

export interface PaymentEntryEmailData {
  displayNo: string;
  submittedByName: string;
  documentLabel: string;
  payeeName: string;
  entryAmount: string | number;
  remarks: string;
  isFinal: boolean;
  totalPaid: string | number;
  payableAmount: string | number;
  remaining: string | number;
  formDate: string;
}

export interface VendorMsmeRequestEmailData {
  vendorName: string;
  submitterName: string;
  /** Already formatted DD/MM/YYYY (computeMsmeRequestDeadline in lib/payadv/validation/vendor-requests.ts). */
  deadline: string;
}

export interface RefundEmailBase {
  displayNo: string;
  submittedByName: string;
  payeeName: string;
  amount: string | number;
}
export interface RefundAuthorityEmailData extends RefundEmailBase {
  authorityName: string;
  natureOfExpenditure: string;
  requestDate: string;
  reviewLink: string;
}
export interface RefundSubmittedEmailData extends RefundEmailBase {
  authorityName: string;
  requestDate: string;
  myRefundsLink: string;
}
export interface RefundRecommendedEmailData extends RefundEmailBase {
  recommendedBy: string;
  requestDate: string;
}
export interface RefundSentBackEmailData extends RefundEmailBase {
  sentBackBy: string;
  remarks: string;
  /** The submitter's edit page for this same refund. */
  editLink: string;
}
export interface RefundRejectedEmailData extends RefundEmailBase {
  rejectedBy: string;
  remarks: string;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
}

/** Audit actions written by the email layer (pa_audit_log.action). */
export const EMAIL_PREVIEW_ACTION = "EMAIL_PREVIEW";
export const EMAIL_SEND_FAILED_ACTION = "EMAIL_SEND_FAILED";
