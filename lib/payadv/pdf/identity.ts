/**
 * What a submission is called, and which number is its primary one, for the printable documents.
 * Ported from the original's lib/advice/document-identity.ts and lib/advice/submission-pdf.ts, without the
 * Advance branches.
 *
 * Rule: NEFT is a "Payment Advice" with its serial number. CASH is a "Cash Payment Voucher" with its voucher
 * number (falling back to the serial number if the voucher number is missing). A Reimbursement is printed as
 * one or the other, by its payment mode (online = NEFT = Payment Advice, cash = Cash Payment Voucher).
 */
export type PdfPaymentMode = "NEFT" | "CASH";

export function documentLabelFor(paymentMode: string): string {
  return paymentMode === "CASH" ? "Cash Payment Voucher" : "Payment Advice";
}

/** The number printed as the document's primary number. */
export function displayNoFor(paymentMode: string, serialNo: string, cashVoucherNo: string | null | undefined): string {
  return paymentMode === "CASH" ? (cashVoucherNo ?? serialNo) : serialNo;
}

/** Which printable document a request prints as (by payment mode, never by request type). */
export function pdfKindFor(paymentMode: string): "payment-advice" | "cash-voucher" {
  return paymentMode === "CASH" ? "cash-voucher" : "payment-advice";
}

/** Label for a dashboard's PDF button: "Download Cash Voucher" / "Download Payment Advice". */
export function submissionPdfLabel(paymentMode: string): string {
  return paymentMode === "CASH" ? "Download Cash Voucher" : "Download Payment Advice";
}

export type PdfFileKind = "payment-advice" | "cash-voucher" | "refund";

/**
 * Download file name: slashes become hyphens ("MCCIA/2026-27/0001" -> "MCCIA-2026-27-0001.pdf"), a Cash Voucher
 * gets a "Cash-Voucher-" prefix. Anything else that is unsafe in a Content-Disposition header (quotes,
 * backslashes, control characters, non-ASCII) also becomes a hyphen; a normal serial number is unchanged by that.
 */
export function pdfFileName(serialNo: string, kind: PdfFileKind = "payment-advice"): string {
  const safe = serialNo.replace(/\//g, "-").replace(/[^A-Za-z0-9._ -]/g, "-");
  return kind === "cash-voucher" ? `Cash-Voucher-${safe}.pdf` : `${safe}.pdf`;
}
