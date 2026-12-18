/** Ported from the original app's lib/invoice-autofill.test.ts (the test that read the form's source text is left out). */
import { describe, expect, it } from "vitest";
import {
  bankDetailsMismatch,
  createRateLimiter,
  findConfidentInvoiceVendor,
  INVOICE_AUTOFILL_PRIVACY_NOTE,
  invoiceBeneficiaryName,
  invoiceExtractionSchema,
  isOrgTaxInvoicePath,
} from "./invoice-autofill";

const vendor = (id: string, companyName: string) => ({ id, companyName, contactPerson: null, contactPhone: null, address: null, email: null, gstin: null, udyamNumber: null });

describe("findConfidentInvoiceVendor", () => {
  it("selects an exact canonical vendor despite punctuation and legal suffixes", () => {
    expect(findConfidentInvoiceVendor("Acme Services Pvt. Ltd.", [vendor("1", "ACME SERVICES PRIVATE LIMITED")])?.id).toBe("1");
  });

  it("does not select a merely similar vendor", () => {
    expect(findConfidentInvoiceVendor("Acme Trading", [vendor("1", "Acme Traders")])).toBeNull();
  });

  it("does not choose between close competing vendors", () => {
    expect(findConfidentInvoiceVendor("Apex Services", [vendor("1", "Apex Services Pvt Ltd"), vendor("2", "APEX SERVICES LIMITED")])).toBeNull();
  });

  it("ignores an organisation's internal ledger tags (-CR/-NEW/-JW by default) when matching a real invoice name", () => {
    // Real case from the original: "BUSINARY CONSULTANCY SERVICES LLP-CR" vs. the invoice's own printed name, which never includes the tag.
    expect(findConfidentInvoiceVendor("Businary Consultancy Services LLP", [vendor("1", "BUSINARY CONSULTANCY SERVICES LLP-CR")])?.id).toBe("1");
  });

  it("handles chained internal tags (-CR-NEW, -CR-JW)", () => {
    expect(findConfidentInvoiceVendor("Chitale Bandhu Mithaiwale", [vendor("1", "CHITALE BANDHU  MITHAIWALE -CR-NEW")])?.id).toBe("1");
    expect(findConfidentInvoiceVendor("Ventive Hospitality Private Limited", [vendor("1", "VENTIVE HOSPITALITY PRIVATE LIMITED-CR-JW")])?.id).toBe("1");
  });

  it("an organisation can pass its own tags, or none", () => {
    expect(findConfidentInvoiceVendor("Acme Foods", [vendor("1", "ACME FOODS-XYZ")], ["xyz"])?.id).toBe("1");
    expect(findConfidentInvoiceVendor("Acme Foods", [vendor("1", "ACME FOODS-CR")], [])).toBeNull();
  });

  it("still declines when stripping tags makes two real vendor rows collide (e.g. a duplicated ledger entry)", () => {
    expect(findConfidentInvoiceVendor("Sahyadri Motors Private Limited", [vendor("1", "SAHYADRI MOTORS PRIVATE LIMITED"), vendor("2", "SAHYADRI MOTORS PRIVATE LIMITED-CR")])).toBeNull();
  });

  it("never matches without a name, or a name too short to mean anything", () => {
    expect(findConfidentInvoiceVendor(null, [vendor("1", "Acme")])).toBeNull();
    expect(findConfidentInvoiceVendor("Ab", [vendor("1", "Ab")])).toBeNull();
    expect(findConfidentInvoiceVendor("Acme Services", [])).toBeNull();
  });
});

describe("invoiceExtractionSchema", () => {
  const base = { billNo: "INV-1", billDate: "2026-09-16", basicAmount: 10000, gstAmount: 1800, payeeName: "Some Vendor" };

  it("accepts the invoice issuer's own bank details as nullable strings", () => {
    expect(invoiceExtractionSchema.safeParse({ ...base, bankAccountNo: "0248274720", bankIfsc: "KKBK0001808", bankName: "Kotak Mahindra Bank" }).success).toBe(true);
  });

  it("accepts null bank fields when the invoice has no bank details section", () => {
    expect(invoiceExtractionSchema.safeParse({ ...base, bankAccountNo: null, bankIfsc: null, bankName: null }).success).toBe(true);
  });

  it("refuses values outside the limits", () => {
    const nulls = { bankAccountNo: null, bankIfsc: null, bankName: null };
    expect(invoiceExtractionSchema.safeParse({ ...base, ...nulls, billDate: "16/09/2026" }).success).toBe(false);
    expect(invoiceExtractionSchema.safeParse({ ...base, ...nulls, basicAmount: -1 }).success).toBe(false);
    expect(invoiceExtractionSchema.safeParse({ ...base, ...nulls, gstAmount: 100_000_000 }).success).toBe(false);
    expect(invoiceExtractionSchema.safeParse({ ...base, ...nulls, billNo: "" }).success).toBe(false);
    expect(invoiceExtractionSchema.safeParse({ ...base, ...nulls, payeeName: undefined }).success).toBe(false);
  });
});

describe("bankDetailsMismatch", () => {
  const systemAccount = { bankAccountNo: "0248274720", bankIfsc: "KKBK0001808" };

  it("is false when the invoice's printed details match the system record exactly, ignoring whitespace and case", () => {
    expect(bankDetailsMismatch(systemAccount, { bankAccountNo: "0248274720", bankIfsc: "KKBK0001808" })).toBe(false);
    expect(bankDetailsMismatch(systemAccount, { bankAccountNo: "0248 2747 20", bankIfsc: "kkbk0001808" })).toBe(false);
  });

  it("is true when the account number or the IFSC differs", () => {
    expect(bankDetailsMismatch(systemAccount, { bankAccountNo: "9999999999", bankIfsc: "KKBK0001808" })).toBe(true);
    expect(bankDetailsMismatch(systemAccount, { bankAccountNo: "0248274720", bankIfsc: "HDFC0001234" })).toBe(true);
  });

  it("is false when the invoice didn't extract a bank details section at all: missing data is never a contradiction", () => {
    expect(bankDetailsMismatch(systemAccount, { bankAccountNo: null, bankIfsc: null })).toBe(false);
  });

  it("only compares the field the invoice actually extracted", () => {
    expect(bankDetailsMismatch(systemAccount, { bankAccountNo: null, bankIfsc: "HDFC0001234" })).toBe(true);
    expect(bankDetailsMismatch(systemAccount, { bankAccountNo: "0248274720", bankIfsc: null })).toBe(false);
  });
});

describe("invoiceBeneficiaryName (no overwrite)", () => {
  const matched = { companyName: "Pune Expo Services Pvt. Ltd." };

  it("is not set from a supplier name alone: the invoice must also print an account number or IFSC", () => {
    expect(invoiceBeneficiaryName({ payeeName: "Pune Expo Services" }, "")).toBeNull();
    expect(invoiceBeneficiaryName({ payeeName: "Pune Expo Services", vendor: matched }, "")).toBeNull();
  });

  it("uses the matched vendor name over the raw invoice payee when bank details were printed", () => {
    expect(invoiceBeneficiaryName({ bankAccountNo: "50100012345678", payeeName: "PUNE EXPO", vendor: matched }, "")).toBe("Pune Expo Services Pvt. Ltd.");
    expect(invoiceBeneficiaryName({ bankIfsc: "HDFC0001234", payeeName: "Pune Expo Services" }, null)).toBe("Pune Expo Services");
  });

  it("never overwrites what the submitter already typed", () => {
    expect(invoiceBeneficiaryName({ bankAccountNo: "50100012345678", payeeName: "Pune Expo Services" }, "R. Kulkarni")).toBeNull();
    expect(invoiceBeneficiaryName({ bankAccountNo: "50100012345678", payeeName: "Pune Expo Services" }, "   ")).toBe("Pune Expo Services");
  });

  it("returns null when there is no name to use", () => {
    expect(invoiceBeneficiaryName({ bankAccountNo: "50100012345678" }, "")).toBeNull();
  });
});

describe("isOrgTaxInvoicePath", () => {
  const ORG = "11111111-1111-4111-8111-111111111111";
  const OTHER = "22222222-2222-4222-8222-222222222222";

  it("accepts a Tax Invoice in the organisation's own pending-uploads folder", () => {
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/pending-uploads/batch-1/TAX_INVOICE-my-invoice.pdf`)).toBe(true);
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/pending-uploads/batch-1/TAX_INVOICE-scan.JPEG`)).toBe(true);
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/pending-uploads/batch-1/TAX_INVOICE-scan.png`)).toBe(true);
  });

  it("refuses another organisation's folder, other documents, other types, tricks and long paths", () => {
    expect(isOrgTaxInvoicePath(ORG, `pa/${OTHER}/pending-uploads/batch-1/TAX_INVOICE-x.pdf`)).toBe(false);
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/pending-uploads/batch-1/PURCHASE_ORDER-x.pdf`)).toBe(false);
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/pending-uploads/batch-1/TAX_INVOICE-x.docx`)).toBe(false);
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/pending-uploads/../${OTHER}/TAX_INVOICE-x.pdf`)).toBe(false);
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/invoices/batch-1/TAX_INVOICE-x.pdf`)).toBe(false);
    expect(isOrgTaxInvoicePath(ORG, `pa/${ORG}/pending-uploads/batch-1/TAX_INVOICE-${"x".repeat(1100)}.pdf`)).toBe(false);
  });
});

describe("createRateLimiter", () => {
  it("allows `limit` calls in a window, then limits; a new window starts afresh", () => {
    const limited = createRateLimiter({ limit: 2, windowMs: 1000 });
    expect([limited("a", 0), limited("a", 1), limited("a", 2)]).toEqual([false, false, true]);
    expect(limited("b", 3)).toBe(false);
    expect(limited("a", 2000)).toBe(false);
  });

  it("never holds more than maxKeys keys", () => {
    const limited = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 3 });
    for (let i = 0; i < 10; i++) limited(`k${i}`, i);
    expect(limited("k9", 10)).toBe(true); // the newest are still remembered
  });
});

describe("the privacy note", () => {
  it("says the invoice goes to Google and that auto-fill is optional", () => {
    expect(INVOICE_AUTOFILL_PRIVACY_NOTE).toMatch(/Google/);
    expect(INVOICE_AUTOFILL_PRIVACY_NOTE).toMatch(/switched it on/);
  });
});
