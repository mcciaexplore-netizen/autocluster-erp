import { describe, expect, it } from "vitest";
import { cleanSerialPrefix, expandSerialPrefix, financialYearFor, formatSerialNo, serialSeriesFor } from "./serial";

describe("financialYearFor", () => {
  it("uses the IST boundary when UTC is still on March 31", () => {
    expect(financialYearFor(new Date("2026-03-31T19:00:00.000Z"))).toBe("2026-27");
  });

  it("keeps the old FY until midnight IST", () => {
    expect(financialYearFor(new Date("2026-03-31T18:29:59.999Z"))).toBe("2025-26");
  });

  it("treats 31 March as the last day of the FY that started the previous April", () => {
    expect(financialYearFor(new Date("2027-03-31T06:00:00.000Z"))).toBe("2026-27");
  });

  it("treats 1 April as the first day of the new FY, and 2 April as inside it", () => {
    expect(financialYearFor(new Date("2027-04-01T06:00:00.000Z"))).toBe("2027-28");
    expect(financialYearFor(new Date("2027-04-02T06:00:00.000Z"))).toBe("2027-28");
  });

  it("treats a mid-year date as the FY that started the same calendar year", () => {
    expect(financialYearFor(new Date("2026-07-28T06:00:00.000Z"))).toBe("2026-27");
  });

  it("treats a Jan-Mar date as belonging to the previous calendar year's FY", () => {
    expect(financialYearFor(new Date("2027-02-15T06:00:00.000Z"))).toBe("2026-27");
  });

  it("rolls the century digits correctly (2099-00)", () => {
    expect(financialYearFor(new Date("2099-06-01T06:00:00.000Z"))).toBe("2099-00");
  });
});

describe("formatSerialNo", () => {
  it("zero-pads the sequence to 4 digits behind the organisation's prefix", () => {
    expect(formatSerialNo("MCCIA", "2026-27", 1)).toBe("MCCIA/2026-27/0001");
    expect(formatSerialNo("MCCIA", "2026-27", 42)).toBe("MCCIA/2026-27/0042");
    expect(formatSerialNo("CASH/MCCIA", "2026-27", 42)).toBe("CASH/MCCIA/2026-27/0042");
    expect(formatSerialNo("REF/MCCIA", "2026-27", 7)).toBe("REF/MCCIA/2026-27/0007");
  });

  it("does not truncate a 5-digit sequence", () => {
    expect(formatSerialNo("MCCIA", "2026-27", 10000)).toBe("MCCIA/2026-27/10000");
  });

  it("uses whatever prefix the organisation set (another organisation, another prefix)", () => {
    expect(formatSerialNo("ACME/PAY", "2026-27", 3)).toBe("ACME/PAY/2026-27/0003");
  });
});

describe("serialSeriesFor", () => {
  it("numbers each request type in its own series", () => {
    expect(serialSeriesFor("PAYMENT_ADVICE")).toBe("PAYMENT_ADVICE");
    expect(serialSeriesFor("CASH_VOUCHER")).toBe("CASH_VOUCHER");
    expect(serialSeriesFor("REFUND")).toBe("REFUND");
  });

  it("numbers a Reimbursement in the NEFT or Cash series of its payment mode", () => {
    expect(serialSeriesFor("REIMBURSEMENT", "NEFT")).toBe("PAYMENT_ADVICE");
    expect(serialSeriesFor("REIMBURSEMENT", "CASH")).toBe("CASH_VOUCHER");
  });
});

describe("prefix helpers", () => {
  it("expands {org} and cleans typed prefixes", () => {
    expect(expandSerialPrefix("CASH/{org}", "MCCIA")).toBe("CASH/MCCIA");
    expect(cleanSerialPrefix("  CASH/ABC/ ")).toBe("CASH/ABC");
    expect(cleanSerialPrefix("  ")).toBeNull();
  });
});
