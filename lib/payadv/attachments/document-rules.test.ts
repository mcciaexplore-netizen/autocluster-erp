import { describe, expect, it } from "vitest";
import { DEFAULT_DOCUMENT_RULES } from "../defaults";
import { countByDocType, defaultRulesFor, maxCountFor, rulesForRequestType, validateAttachmentCounts, type DocumentRuleRow } from "./document-rules";

const check = (requestType: "PAYMENT_ADVICE" | "CASH_VOUCHER" | "REIMBURSEMENT" | "REFUND", counts: Record<string, number>, existingCounts?: Record<string, number>, rules: readonly DocumentRuleRow[] = defaultRulesFor(requestType)) =>
  validateAttachmentCounts({ rules, requestType, counts, existingCounts });

describe("the default rules reproduce the original's attachment rules", () => {
  it("requires exactly one Tax Invoice for a Payment Advice, and accepts a normal submission", () => {
    expect(check("PAYMENT_ADVICE", {})).toBe("Tax Invoice / Supplementary Document is a mandatory attachment (exactly one file).");
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1 })).toBeNull();
  });

  it("allows an edit to retain the existing mandatory attachment", () => {
    expect(check("PAYMENT_ADVICE", {}, { TAX_INVOICE: 1, APPROVAL_BUDGET: 1 })).toBeNull();
  });

  it("allows optional Other Documents for both Payment Advice and Cash Voucher", () => {
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, OTHER: 1 })).toBeNull();
    expect(check("CASH_VOUCHER", { TAX_INVOICE: 1, OTHER: 1 })).toBeNull();
  });

  it("allows Purchase Order and Delivery Challan on a Payment Advice", () => {
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, PURCHASE_ORDER: 1, DELIVERY_CHALLAN: 1 })).toBeNull();
  });

  it("blocks Purchase Order / Delivery Challan for a Cash Voucher, which has no Bill & Reference section", () => {
    expect(check("CASH_VOUCHER", { TAX_INVOICE: 1, PURCHASE_ORDER: 1 })).toBe("Only Tax Invoice / Supplementary Document and Approval / Budget Letter attachments are allowed.");
    expect(check("CASH_VOUCHER", { DELIVERY_CHALLAN: 1 })).toContain("Only Tax Invoice");
  });

  it("blocks per-expense Cash Voucher bills on a Payment Advice", () => {
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, CASH_VOUCHER_BILL: 1 })).toBe("Cash Voucher bill attachments are available only for Cash Voucher expenses.");
  });

  it("allows one bill per expense row up to the cap: 10 for a Cash Voucher, 20 for a Reimbursement", () => {
    expect(check("CASH_VOUCHER", { CASH_VOUCHER_BILL: 10 })).toBeNull();
    expect(check("CASH_VOUCHER", { CASH_VOUCHER_BILL: 11 })).toBe("At most 10 Cash Voucher bill files are allowed.");
    expect(check("REIMBURSEMENT", { CASH_VOUCHER_BILL: 20 })).toBeNull();
    expect(check("REIMBURSEMENT", { CASH_VOUCHER_BILL: 21 })).toBe("At most 20 Cash Voucher bill files are allowed.");
  });

  it("limits the single-file types and the Other files: 3 everywhere, 5 for a Reimbursement", () => {
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 2 })).toBe("Only one Tax Invoice file is allowed.");
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, APPROVAL_BUDGET: 2 })).toBe("Only one Approval / Budget Letter file is allowed.");
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, PURCHASE_ORDER: 2 })).toBe("Only one Purchase Order file is allowed.");
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, DELIVERY_CHALLAN: 2 })).toBe("Only one Delivery Challan file is allowed.");
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, OTHER: 4 })).toBe('At most 3 "Other" files are allowed.');
    expect(check("REIMBURSEMENT", { OTHER: 5 })).toBeNull();
    expect(check("REIMBURSEMENT", { OTHER: 6 })).toBe('At most 5 "Other" files are allowed.');
  });

  it("counts the files kept from an earlier submission towards the maximum", () => {
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1 }, { TAX_INVOICE: 1 })).toBe("Only one Tax Invoice file is allowed.");
  });

  it("needs no Tax Invoice for a Reimbursement", () => {
    expect(check("REIMBURSEMENT", {})).toBeNull();
  });
});

describe("rules are the organisation's rows", () => {
  const rules: DocumentRuleRow[] = [
    { docType: "TAX_INVOICE", label: "Invoice copy", minCount: 2, maxCount: 4 },
    { docType: "PURCHASE_ORDER", label: "Purchase Order", minCount: 1, maxCount: 1 },
    { docType: "OTHER", label: "Other documents", minCount: 0, maxCount: 0 },
  ];

  it("uses the organisation's minimum and maximum and its own labels", () => {
    expect(check("PAYMENT_ADVICE", { PURCHASE_ORDER: 1, TAX_INVOICE: 1 }, undefined, rules)).toBe("Invoice copy is a mandatory attachment (at least 2 files).");
    expect(check("PAYMENT_ADVICE", { PURCHASE_ORDER: 1, TAX_INVOICE: 2 }, undefined, rules)).toBeNull();
    expect(check("PAYMENT_ADVICE", { PURCHASE_ORDER: 1, TAX_INVOICE: 5 }, undefined, rules)).toBe("At most 4 Tax Invoice files are allowed.");
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 2 }, undefined, rules)).toBe("Purchase Order is a mandatory attachment (exactly one file).");
  });

  it("refuses a type the organisation switched off (maximum 0) and names what is allowed", () => {
    expect(check("PAYMENT_ADVICE", { PURCHASE_ORDER: 1, TAX_INVOICE: 2, OTHER: 1 }, undefined, rules)).toBe("Only Invoice copy and Purchase Order attachments are allowed.");
  });

  it("refuses a document type with no rule row at all", () => {
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 1, PURCHASE_ORDER: 1, DELIVERY_CHALLAN: 1 }, undefined, [rules[1], { docType: "TAX_INVOICE", minCount: 0, maxCount: 1 }])).toContain("attachments are allowed");
  });

  it("takes the whole table and picks the rows of the request type", () => {
    const table: DocumentRuleRow[] = [
      { requestType: "PAYMENT_ADVICE", docType: "TAX_INVOICE", minCount: 1, maxCount: 1 },
      { requestType: "CASH_VOUCHER", docType: "TAX_INVOICE", minCount: 0, maxCount: 1 },
    ];
    expect(rulesForRequestType(table, "CASH_VOUCHER")).toHaveLength(1);
    expect(validateAttachmentCounts({ rules: table, requestType: "PAYMENT_ADVICE", counts: {} })).toContain("mandatory");
    expect(validateAttachmentCounts({ rules: table, requestType: "CASH_VOUCHER", counts: {} })).toBeNull();
  });

  it("another organisation with different rows gets different answers for the same files", () => {
    const strict: DocumentRuleRow[] = [{ docType: "TAX_INVOICE", minCount: 1, maxCount: 1 }];
    const loose: DocumentRuleRow[] = [{ docType: "TAX_INVOICE", minCount: 0, maxCount: 3 }];
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 2 }, undefined, strict)).toBe("Only one Tax Invoice file is allowed.");
    expect(check("PAYMENT_ADVICE", { TAX_INVOICE: 2 }, undefined, loose)).toBeNull();
  });
});

describe("helpers", () => {
  it("counts files per document type and reads a maximum from the rows", () => {
    expect(countByDocType([{ docType: "A" }, { docType: "B" }, { docType: "A" }])).toEqual({ A: 2, B: 1 });
    expect(maxCountFor(defaultRulesFor("REIMBURSEMENT"), "OTHER")).toBe(5);
    expect(maxCountFor(defaultRulesFor("REIMBURSEMENT"), "PURCHASE_ORDER")).toBe(0);
  });

  it("the default rows are exactly the foundation's DEFAULT_DOCUMENT_RULES", () => {
    const all = (["PAYMENT_ADVICE", "CASH_VOUCHER", "REIMBURSEMENT", "REFUND"] as const).flatMap((t) => defaultRulesFor(t));
    expect(all).toHaveLength(DEFAULT_DOCUMENT_RULES.length);
  });
});
