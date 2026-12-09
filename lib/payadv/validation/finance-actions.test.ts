import { describe, expect, it } from "vitest";
import { approveSchema, authorityIdentityConfirmSchema, authorityRejectSchema, billPassedForSchema, buildPayableCalculatorSchema, gstSettlementSchema, paymentEntrySchema, sendBackSchema } from "./finance-actions";

describe("billPassedForSchema", () => {
  it("must be positive and not more than the billed amount", () => {
    const schema = billPassedForSchema(1000);
    expect(schema.safeParse(1000).success).toBe(true);
    expect(schema.safeParse(0).success).toBe(false);
    expect(schema.safeParse(1000.01).success).toBe(false);
  });
});

describe("paymentEntrySchema", () => {
  it("needs a positive amount with at most 2 decimals; remarks optional", () => {
    expect(paymentEntrySchema.safeParse({ amount: 100.5 }).success).toBe(true);
    expect(paymentEntrySchema.safeParse({ amount: 0 }).success).toBe(false);
    expect(paymentEntrySchema.safeParse({ amount: 1.234 }).success).toBe(false);
    expect(paymentEntrySchema.parse({ amount: 5, remarks: "  " }).remarks).toBeUndefined();
  });
});

describe("buildPayableCalculatorSchema", () => {
  it("accepts only the organisation's TDS percentages", () => {
    const original = buildPayableCalculatorSchema([0, 1, 2, 5, 10, 31.2]);
    expect(original.safeParse({ currentTdsPercent: 31.2 }).success).toBe(true);
    expect(original.safeParse({ currentTdsPercent: 7.5 }).success).toBe(false);
    const custom = buildPayableCalculatorSchema([0, 7.5]);
    expect(custom.safeParse({ currentTdsPercent: 7.5 }).success).toBe(true);
    expect(custom.safeParse({ currentTdsPercent: 10 }).success).toBe(false);
  });

  it("allows no arrears, null arrears or a non-negative amount with 2 decimals", () => {
    const schema = buildPayableCalculatorSchema([10]);
    expect(schema.safeParse({ currentTdsPercent: 10 }).success).toBe(true);
    expect(schema.safeParse({ currentTdsPercent: 10, arrearsAmount: null }).success).toBe(true);
    expect(schema.safeParse({ currentTdsPercent: 10, arrearsAmount: 20000.5 }).success).toBe(true);
    expect(schema.safeParse({ currentTdsPercent: 10, arrearsAmount: -1 }).success).toBe(false);
    expect(schema.safeParse({ currentTdsPercent: 10, arrearsAmount: 1.234 }).success).toBe(false);
  });
});

describe("small action schemas", () => {
  it("need remarks / emails / names where the original did", () => {
    expect(sendBackSchema.safeParse({ adminRemarks: " " }).success).toBe(false);
    expect(authorityRejectSchema.safeParse({ remarks: "Please add the invoice" }).success).toBe(true);
    expect(authorityIdentityConfirmSchema.safeParse({ email: "x" }).success).toBe(false);
    expect(approveSchema.safeParse({ approvedByName: "A", billPassedFor: 0 }).success).toBe(false);
    expect(gstSettlementSchema.safeParse({ settled: true }).success).toBe(true);
    expect(gstSettlementSchema.safeParse({ settled: false }).success).toBe(false);
  });
});
