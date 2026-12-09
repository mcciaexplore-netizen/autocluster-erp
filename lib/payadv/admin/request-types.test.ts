import { describe, expect, it } from "vitest";
import { cleanSerialPrefix, istFinancialYear, previewSerial, serialPrefixProblem, validateRequestTypeEdits, type RequestTypeEdit } from "./request-types";

const current: RequestTypeEdit[] = [
  { type: "PAYMENT_ADVICE", label: "Payment Advice", enabled: true, serialPrefix: "MCCIA" },
  { type: "CASH_VOUCHER", label: "Cash Voucher", enabled: true, serialPrefix: "CASH/MCCIA" },
  { type: "REIMBURSEMENT", label: "Staff Reimbursement", enabled: true, serialPrefix: "MCCIA" },
  { type: "REFUND", label: "Third Party Refund", enabled: true, serialPrefix: "REF/MCCIA" },
];

describe("number prefix", () => {
  it("is cleaned to upper case without spaces and checked", () => {
    expect(cleanSerialPrefix("  cash / mccia ")).toBe("CASH/MCCIA");
    expect(serialPrefixProblem("cash/mccia")).toBeNull();
    expect(serialPrefixProblem("REF-2")).toBeNull();
    expect(serialPrefixProblem("")).toMatch(/enter the number prefix/);
    expect(serialPrefixProblem("A//B")).toMatch(/letters, digits/);
    expect(serialPrefixProblem("/A")).toMatch(/letters, digits/);
    expect(serialPrefixProblem("A".repeat(31))).toMatch(/under 30/);
    expect(serialPrefixProblem("A B$")).toMatch(/letters, digits/);
  });

  it("previews exactly like a real number", () => {
    expect(previewSerial("CASH/MCCIA", "2026-27", 1)).toBe("CASH/MCCIA/2026-27/0001");
    expect(previewSerial("mccia", "2026-27", 42)).toBe("MCCIA/2026-27/0042");
    expect(previewSerial("", "2026-27", 1)).toBe("PREFIX/2026-27/0001");
  });
});

describe("financial year in India time", () => {
  it("rolls over on 1 April at midnight India time", () => {
    expect(istFinancialYear(new Date("2026-03-31T18:29:59Z"))).toBe("2025-26"); // 23:59:59 IST on 31 March
    expect(istFinancialYear(new Date("2026-03-31T18:30:00Z"))).toBe("2026-27"); // 00:00 IST on 1 April
    expect(istFinancialYear(new Date("2026-12-09T10:00:00Z"))).toBe("2026-27");
    expect(istFinancialYear(new Date("2099-06-01T00:00:00Z"))).toBe("2099-00");
  });
});

describe("request types form", () => {
  const same = current.map((c) => ({ ...c }));

  it("accepts the saved values and keeps the Reimbursement prefix as it is", () => {
    const r = validateRequestTypeEdits(same.map((c) => (c.type === "REIMBURSEMENT" ? { ...c, serialPrefix: "ZZZ" } : c)), current);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rows.find((x) => x.type === "REIMBURSEMENT")?.serialPrefix).toBe("MCCIA");
  });

  it("cleans names and prefixes", () => {
    const r = validateRequestTypeEdits([{ type: "CASH_VOUCHER", label: "  Petty   Cash ", enabled: true, serialPrefix: "pc/mccia" }], current);
    expect(r.ok && r.rows.find((x) => x.type === "CASH_VOUCHER")).toMatchObject({ label: "Petty Cash", serialPrefix: "PC/MCCIA" });
  });

  it("refuses two series with the same prefix, two with the same name, and switching everything off", () => {
    const clash = validateRequestTypeEdits([{ type: "CASH_VOUCHER", label: "Cash Voucher", enabled: true, serialPrefix: "mccia" }], current);
    expect(clash).toMatchObject({ ok: false });
    expect(!clash.ok && clash.message).toMatch(/same number prefix/);
    const dupName = validateRequestTypeEdits([{ type: "CASH_VOUCHER", label: "payment advice", enabled: true, serialPrefix: "CASH/MCCIA" }], current);
    expect(!dupName.ok && dupName.message).toMatch(/different name/);
    const off = validateRequestTypeEdits(current.map((c) => ({ ...c, enabled: false })), current);
    expect(!off.ok && off.message).toMatch(/at least one request type/);
  });

  it("refuses a type that is not one of the organisation's", () => {
    const r = validateRequestTypeEdits([{ type: "ADVANCE", label: "Advance", enabled: true, serialPrefix: "ADV" }], current);
    expect(r.ok).toBe(false);
    const gone = validateRequestTypeEdits([{ type: "REFUND", label: "Refund", enabled: true, serialPrefix: "REF" }], current.filter((c) => c.type !== "REFUND"));
    expect(gone.ok).toBe(false);
  });
});
