import { describe, expect, it } from "vitest";
import { poAmountDifference, poBalanceNote, poBalanceProblem, poOrdersNote, poOrdersProblem } from "./po-balance";

describe("the PO limits", () => {
  const po = { poNumber: "P1", poAmountPaise: 1_000_000 };
  it("an invoice may take exactly what is left on the PO, not a paisa more", () => {
    expect(poBalanceProblem({ ...po, raisedPaise: 400_000, thisPaise: 600_000 })).toBeNull();
    expect(poBalanceProblem({ ...po, raisedPaise: 400_000, thisPaise: 600_001 })).toContain("more than what is left on PO P1");
    expect(poBalanceProblem({ ...po, raisedPaise: 0, thisPaise: 1_000_000 })).toBeNull();
  });
  it("says how much is left and how much is already invoiced", () => {
    const m = poBalanceProblem({ ...po, raisedPaise: 400_000, thisPaise: 700_000 })!;
    expect(m).toContain("6,000.00 of");
    expect(m).toContain("is already on raised invoices");
  });
  it("a PO already used up leaves nothing, never a negative balance in the message", () => {
    const m = poBalanceProblem({ ...po, raisedPaise: 1_200_000, thisPaise: 100 })!;
    expect(m).toContain("0.00 of");
    expect(m).not.toMatch(/-\d/);
  });
  it("a sales order may fill the PO exactly; one more paisa is over", () => {
    expect(poOrdersProblem({ ...po, othersPaise: 300_000, thisPaise: 700_000 })).toBeNull();
    expect(poOrdersProblem({ ...po, othersPaise: 300_000, thisPaise: 700_001 })).toContain("more than the PO amount");
    expect(poOrdersProblem({ ...po, othersPaise: 0, thisPaise: 900_000 })).toBeNull();
  });
});

describe("the PO balance History keeps", () => {
  const po = { poNumber: "P1", poAmountPaise: 1_000_000 };
  it("after an invoice: how much of the PO is invoiced and what is left", () => {
    expect(poBalanceNote({ ...po, raisedPaise: 400_000 })).toBe("PO P1: ₹4,000.00 of ₹10,000.00 is now invoiced. ₹6,000.00 is left on it.");
    expect(poBalanceNote({ ...po, raisedPaise: 1_000_000 })).toContain("₹0.00 is left on it");
  });
  it("an overbilled PO (after an override) says by how much, never a negative amount", () => {
    const m = poBalanceNote({ ...po, raisedPaise: 1_050_000 });
    expect(m).toContain("The invoices are ₹500.00 above the PO amount.");
    expect(m).not.toMatch(/-\d/);
  });
  it("after a sales order is confirmed: the orders on the PO now come to, and what is left to order", () => {
    expect(poOrdersNote({ ...po, othersPaise: 300_000, thisPaise: 200_000 })).toBe("PO P1: the confirmed sales orders on it now come to ₹5,000.00 of the PO amount of ₹10,000.00. ₹5,000.00 is left to order.");
    const over = poOrdersNote({ ...po, othersPaise: 900_000, thisPaise: 200_000 });
    expect(over).toContain("The orders are ₹1,000.00 above the PO amount.");
    expect(over).not.toMatch(/-\d/);
  });
});


describe("the warning when the order total is not the PO amount (Issue #112)", () => {
  it("says nothing when they agree, or when no PO amount is recorded", () => {
    expect(poAmountDifference({ totalPaise: 1_298_000, poAmountPaise: 1_298_000 })).toBeNull();
    expect(poAmountDifference({ totalPaise: 1_298_000, poAmountPaise: null })).toBeNull();
    expect(poAmountDifference({ totalPaise: 1_298_000, poAmountPaise: undefined })).toBeNull();
    expect(poAmountDifference({ totalPaise: 1_298_000, poAmountPaise: 0 })).toBeNull();
  });
  it("warns, in plain words, when the order is less than the PO (the witness charge left off: 11,800 against 12,980)", () => {
    const m = poAmountDifference({ totalPaise: 1_180_000, poAmountPaise: 1_298_000 })!;
    expect(m).toContain("The order total (₹11,800.00) is ₹1,180.00 less than the PO amount (₹12,980.00).");
    expect(m).toContain("You can still save and confirm.");
  });
  it("warns when the order is more than the PO, and a single paisa counts", () => {
    expect(poAmountDifference({ totalPaise: 1_298_001, poAmountPaise: 1_298_000 })).toContain("₹0.01 more than the PO amount");
    expect(poAmountDifference({ totalPaise: 1_400_000, poAmountPaise: 1_298_000 })).toContain("₹1,020.00 more than the PO amount");
  });
  it("is only a warning: it never reads as a refusal", () => {
    const m = poAmountDifference({ totalPaise: 1_000, poAmountPaise: 2_000 })!;
    expect(m).not.toMatch(/cannot|can't|not allowed|refus/i);
    expect(m).not.toMatch(/-\d/);
  });
});
