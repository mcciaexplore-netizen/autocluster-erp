import { describe, expect, it } from "vitest";
import {
  buildPaymentAdviceSchema,
  calculateCashVoucherTotal,
  cashVoucherItemSchema,
  departmentOptionsWithOthers,
  maxExpensesFor,
  requestTypeOf,
} from "./payment-advice";

const TODAY = "2026-09-10";
const BRANCHES = ["SB Road Office", "Tilak Road Office", "Hadapsar Office", "Bhosari Office", "Ahilyanagar Office"];
const DEPARTMENTS = ["ADMIN", "AGRICULTURE", "AI STUDIO", "CBP", "FOREIGN TRADE", "MEMBERSHIP", "MSME HELPLINE", "RAMP"];
const LIMITS = { maxCashVoucherRows: 10, maxReimbursementRows: 20 };

const schemaFor = (over: Partial<Parameters<typeof buildPaymentAdviceSchema>[0]> = {}) =>
  buildPaymentAdviceSchema({ branches: BRANCHES, departments: DEPARTMENTS, limits: LIMITS, today: TODAY, ...over });
const paymentAdviceFormSchema = schemaFor();

const baseCashSubmission = {
  submittedByName: "Priya Sharma",
  submittedByEmail: "priya@example.com",
  submittedByDepartmentOption: "ADMIN" as const,
  submittedByDepartment: "ADMIN",
  branch: "SB Road Office" as const,
  recommendingAuthorityId: "11111111-1111-4111-8111-111111111111",
  payeeName: "Acme Supplies",
  payeeAddress: "Pune",
  billNo: "INV-1",
  billDate: "2026-07-20",
  formDate: "2026-07-21",
  paymentMode: "CASH" as const,
  amount: 150.5,
  cashVoucherItems: [
    { clientKey: "22222222-2222-4222-8222-222222222222", description: "Stationery", amount: 100.25 },
    { clientKey: "33333333-3333-4333-8333-333333333333", description: "Local conveyance", amount: 50.25 },
  ],
};

const baseNeftSubmission = {
  submittedByName: "Priya Sharma",
  submittedByEmail: "priya@example.com",
  submittedByDepartmentOption: "ADMIN" as const,
  submittedByDepartment: "ADMIN",
  branch: "SB Road Office" as const,
  recommendingAuthorityId: "11111111-1111-4111-8111-111111111111",
  vendorId: "44444444-4444-4444-8444-444444444444",
  payeeName: "Acme Supplies",
  payeeAddress: "Pune",
  billNo: "INV-1",
  billDate: "2026-07-20",
  formDate: "2026-07-21",
  paymentMode: "NEFT" as const,
  natureOfExpenditure: "Office supplies",
  bankAccountNo: "123456789012",
  bankIfsc: "HDFC0001234",
  beneficiaryName: "Acme Supplies",
  bankName: "HDFC Bank",
  cashVoucherItems: [],
  basicAmount: 1000,
  gstAmount: 180,
  amount: 1180,
  enclosures: "Tax invoice and approval letter",
  specialRemarks: "Process against the attached invoice",
};

const paths = (value: unknown, schema: ReturnType<typeof schemaFor> = paymentAdviceFormSchema) => {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
};

describe("shared Submitter details validation", () => {
  it("requires one of the organisation's branches", () => {
    const missing = paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, branch: undefined });
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.error.issues.some((issue) => issue.path[0] === "branch")).toBe(true);
    expect(paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, branch: "Mumbai Office" }).success).toBe(false);
  });

  it("stores a fixed department only when it matches the selected option", () => {
    expect(paymentAdviceFormSchema.safeParse(baseNeftSubmission).success).toBe(true);
    expect(paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, submittedByDepartment: "RAMP" }).success).toBe(false);
  });

  it("requires free text when OTHERS is selected", () => {
    expect(paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, submittedByDepartmentOption: "OTHERS", submittedByDepartment: "" }).success).toBe(false);
    expect(
      paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, submittedByDepartmentOption: "OTHERS", submittedByDepartment: "International Trade" }).success,
    ).toBe(true);
  });

  it("rejects a department option that is not in the list", () => {
    const result = paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, submittedByDepartmentOption: "LEGAL", submittedByDepartment: "LEGAL" });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues).toContainEqual(expect.objectContaining({ path: ["submittedByDepartmentOption"], message: "Select your department" }));
  });
});

describe("organisation-driven lists and limits", () => {
  it("accepts another organisation's branch and department, and rejects this one's", () => {
    const other = schemaFor({ branches: ["Mumbai HQ", "Delhi Office"], departments: ["LEGAL", "FINANCE"] });
    const mumbai = { ...baseNeftSubmission, branch: "Mumbai HQ", submittedByDepartmentOption: "LEGAL", submittedByDepartment: "LEGAL" };
    expect(other.safeParse(mumbai).success).toBe(true);
    expect(paths({ ...mumbai, branch: "SB Road Office" }, other)).toContain("branch");
    expect(paths({ ...baseNeftSubmission, submittedByDepartmentOption: "ADMIN" }, other)).toContain("submittedByDepartmentOption");
    // ...and the Pune organisation's schema refuses Mumbai.
    expect(paymentAdviceFormSchema.safeParse(mumbai).success).toBe(false);
  });

  it("adds the OTHERS option once, even if the organisation already has a department called OTHERS", () => {
    expect(departmentOptionsWithOthers(["A", "B"])).toEqual(["A", "B", "OTHERS"]);
    expect(departmentOptionsWithOthers(["OTHERS", "A"])).toEqual(["A", "OTHERS"]);
  });

  it("asks no branch question when the organisation has no branches", () => {
    const noBranches = schemaFor({ branches: [] });
    const rest: Record<string, unknown> = { ...baseNeftSubmission };
    delete rest.branch;
    const result = noBranches.safeParse(rest);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.branch).toBeUndefined();
  });

  it("limits expense rows per organisation: the Cash Voucher cap and the Reimbursement cap differ", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ clientKey: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, description: `Item ${i}`, amount: 10 }));
    const cash = (n: number, extra: Record<string, unknown> = {}) => ({ ...baseCashSubmission, cashVoucherItems: rows(n), amount: n * 10, ...extra });
    const small = schemaFor({ limits: { maxCashVoucherRows: 2, maxReimbursementRows: 3 } });
    expect(small.safeParse(cash(2)).success).toBe(true);
    const tooMany = small.safeParse(cash(3));
    expect(tooMany.success).toBe(false);
    if (!tooMany.success) expect(tooMany.error.issues).toContainEqual(expect.objectContaining({ path: ["cashVoucherItems"], message: "Maximum 2 expenses per submission" }));
    expect(small.safeParse(cash(3, { isReimbursement: true })).success).toBe(true);
    expect(paths(cash(4, { isReimbursement: true }), small)).toContain("cashVoucherItems");
    expect(maxExpensesFor(false, LIMITS)).toBe(10);
    expect(maxExpensesFor(true, LIMITS)).toBe(20);
    // The original's 10 / 20 hold with the default limits.
    expect(paymentAdviceFormSchema.safeParse(cash(10)).success).toBe(true);
    expect(paths(cash(11))).toContain("cashVoucherItems");
    expect(paymentAdviceFormSchema.safeParse(cash(20, { isReimbursement: true })).success).toBe(true);
    expect(paths(cash(21, { isReimbursement: true }))).toContain("cashVoucherItems");
  });

  it("judges 'not in the future' against the injected date, given as text or as a function", () => {
    const tomorrow = { ...baseNeftSubmission, formDate: "2026-09-11" };
    expect(paths(tomorrow)).toContain("formDate");
    expect(schemaFor({ today: "2026-09-11" }).safeParse(tomorrow).success).toBe(true);
    let current = "2026-09-10";
    const live = schemaFor({ today: () => current });
    expect(live.safeParse(tomorrow).success).toBe(false);
    current = "2026-09-11";
    expect(live.safeParse(tomorrow).success).toBe(true);
  });

  it("names the request type from the payment mode and the Reimbursement flag", () => {
    expect(requestTypeOf({ paymentMode: "NEFT" })).toBe("PAYMENT_ADVICE");
    expect(requestTypeOf({ paymentMode: "CASH" })).toBe("CASH_VOUCHER");
    expect(requestTypeOf({ paymentMode: "CASH", isReimbursement: true })).toBe("REIMBURSEMENT");
    expect(requestTypeOf({ paymentMode: "NEFT", isReimbursement: true })).toBe("REIMBURSEMENT");
  });
});

describe("Cash Voucher new-row identifiers", () => {
  it("normalizes the browser's empty hidden ID while preserving historical UUIDs", () => {
    const item = { clientKey: "11111111-1111-4111-8111-111111111111", billNo: "B-1", billDate: "2026-09-07", description: "Local travel", amount: 100 };
    expect(cashVoucherItemSchema.parse({ ...item, id: "" }).id).toBeUndefined();
    expect(cashVoucherItemSchema.safeParse({ ...item, id: "22222222-2222-4222-8222-222222222222" }).success).toBe(true);
  });

  it("accepts an OTHERS department together with a fresh Cash expense row", () => {
    const result = paymentAdviceFormSchema.safeParse({
      ...baseCashSubmission,
      submittedByDepartmentOption: "OTHERS",
      submittedByDepartment: "ERU",
      cashVoucherItems: [{ id: "", clientKey: "11111111-1111-4111-8111-111111111111", billNo: "B-1", billDate: "2026-09-07", description: "Local travel", amount: 150.5 }],
    });
    expect(result.success).toBe(true);
  });
});

describe("Vendor selection required for a regular Payment Advice", () => {
  it("rejects a regular Payment Advice with no vendorId (free-text payee is not accepted)", () => {
    const noVendor: Record<string, unknown> = { ...baseNeftSubmission };
    delete noVendor.vendorId;
    expect(paths(noVendor)).toContain("payeeName");
  });

  it("accepts a regular Payment Advice with a vendorId", () => {
    expect(paymentAdviceFormSchema.safeParse(baseNeftSubmission).success).toBe(true);
  });

  it("accepts the 'Request to add' route instead of a vendorId, but then needs the vendor's email", () => {
    const noVendor: Record<string, unknown> = { ...baseNeftSubmission, isNewVendorRequest: true };
    delete noVendor.vendorId;
    expect(paths(noVendor)).toEqual(["vendorRequestVendorEmail"]);
    expect(paymentAdviceFormSchema.safeParse({ ...noVendor, vendorRequestVendorEmail: "accounts@acme.example" }).success).toBe(true);
  });

  it("does not require vendorId for a Cash Voucher (no vendor typeahead exists there)", () => {
    expect(paymentAdviceFormSchema.safeParse(baseCashSubmission).success).toBe(true);
  });
});

describe("NEFT Basic/GST split validation", () => {
  it("accepts a NEFT submission when basicAmount + gstAmount equals amount", () => {
    expect(paymentAdviceFormSchema.safeParse(baseNeftSubmission).success).toBe(true);
  });

  it("requires Bank Name for a regular Payment Advice", () => {
    expect(paths({ ...baseNeftSubmission, bankName: "" })).toContain("bankName");
  });

  it("allows Cash Voucher bill and payee-address fields to be omitted", () => {
    const cash: Record<string, unknown> = { ...baseCashSubmission };
    delete cash.billNo;
    delete cash.billDate;
    delete cash.payeeAddress;
    expect(paymentAdviceFormSchema.safeParse(cash).success).toBe(true);
  });

  it("accepts gstAmount of exactly 0 (GST not applicable)", () => {
    expect(paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, gstAmount: 0, amount: 1000 }).success).toBe(true);
  });

  it.each(["basicAmount", "gstAmount", "billNo", "billDate"])("rejects a missing %s", (field) => {
    const rest: Record<string, unknown> = { ...baseNeftSubmission };
    delete rest[field];
    expect(paths(rest)).toContain(field);
  });

  it("rejects a negative gstAmount", () => {
    expect(paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, gstAmount: -5 }).success).toBe(false);
  });

  it("rejects a total that doesn't match basicAmount + gstAmount", () => {
    expect(paths({ ...baseNeftSubmission, amount: 999 })).toContain("amount");
  });

  it("rejects a future billDate", () => {
    expect(paths({ ...baseNeftSubmission, billDate: "2099-01-01" })).toContain("billDate");
  });

  it("keeps P.O. number and P.O. date optional for a standard NEFT submission", () => {
    const result = paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, poNumber: "", poDate: "" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.poNumber).toBeUndefined();
      expect(result.data.poDate).toBeUndefined();
    }
  });

  it("validates P.O. date format only when an optional value is supplied", () => {
    const result = paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, poDate: "03/09/2026" });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues).toContainEqual(expect.objectContaining({ path: ["poDate"], message: "Enter a valid date" }));
  });
});

describe("field formats", () => {
  it("checks GSTIN, IFSC and phone, upper-casing GSTIN and IFSC", () => {
    expect(paths({ ...baseNeftSubmission, payeeGstin: "12345" })).toContain("payeeGstin");
    expect(paths({ ...baseNeftSubmission, bankIfsc: "HDFC1234567" })).toContain("bankIfsc");
    expect(paths({ ...baseNeftSubmission, payeeContactPhone: "12345" })).toContain("payeeContactPhone");
    const ok = paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, payeeGstin: "27aaacm1234a1z5", bankIfsc: "hdfc0001234", payeeContactPhone: "+919876543210" });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.payeeGstin).toBe("27AAACM1234A1Z5");
      expect(ok.data.bankIfsc).toBe("HDFC0001234");
    }
  });

  it("rejects an amount of zero or with more than 2 decimals", () => {
    expect(paths({ ...baseCashSubmission, amount: 0 })).toContain("amount");
    expect(paths({ ...baseNeftSubmission, amount: 1180.005 })).toContain("amount");
  });
});

describe("standard NEFT Enclosures & Remarks validation", () => {
  it.each([
    ["enclosures", "Enclosures are required"],
    ["specialRemarks", "Special Remarks are required"],
  ] as const)("requires a non-empty %s value", (field, message) => {
    const result = paymentAdviceFormSchema.safeParse({ ...baseNeftSubmission, [field]: "   " });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues).toContainEqual(expect.objectContaining({ path: [field], message }));
  });

  it("leaves the regular Cash Voucher form optional", () => {
    expect(paymentAdviceFormSchema.safeParse({ ...baseCashSubmission, enclosures: "", specialRemarks: "" }).success).toBe(true);
  });
});

describe("Cash voucher validation", () => {
  it("sums item amounts in paise", () => {
    expect(calculateCashVoucherTotal(baseCashSubmission.cashVoucherItems)).toBe(150.5);
  });

  it("accepts a Cash submission when the item sum matches amount", () => {
    expect(paymentAdviceFormSchema.safeParse(baseCashSubmission).success).toBe(true);
  });

  it("rejects an amount that differs from the item total", () => {
    expect(paths({ ...baseCashSubmission, amount: 150.49 })).toContain("amount");
  });

  it("needs at least one expense line", () => {
    expect(paths({ ...baseCashSubmission, cashVoucherItems: [], amount: 1 })).toContain("cashVoucherItems");
  });

  it("rejects a future bill date on an expense row", () => {
    const items = [{ clientKey: "22222222-2222-4222-8222-222222222222", description: "Taxi", amount: 150.5, billDate: "2099-01-01" }];
    expect(paths({ ...baseCashSubmission, cashVoucherItems: items })).toContain("cashVoucherItems.0.billDate");
  });

  it("tolerates a stale NaN basicAmount/gstAmount left behind by react-hook-form when the submitter switches from NEFT to Cash", () => {
    // The Basic / GST inputs render by default (the form starts on NEFT), so they are registered before a
    // submitter who goes straight to Cash ever touches them; the stale NaN must not block submission.
    expect(paymentAdviceFormSchema.safeParse({ ...baseCashSubmission, billNo: "INV-1", billDate: "2026-07-20", basicAmount: NaN, gstAmount: NaN }).success).toBe(true);
    expect(paymentAdviceFormSchema.safeParse({ ...baseCashSubmission, billDate: "", poDate: "", deliveryChallanDate: "" }).success).toBe(true);
  });
});

describe("Advance Payment is not part of the module", () => {
  it("ignores the old advance fields instead of treating the request as an advance", () => {
    const rest: Record<string, unknown> = { ...baseNeftSubmission, isAdvance: true, purposeOfAdvance: "Trip", advanceParticulars: [{ description: "x", amount: 1 }] };
    delete rest.basicAmount;
    // Still a regular NEFT Payment Advice: it needs the Basic amount.
    expect(paths(rest)).toContain("basicAmount");
  });
});
