import { describe, expect, it } from "vitest";
import { basicAmountOf, DOC_TYPE_LABELS, emailMoney, formatBytes, formatMoney, formatRupees, remainingOf } from "./display";

describe("money", () => {
  it("formats in the Indian grouping with two decimals", () => {
    expect(formatMoney("1234567.5")).toBe("12,34,567.50");
    expect(formatMoney(0)).toBe("0.00");
    expect(formatMoney(null)).toBe("0.00");
    expect(formatMoney(undefined)).toBe("0.00");
    expect(emailMoney("1000")).toBe("1,000.00");
  });

  it("puts the rupee sign on the detail page's amounts and a dash on nothing", () => {
    expect(formatRupees("1234.5")).toBe("₹ 1,234.50");
    expect(formatRupees(null)).toBe("-");
    expect(formatRupees(undefined)).toBe("-");
  });

  it("shows an attachment's size in MB", () => {
    expect(formatBytes(1024 * 1024)).toBe("1.00 MB");
    expect(formatBytes(1_572_864)).toBe("1.50 MB");
  });
});

describe("remainingOf", () => {
  it("is payable minus paid in exact paise, and null with no saved payable", () => {
    expect(remainingOf("1000.00", "400.10")).toBe(599.9);
    expect(remainingOf("0.30", "0.10")).toBe(0.2);
    expect(remainingOf(null, "0.00")).toBeNull();
  });
});

describe("basicAmountOf", () => {
  it("is the stored Basic amount when there is one", () => {
    expect(basicAmountOf({ basicAmount: "900.00" })).toBe("900.00");
  });

  it("is null when there is none (the original reads basic_amount and nothing else)", () => {
    expect(basicAmountOf({ basicAmount: null })).toBeNull();
  });
});

describe("DOC_TYPE_LABELS", () => {
  it("names the document types as the original did", () => {
    expect(DOC_TYPE_LABELS.TAX_INVOICE).toBe("Tax Invoice");
    expect(DOC_TYPE_LABELS.APPROVAL_BUDGET).toBe("Approval / Budget Letter");
    expect(DOC_TYPE_LABELS.CASH_VOUCHER_BILL).toBe("Bill / Supplementary Document");
  });
});
