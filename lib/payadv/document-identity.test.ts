import { describe, expect, it } from "vitest";
import { displayNoFor, documentLabelFor, reimbursementModeLabel, requestHeadingFor, requestTypeLabelFor, submissionTypeLabelFor } from "./document-identity";

describe("submissionTypeLabelFor", () => {
  it("labels each queue submission type without requiring users to parse its prefix", () => {
    expect(submissionTypeLabelFor("NEFT")).toBe("Payment Advice");
    expect(submissionTypeLabelFor("CASH")).toBe("Cash Voucher");
  });

  it("uses the organisation's own names when it renamed the types", () => {
    const labels = { PAYMENT_ADVICE: "Vendor Payment", CASH_VOUCHER: "Petty Cash" };
    expect(submissionTypeLabelFor("NEFT", labels)).toBe("Vendor Payment");
    expect(submissionTypeLabelFor("CASH", labels)).toBe("Petty Cash");
    expect(requestTypeLabelFor("REFUND")).toBe("Third Party Refund");
  });
});

describe("documentLabelFor", () => {
  it("returns 'Payment Advice' for NEFT", () => {
    expect(documentLabelFor("NEFT")).toBe("Payment Advice");
  });

  it("returns 'Cash Payment Voucher' for CASH, also when the organisation kept the default type name", () => {
    expect(documentLabelFor("CASH")).toBe("Cash Payment Voucher");
    expect(documentLabelFor("CASH", { CASH_VOUCHER: "Cash Voucher" })).toBe("Cash Payment Voucher");
  });

  it("uses a renamed Cash type as is", () => {
    expect(documentLabelFor("CASH", { CASH_VOUCHER: "Petty Cash" })).toBe("Petty Cash");
  });
});

describe("displayNoFor", () => {
  it("returns serialNo for NEFT, ignoring cashVoucherNo entirely", () => {
    expect(displayNoFor("NEFT", "MCCIA/2026-27/0036", null)).toBe("MCCIA/2026-27/0036");
    expect(displayNoFor("NEFT", "MCCIA/2026-27/0036", "CASH/MCCIA/2026-27/0003")).toBe("MCCIA/2026-27/0036");
  });

  it("returns cashVoucherNo for CASH when set", () => {
    expect(displayNoFor("CASH", "MCCIA/2026-27/0036", "CASH/MCCIA/2026-27/0003")).toBe("CASH/MCCIA/2026-27/0003");
  });

  it("falls back to serialNo for CASH if cashVoucherNo is unexpectedly null", () => {
    expect(displayNoFor("CASH", "MCCIA/2026-27/0036", null)).toBe("MCCIA/2026-27/0036");
  });
});

describe("Reimbursement heading", () => {
  it("reads 'Staff Reimbursement (Cash)' / '(Online)'; other requests use their document name", () => {
    expect(reimbursementModeLabel("CASH")).toBe("Cash");
    expect(reimbursementModeLabel("NEFT")).toBe("Online");
    expect(requestHeadingFor({ requestType: "REIMBURSEMENT", paymentMode: "CASH" })).toBe("Staff Reimbursement (Cash)");
    expect(requestHeadingFor({ requestType: "REIMBURSEMENT", paymentMode: "NEFT" }, { REIMBURSEMENT: "Expense Claim" })).toBe("Expense Claim (Online)");
    expect(requestHeadingFor({ requestType: "CASH_VOUCHER", paymentMode: "CASH" })).toBe("Cash Payment Voucher");
    expect(requestHeadingFor({ requestType: "PAYMENT_ADVICE", paymentMode: "NEFT" })).toBe("Payment Advice");
  });
});
