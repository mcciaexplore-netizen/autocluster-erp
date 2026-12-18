/**
 * Renders the Payment Desk's printable documents to PDF bytes.
 *
 * Pure rendering from plain data: no database, no Next.js, no network, no disk. The caller (a route handler)
 * loads the request row, its items and the organisation, fetches the logo bytes, checks who may download,
 * writes the audit entry and sets the response headers (see `pdfFileName`).
 *
 *   - renderPaymentAdvicePdf  Payment Advice (NEFT), also an online Reimbursement.
 *   - renderCashVoucherPdf    Cash Payment Voucher, also a Reimbursement paid in cash.
 *   - renderRefundRequestPdf  Third Party Refund request.
 *
 * Every input carries `org: PdfOrg` (name, letterhead title, address, form number, logo bytes). A `PaRequest`,
 * `PaRefundRequest` or `PaCashVoucherItem` row from db/schema-payadv.ts can be passed as it is; timestamps may be
 * `Date` or ISO strings. The recommending authority's name is resolved by the caller (it is a join, not a column).
 * A logo that cannot be drawn never stops a document: it is printed without the logo, like the original does when
 * its logo file is missing.
 */
import { createElement, type ReactElement } from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { CashVoucherDocument, type CashVoucherPdfData } from "./CashVoucherDocument";
import { PaymentAdviceDocument, type PaymentAdvicePdfData } from "./PaymentAdviceDocument";
import { RefundRequestDocument, type RefundRequestPdfData } from "./RefundRequestDocument";
import { toIso } from "./format";
import { displayNoFor } from "./identity";
import { resolveLogo } from "./logo";
import type { PdfOrg } from "./types";

export { pdfFileName, displayNoFor, documentLabelFor, pdfKindFor, submissionPdfLabel } from "./identity";
export type { PdfFileKind } from "./identity";
export type { PdfOrg, PdfLogo } from "./types";

type Timestamp = Date | string;

/** The fields of a `pa_requests` row the Payment Advice and Cash Voucher print (a `PaRequest` fits as is). */
export type PdfRequestRow = {
  serialNo: string;
  /** Used as the Cash Voucher's number when present; falls back to `serialNo`. */
  cashVoucherNo: string | null;
  /** "NEFT" prints the bank block; anything else prints "Cash". */
  paymentMode: string;
  formDate: string; // YYYY-MM-DD
  branch: string | null;
  payeeName: string;
  payeeAddress: string;
  payeeEmail: string | null;
  payeeContactPerson: string | null;
  payeeContactPhone: string | null;
  poNumber: string | null;
  poDate: string | null;
  deliveryChallanNo: string | null;
  deliveryChallanDate: string | null;
  billNo: string;
  billDate: string;
  amount: string;
  basicAmount: string | null;
  gstAmount: string | null;
  billPassedFor: string | null;
  natureOfExpenditure: string;
  enclosures: string | null;
  specialRemarks: string | null;
  bankAccountNo: string | null;
  bankIfsc: string | null;
  beneficiaryName: string | null;
  bankName: string | null;
  submittedByName: string;
  submittedAt: Timestamp;
  /** Drives the RECOMMENDED stamp; null = the box stays blank. */
  authorityApprovedAt: Timestamp | null;
  /** Finance verification: the VERIFIED stamp appears only when both are set. */
  verifiedAt: Timestamp | null;
  verifiedBy: string | null;
  approvedAt: Timestamp | null;
  approvedByName: string | null;
  /** Printed in the Sanctioned by box when given (that box is never stamped). Not a `pa_requests` column. */
  sanctionedBy?: string | null;
};

/** One itemised row of a Cash Voucher / Reimbursement (a `pa_cash_voucher_items` row fits as is). */
export type PdfCashVoucherItem = {
  description: string;
  amount: string;
  billNo?: string | null;
  billDate?: string | null;
  /** When every item has one, rows are printed in this order; otherwise in the order given. */
  sortOrder?: number | null;
};

/** The fields of a `pa_refund_requests` row the refund request prints (a `PaRefundRequest` fits as is). */
export type PdfRefundRow = Omit<RefundRequestPdfData, "recommendedBy" | "recommendedAt">;

export type PaymentAdvicePdfInput = {
  org: PdfOrg;
  request: PdfRequestRow;
  recommendingAuthorityName: string;
};

export type CashVoucherPdfInput = {
  org: PdfOrg;
  request: PdfRequestRow;
  items: PdfCashVoucherItem[];
  recommendingAuthorityName: string;
};

export type RefundRequestPdfInput = {
  org: PdfOrg;
  refund: PdfRefundRow;
  /** Set once the authority has recommended the refund: stamps the Recommended by box (name and date). */
  recommendedBy?: string | null;
  recommendedAt?: Timestamp | null;
};

export function paymentAdvicePdfData(request: PdfRequestRow, recommendingAuthorityName: string): PaymentAdvicePdfData {
  return {
    displayNo: displayNoFor(request.paymentMode, request.serialNo, request.cashVoucherNo),
    formDate: request.formDate,
    branch: request.branch,
    payeeName: request.payeeName,
    payeeAddress: request.payeeAddress,
    payeeEmail: request.payeeEmail,
    payeeContactPerson: request.payeeContactPerson,
    payeeContactPhone: request.payeeContactPhone,
    poNumber: request.poNumber,
    poDate: request.poDate,
    deliveryChallanNo: request.deliveryChallanNo,
    deliveryChallanDate: request.deliveryChallanDate,
    billNo: request.billNo,
    billDate: request.billDate,
    amount: request.amount,
    basicAmount: request.basicAmount,
    gstAmount: request.gstAmount,
    billPassedFor: request.billPassedFor,
    natureOfExpenditure: request.natureOfExpenditure,
    enclosures: request.enclosures,
    specialRemarks: request.specialRemarks,
    paymentMode: request.paymentMode === "NEFT" ? "NEFT" : "CASH",
    bankAccountNo: request.bankAccountNo,
    bankIfsc: request.bankIfsc,
    beneficiaryName: request.beneficiaryName,
    bankName: request.bankName,
    submittedByName: request.submittedByName,
    recommendingAuthorityName,
    verifiedBy: request.verifiedBy,
    verifiedAt: toIso(request.verifiedAt),
    sanctionedBy: request.sanctionedBy ?? null,
    submittedAt: toIso(request.submittedAt) ?? "",
    authorityApprovedAt: toIso(request.authorityApprovedAt),
    approvedAt: toIso(request.approvedAt),
    approvedByName: request.approvedByName,
  };
}

export function cashVoucherPdfData(
  request: PdfRequestRow,
  items: PdfCashVoucherItem[],
  recommendingAuthorityName: string,
): CashVoucherPdfData {
  const ordered = items.every((item) => typeof item.sortOrder === "number")
    ? [...items].sort((a, b) => (a.sortOrder as number) - (b.sortOrder as number))
    : items;
  return {
    displayNo: displayNoFor(request.paymentMode, request.serialNo, request.cashVoucherNo),
    formDate: request.formDate,
    branch: request.branch,
    payeeName: request.payeeName,
    items: ordered.map((item) => ({
      billDate: item.billDate,
      billNo: item.billNo,
      description: item.description,
      amount: item.amount,
    })),
    submittedByName: request.submittedByName,
    submittedAt: toIso(request.submittedAt) ?? "",
    recommendingAuthorityName,
    authorityApprovedAt: toIso(request.authorityApprovedAt),
    sanctionedBy: request.sanctionedBy ?? null,
  };
}

export function refundRequestPdfData(input: RefundRequestPdfInput): RefundRequestPdfData {
  const { refund } = input;
  return {
    serialNo: refund.serialNo,
    requestDate: refund.requestDate,
    submittedByName: refund.submittedByName,
    submittedByEmail: refund.submittedByEmail,
    submittedByDepartment: refund.submittedByDepartment,
    branch: refund.branch,
    recommendingAuthority: refund.recommendingAuthority,
    payeeName: refund.payeeName,
    payeeAddress: refund.payeeAddress,
    payeeContactPerson: refund.payeeContactPerson,
    payeeContactPhone: refund.payeeContactPhone,
    payeeEmail: refund.payeeEmail,
    payeeGstin: refund.payeeGstin,
    payeeUdyamNumber: refund.payeeUdyamNumber,
    basicAmount: refund.basicAmount,
    gstAmount: refund.gstAmount,
    totalAmount: refund.totalAmount,
    natureOfExpenditure: refund.natureOfExpenditure,
    fromDate: refund.fromDate,
    bankName: refund.bankName,
    beneficiaryName: refund.beneficiaryName,
    bankAccountNo: refund.bankAccountNo,
    bankIfsc: refund.bankIfsc,
    enclosures: refund.enclosures,
    specialRemarks: refund.specialRemarks,
    // Only the type and file name are printed (never the storage path or URL).
    documents: refund.documents.map(({ type, fileName }) => ({ type, fileName })),
    recommendedBy: input.recommendedBy ?? null,
    recommendedAt: input.recommendedAt ?? null,
  };
}

/** Renders with the logo; if the renderer cannot draw it (damaged file), renders again without it. */
async function renderWithLogoFallback(build: (org: PdfOrg) => ReactElement<DocumentProps>, org: PdfOrg): Promise<Buffer> {
  try {
    return await renderToBuffer(build(org));
  } catch (error) {
    if (!resolveLogo(org.logo)) throw error;
    console.warn("Payment Desk PDF: the logo could not be drawn, printing without it.", error);
    return renderToBuffer(build({ ...org, logo: null }));
  }
}

const asDocument = (element: ReactElement): ReactElement<DocumentProps> => element as unknown as ReactElement<DocumentProps>;

/** Payment Advice (NEFT), also an online Reimbursement. */
export async function renderPaymentAdvicePdf(input: PaymentAdvicePdfInput): Promise<Buffer> {
  const data = paymentAdvicePdfData(input.request, input.recommendingAuthorityName);
  return renderWithLogoFallback((org) => asDocument(createElement(PaymentAdviceDocument, { data, org })), input.org);
}

/** Cash Payment Voucher, also a Reimbursement paid in cash. */
export async function renderCashVoucherPdf(input: CashVoucherPdfInput): Promise<Buffer> {
  const data = cashVoucherPdfData(input.request, input.items, input.recommendingAuthorityName);
  return renderWithLogoFallback((org) => asDocument(createElement(CashVoucherDocument, { data, org })), input.org);
}

/** Third Party Refund request, from a saved row. */
export async function renderRefundRequestPdf(input: RefundRequestPdfInput): Promise<Buffer> {
  const data = refundRequestPdfData(input);
  return renderWithLogoFallback((org) => asDocument(createElement(RefundRequestDocument, { data, org })), input.org);
}
