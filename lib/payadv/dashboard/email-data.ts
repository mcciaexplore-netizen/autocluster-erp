/**
 * The data each e-mail needs after an authority / approval-level action, built exactly as the original's
 * `performAuthorityApproval`, `performAuthorityRejection` and `performFinalReject` built it (lib/advice/
 * authority-actions.ts, lib/advice/reject.ts). Pure: callers pass the e-mail functions of
 * lib/payadv/email/notify.ts these objects AFTER the transaction has committed.
 */
import type { PaRequest } from "../../../db/schema-payadv";
import { displayNoFor, documentLabelFor, type PaymentMode, type RequestTypeLabels } from "../document-identity";
import type { SentBackEmailData, SubmissionRecommendedEmailData, SubmissionRejectedEmailData } from "../email/types";

export type EmailRequest = Pick<PaRequest, "serialNo" | "cashVoucherNo" | "paymentMode" | "submittedByName" | "payeeName" | "amount" | "formDate">;

/** "1,25,000.00": the amount as the original printed it in every e-mail. */
export const emailAmount = (amount: string) => Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 2 });

const identity = (r: EmailRequest, labels?: RequestTypeLabels) => ({
  displayNo: displayNoFor(r.paymentMode as PaymentMode, r.serialNo, r.cashVoucherNo),
  documentLabel: documentLabelFor(r.paymentMode as PaymentMode, labels),
});

export function recommendedEmailData(r: EmailRequest, recommendedBy: string, labels?: RequestTypeLabels): SubmissionRecommendedEmailData {
  return { ...identity(r, labels), submittedByName: r.submittedByName, recommendedBy, payeeName: r.payeeName, amount: emailAmount(r.amount), formDate: r.formDate };
}

export function sentBackEmailData(r: EmailRequest, sentBackBy: string, remarks: string, editLink: string, labels?: RequestTypeLabels): SentBackEmailData {
  return { ...identity(r, labels), submittedByName: r.submittedByName, sentBackBy, remarks, payeeName: r.payeeName, amount: emailAmount(r.amount), editLink };
}

export function rejectedEmailData(r: EmailRequest, rejectedBy: string, remarks: string, labels?: RequestTypeLabels): SubmissionRejectedEmailData {
  return { ...identity(r, labels), submittedByName: r.submittedByName, rejectedBy, remarks, payeeName: r.payeeName, amount: emailAmount(r.amount) };
}
