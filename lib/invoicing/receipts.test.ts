import { describe, expect, it } from "vitest";
import { checkReceipt, creditProblem, reasonProblem, type ReceiptInput } from "./receipts";

const today = "2026-12-20";
const ok: ReceiptInput = { amount: "25000", tds: "", paidOn: "2026-12-19", mode: "BANK", reference: "UTR 123", notes: "" };

describe("a payment received", () => {
  it("asks for the section only when there is TDS", () => {
    expect(checkReceipt({ ...ok, tds: "100" }, 5_000_000, today)).toEqual({ ok: false, message: "Please choose the section the TDS was deducted under." });
    expect(checkReceipt({ ...ok, tds: "100", tdsSection: "195" }, 5_000_000, today).ok).toBe(false);
    expect(checkReceipt({ ...ok, tds: "100", tdsSection: "194C" }, 5_000_000, today)).toMatchObject({ ok: true, value: { tdsSection: "194C" } });
    expect(checkReceipt({ ...ok, tds: "", tdsSection: "194C" }, 5_000_000, today)).toMatchObject({ ok: true, value: { tdsSection: null } });
  });
  it("is checked and turned into paise", () => {
    expect(checkReceipt(ok, 5_000_000, today)).toEqual({ ok: true, value: { amountPaise: 2_500_000, tdsPaise: 0, tdsSection: null, paidOn: "2026-12-19", mode: "BANK", reference: "UTR 123", notes: null } });
    const r = checkReceipt({ ...ok, amount: "1,000.50", tds: "100", tdsSection: "194J", reference: "  a   b ", notes: " x " }, 5_000_000, today);
    expect(r).toMatchObject({ ok: true, value: { amountPaise: 100_050, tdsPaise: 10_000, reference: "a b", notes: "x" } });
  });

  it("TDS alone is fine (the customer sends the certificate first); nothing at all is not", () => {
    expect(checkReceipt({ ...ok, amount: "", tds: "500", tdsSection: "194J" }, 5_000_000, today)).toMatchObject({ ok: true, value: { amountPaise: 0, tdsPaise: 50_000 } });
    expect(checkReceipt({ ...ok, amount: "", tds: "" }, 5_000_000, today)).toEqual({ ok: false, message: "Please enter the amount received." });
    expect(checkReceipt({ ...ok, amount: "0", tds: "0" }, 5_000_000, today)).toEqual({ ok: false, message: "Please enter the amount received." });
  });

  it("part payments are allowed; more than what is left is not, counting the TDS", () => {
    expect(checkReceipt({ ...ok, amount: "50000" }, 5_000_000, today).ok).toBe(true);
    expect(checkReceipt({ ...ok, amount: "50000.01" }, 5_000_000, today)).toMatchObject({ ok: false, message: expect.stringContaining("more than the amount left") });
    expect(checkReceipt({ ...ok, amount: "49900", tds: "200", tdsSection: "194J" }, 5_000_000, today).ok).toBe(false);
    expect(checkReceipt({ ...ok, amount: "49900", tds: "100", tdsSection: "194J" }, 5_000_000, today).ok).toBe(true);
    expect(checkReceipt(ok, 0, today)).toEqual({ ok: false, message: "Nothing is left to pay on this invoice." });
  });

  it("refuses a bad amount, a bad or future date, an unknown mode and over-long text", () => {
    for (const amount of ["abc", "-5", "10.123", "1e5"]) expect(checkReceipt({ ...ok, amount }, 5_000_000, today).ok, amount).toBe(false);
    expect(checkReceipt({ ...ok, tds: "x" }, 5_000_000, today)).toMatchObject({ ok: false, message: expect.stringContaining("TDS") });
    expect(checkReceipt({ ...ok, paidOn: "" }, 5_000_000, today).ok).toBe(false);
    expect(checkReceipt({ ...ok, paidOn: "2026-02-30" }, 5_000_000, today).ok).toBe(false);
    expect(checkReceipt({ ...ok, paidOn: "2026-12-21" }, 5_000_000, today)).toEqual({ ok: false, message: "The payment date cannot be in the future." });
    expect(checkReceipt({ ...ok, mode: "BITCOIN" }, 5_000_000, today).ok).toBe(false);
    expect(checkReceipt({ ...ok, reference: "x".repeat(101) }, 5_000_000, today).ok).toBe(false);
    expect(checkReceipt({ ...ok, notes: "x".repeat(301) }, 5_000_000, today).ok).toBe(false);
  });
});

describe("credit and debit notes", () => {
  it("a credit note cannot take back more than the invoice and its debit notes came to, counting the credit notes already raised", () => {
    expect(creditProblem({ invoicePaise: 100_000, debitsPaise: 0, creditsRaisedPaise: 0, thisPaise: 100_000 })).toBeNull();
    expect(creditProblem({ invoicePaise: 100_000, debitsPaise: 0, creditsRaisedPaise: 40_000, thisPaise: 60_001 })).toContain("Only");
    expect(creditProblem({ invoicePaise: 100_000, debitsPaise: 10_000, creditsRaisedPaise: 40_000, thisPaise: 70_000 })).toBeNull();
  });

  it("a note needs a reason, of a sensible length", () => {
    expect(reasonProblem("")).toContain("reason");
    expect(reasonProblem("   ")).toContain("reason");
    expect(reasonProblem("Test cancelled by the customer")).toBeNull();
    expect(reasonProblem("x".repeat(301))).toContain("300");
  });
});
