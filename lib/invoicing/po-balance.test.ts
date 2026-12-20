import { describe, expect, it } from "vitest";
import { poBalanceProblem, poOrdersProblem } from "./po-balance";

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
