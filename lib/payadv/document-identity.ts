/**
 * Single source of truth for "what do we call this request, and which number do we show as its
 * primary one". Every surface (emails, the confirmation and authority pages, the Finance queue,
 * the PDFs) derives it here, instead of each hard-coding "Payment Advice" / serial_no.
 *
 * Rule (as in the original): NEFT stays "Payment Advice" with serial_no everywhere; CASH becomes
 * "Cash Payment Voucher" with cash_voucher_no everywhere. A Reimbursement is worked on exactly like
 * the NEFT / Cash request of its payment mode, so these helpers key on the payment mode.
 *
 * The names people see can be renamed by the organisation (pa_request_types.label): pass the
 * organisation's labels to get its wording; without them the original wording is used.
 */
import { DEFAULT_REQUEST_TYPE_LABELS, type PaRequestType } from "./permissions";

export type PaymentMode = "NEFT" | "CASH";
export type RequestTypeLabels = Partial<Record<PaRequestType, string>>;

/** The label of a request type: the organisation's, else the default wording. */
export function requestTypeLabelFor(requestType: PaRequestType, labels?: RequestTypeLabels): string {
  return labels?.[requestType]?.trim() || DEFAULT_REQUEST_TYPE_LABELS[requestType];
}

/** The full document name used in emails and page headings. */
export function documentLabelFor(paymentMode: PaymentMode, labels?: RequestTypeLabels): string {
  if (paymentMode === "CASH") {
    const own = labels?.CASH_VOUCHER?.trim();
    // The original headline is the formal "Cash Payment Voucher"; an organisation that renamed the type gets its own name.
    return own && own !== DEFAULT_REQUEST_TYPE_LABELS.CASH_VOUCHER ? own : "Cash Payment Voucher";
  }
  return requestTypeLabelFor("PAYMENT_ADVICE", labels);
}

/** Short, unambiguous queue badge. */
export function submissionTypeLabelFor(paymentMode: PaymentMode, labels?: RequestTypeLabels): string {
  return paymentMode === "CASH" ? requestTypeLabelFor("CASH_VOUCHER", labels) : requestTypeLabelFor("PAYMENT_ADVICE", labels);
}

/**
 * The number shown as primary. Falls back to serialNo if cashVoucherNo is unexpectedly null for a
 * Cash row, rather than ever rendering "undefined" or blank.
 */
export function displayNoFor(paymentMode: PaymentMode, serialNo: string, cashVoucherNo: string | null): string {
  return paymentMode === "CASH" ? (cashVoucherNo ?? serialNo) : serialNo;
}

/** "Cash" / "Online": how a Reimbursement is paid, as shown next to its name (e.g. "Staff Reimbursement (Online)"). */
export function reimbursementModeLabel(paymentMode: PaymentMode): string {
  return paymentMode === "CASH" ? "Cash" : "Online";
}

/** The heading of a request's page: a Reimbursement reads "Staff Reimbursement (Cash)", others use their document name. */
export function requestHeadingFor(
  request: { requestType: PaRequestType; paymentMode: PaymentMode },
  labels?: RequestTypeLabels,
): string {
  if (request.requestType === "REIMBURSEMENT") {
    return `${requestTypeLabelFor("REIMBURSEMENT", labels)} (${reimbursementModeLabel(request.paymentMode)})`;
  }
  return documentLabelFor(request.paymentMode, labels);
}

/** The label next to the "Bill passed for Rs." field. */
export const BILL_PASSED_FOR_LABEL = "Bill passed for Rs.";
