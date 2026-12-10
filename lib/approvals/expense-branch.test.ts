/**
 * Approval System: the Branch answer of Administrative Expenses.
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 * (The original's "expense branch: All Approvals shows the Branch column and filter" assertion tests the screens module and lives in screens.test.ts.)
 */
import { describe, expect, it } from "vitest";
import * as XB from "@/lib/approvals/expense-branch";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

describe("approvals/expense-branch", () => {
  eq("expense branch: asked only for Administrative Expenses (any case or spacing)", () => [
    XB.needsBranch("Administrative Expenses"), XB.needsBranch("  administrative   EXPENSES "), XB.needsBranch("Event Expenses"), XB.needsBranch("Administrative"), XB.needsBranch(""), XB.needsBranch(null),
  ], [true, true, false, false, false, false]);
  eq("expense branch: kept with the answers by name and id, and split back out of them", () => [
    XB.branchAnswer({ id: "b1", name: "Pune" }),
    XB.splitBranch([{ key: "c_1a2b3c4d", label: "PO", value: "42" }, XB.branchAnswer({ id: "b1", name: "Pune" })]),
    XB.splitBranch([{ key: "c_1a2b3c4d", label: "PO", value: "42" }]), XB.splitBranch(null),
  ], [
    { key: "branch", label: "Branch", value: "Pune", ref: "b1" },
    { branch: { id: "b1", name: "Pune" }, rest: [{ key: "c_1a2b3c4d", label: "PO", value: "42" }] },
    { branch: null, rest: [{ key: "c_1a2b3c4d", label: "PO", value: "42" }] }, { branch: null, rest: [] },
  ]);
});
