import { describe, expect, it } from "vitest";
import type { paCashVoucherItems, PaRefundRequest, PaRequest } from "@/db/schema-payadv";
import { formatAmount, formatDateOnly, formatIstDate, rupees, sumAmounts, toIso } from "./format";
import { displayNoFor, documentLabelFor, pdfFileName, pdfKindFor, submissionPdfLabel } from "./identity";
import { autoFontSize } from "./PaymentAdviceDocument";
import type { PdfCashVoucherItem, PdfRefundRow, PdfRequestRow } from "./render";

// Compile-time checks: a database row is accepted as it is (type-only imports, so no database is loaded).
// These are verified by `npm run typecheck`.
type CashVoucherItemRow = typeof paCashVoucherItems.$inferSelect;
export const _requestRowFits = (row: PaRequest): PdfRequestRow => row;
export const _refundRowFits = (row: PaRefundRequest): PdfRefundRow => row;
export const _itemRowFits = (row: CashVoucherItemRow): PdfCashVoucherItem => row;

describe("pdfFileName", () => {
  it("turns slashes into hyphens, like the original", () => {
    expect(pdfFileName("MCCIA/2026-27/0001")).toBe("MCCIA-2026-27-0001.pdf");
    expect(pdfFileName("REF/ATA/2026-27/0007", "refund")).toBe("REF-ATA-2026-27-0007.pdf");
  });

  it("gives a Cash Voucher the Cash-Voucher- prefix", () => {
    expect(pdfFileName("CASH/ATA/2026-27/0106", "cash-voucher")).toBe("Cash-Voucher-CASH-ATA-2026-27-0106.pdf");
  });

  it("never lets a quote, backslash, line break or non-ASCII character into a Content-Disposition header", () => {
    const backslash = String.fromCharCode(92);
    expect(pdfFileName(`A"B${backslash}C\r\nD/é.pdf`)).toBe("A-B-C--D--.pdf.pdf");
    expect(pdfFileName("a b/1")).toBe("a b-1.pdf");
  });
});

describe("document identity", () => {
  it("NEFT is a Payment Advice with the serial number; CASH is a Cash Payment Voucher with its voucher number", () => {
    expect(documentLabelFor("NEFT")).toBe("Payment Advice");
    expect(documentLabelFor("CASH")).toBe("Cash Payment Voucher");
    expect(displayNoFor("NEFT", "A/1", "CASH/A/1")).toBe("A/1");
    expect(displayNoFor("CASH", "A/1", "CASH/A/1")).toBe("CASH/A/1");
    expect(displayNoFor("CASH", "A/1", null)).toBe("A/1");
    expect(displayNoFor("CASH", "A/1", undefined)).toBe("A/1");
  });

  it("prints by payment mode, so a Reimbursement follows its mode", () => {
    expect(pdfKindFor("NEFT")).toBe("payment-advice");
    expect(pdfKindFor("CASH")).toBe("cash-voucher");
    expect(submissionPdfLabel("NEFT")).toBe("Download Payment Advice");
    expect(submissionPdfLabel("CASH")).toBe("Download Cash Voucher");
  });
});

describe("format helpers", () => {
  it("formats dates as DD/MM/YYYY (date-only values are never shifted by a timezone)", () => {
    expect(formatDateOnly("2026-07-28")).toBe("28/07/2026");
    expect(formatDateOnly("2026-07-28T23:59:00Z")).toBe("28/07/2026");
    expect(formatDateOnly(null)).toBe("-");
    expect(formatDateOnly("")).toBe("-");
    expect(formatIstDate("2026-07-28T10:15:00.000Z")).toBe("28/07/2026");
    expect(formatIstDate("2026-07-28T19:00:00.000Z")).toBe("29/07/2026");
    expect(formatIstDate(null)).toBe("-");
  });

  it("formats amounts with Indian grouping and two decimals", () => {
    expect(formatAmount("125000")).toBe("1,25,000.00");
    expect(formatAmount("150.5")).toBe("150.50");
    expect(formatAmount(null)).toBe("");
    expect(rupees("1180.3")).toBe("Rs. 1,180.30");
    expect(rupees("12345678.9")).toBe("Rs. 1,23,45,678.90");
  });

  it("sums money exactly", () => {
    expect(sumAmounts(["0.10", "0.20"])).toBe("0.30");
    expect(sumAmounts([])).toBe("0.00");
    expect(sumAmounts(["10", "x"])).toBe("10.00");
  });

  it("converts timestamps to ISO strings", () => {
    expect(toIso(new Date("2026-07-28T10:15:00Z"))).toBe("2026-07-28T10:15:00.000Z");
    expect(toIso("2026-07-28T10:15:00Z")).toBe("2026-07-28T10:15:00Z");
    expect(toIso(null)).toBeNull();
  });

  it("shrinks long free text from 9pt down to a 6pt floor, and leaves short text alone", () => {
    expect(autoFontSize("short")).toBe(9);
    expect(autoFontSize("x".repeat(180))).toBe(9);
    expect(autoFontSize("x".repeat(600))).toBe(6);
    expect(autoFontSize("x".repeat(240))).toBeGreaterThan(6);
    expect(autoFontSize("x".repeat(240))).toBeLessThan(9);
  });
});
