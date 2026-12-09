import { describe, expect, it } from "vitest";
import { parsePaymentAdviceFormData } from "./form-data";
import { buildPaymentAdviceSchema } from "./payment-advice";

/**
 * Reimbursement is the Cash Payment Voucher layout (expense line items, the submitter as payee) with a
 * Cash or Online choice. Online needs no vendor, Basic/GST split, Tax Invoice or bank details; everything
 * else about a regular NEFT Payment Advice stays as strict as before.
 */
const paymentAdviceFormSchema = buildPaymentAdviceSchema({
  branches: ["SB Road Office"],
  departments: ["ADMIN"],
  limits: { maxCashVoucherRows: 10, maxReimbursementRows: 20 },
  today: "2026-09-10",
});

const submitter = {
  submittedByName: "Priya Sharma",
  submittedByEmail: "priya@example.com",
  submittedByDepartmentOption: "ADMIN" as const,
  submittedByDepartment: "ADMIN",
  branch: "SB Road Office" as const,
  recommendingAuthorityId: "11111111-1111-4111-8111-111111111111",
  payeeName: "Priya Sharma",
  payeeEmail: "priya@example.com",
  formDate: "2026-07-21",
};
const items = [
  { clientKey: "22222222-2222-4222-8222-222222222222", description: "Taxi to client office", amount: 100.25 },
  { clientKey: "33333333-3333-4333-8333-333333333333", description: "Printing", amount: 50.25 },
];
const cashReimbursement = { ...submitter, isReimbursement: true, paymentMode: "CASH" as const, cashVoucherItems: items, amount: 150.5 };
const onlineReimbursement = { ...submitter, isReimbursement: true, paymentMode: "NEFT" as const, cashVoucherItems: items, amount: 150.5 };

const issuePaths = (value: unknown) => {
  const result = paymentAdviceFormSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
};

describe("Reimbursement validation", () => {
  it("accepts a Cash reimbursement with expense lines and no vendor, bank details or Documents", () => {
    expect(paymentAdviceFormSchema.safeParse(cashReimbursement).success).toBe(true);
  });

  it("accepts an Online reimbursement with no vendor, no Basic/GST split, no bank details and no enclosures", () => {
    expect(paymentAdviceFormSchema.safeParse(onlineReimbursement).success).toBe(true);
  });

  it("still takes bank details when an Online reimbursement gives them, but checks the IFSC format", () => {
    const withBank = { ...onlineReimbursement, bankAccountNo: "123456789012", bankIfsc: "HDFC0001234", beneficiaryName: "Priya Sharma", bankName: "HDFC Bank" };
    expect(paymentAdviceFormSchema.safeParse(withBank).success).toBe(true);
    expect(issuePaths({ ...withBank, bankIfsc: "not-an-ifsc" })).toContain("bankIfsc");
  });

  it("needs at least one expense line and an amount equal to the lines' total, Cash or Online", () => {
    for (const base of [cashReimbursement, onlineReimbursement]) {
      expect(issuePaths({ ...base, cashVoucherItems: [], amount: 0 })).toContain("cashVoucherItems");
      expect(issuePaths({ ...base, amount: 150.49 })).toContain("amount");
    }
  });

  it("is not a way around the vendor rule: a regular NEFT Payment Advice without a vendor is still rejected", () => {
    const regular = { ...onlineReimbursement, isReimbursement: false };
    const paths = issuePaths(regular);
    expect(paths.length).toBeGreaterThan(0);
    // The vendor, bill, Basic/GST and bank requirements all still apply.
    expect(paths).toEqual(expect.arrayContaining(["payeeName", "billNo", "basicAmount", "bankAccountNo"]));
  });

  it("reads isReimbursement from the form only when it is exactly 'true'", () => {
    const parse = (value?: string) => {
      const form = new FormData();
      if (value !== undefined) form.set("isReimbursement", value);
      return parsePaymentAdviceFormData(form).isReimbursement;
    };
    expect(parse("true")).toBe(true);
    expect(parse("false")).toBe(false);
    expect(parse("1")).toBe(false);
    expect(parse()).toBe(false);
  });

  it("turns posted form fields into what the schema expects (numbers, JSON rows, absent keys)", () => {
    const form = new FormData();
    form.set("amount", "150.5");
    form.set("cashVoucherItems", JSON.stringify(items));
    form.set("paymentMode", "CASH");
    const parsed = parsePaymentAdviceFormData(form);
    expect(parsed.amount).toBe(150.5);
    expect(parsed.cashVoucherItems).toEqual(items);
    expect(parsed.basicAmount).toBeUndefined();
    expect(parsed.billNo).toBeUndefined();
    const broken = new FormData();
    broken.set("cashVoucherItems", "{not json");
    expect(parsePaymentAdviceFormData(broken).cashVoucherItems).toBeUndefined();
  });
});
