/**
 * Approval System: the Budget form's money, IDs, versions and revisions.
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 */
import { describe, expect, it } from "vitest";
import { activeVersion, budgetBalance, budgetIdOf, compareVersions, comparisonPairs, deleteConfirmed, diffLines, nextBudgetSerial, budgetIdView, budgetRequestNo, requestNoText, cleanVendors, expenseLinesOf, incomeLinesOf, linesTotal, nextRevisionNo, revisionBase, revisionBlocker, revisionRequestNo, versionLabel, waitingRevision } from "@/lib/approvals/budget";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

const L = (name: string, amountPaise: number) => ({ name, amountPaise });
const v = (id: string, revisionNo: number | null, status: "pending" | "approved" | "rejected" | "withdrawn" | "draft") => ({ id, revisionNo, status });
const orig = (status: "pending" | "approved" | "rejected") => ({ status, requesterUserId: "me" });

describe("approvals/budget: the Budget form's money and its revisions", () => {
  eq("budget: totals add the rows; more income is a surplus, more expense a deficit (by how much), the same is balanced ₹0", () => [linesTotal([L("Sponsor", 500000), L("Stalls", 250000)]), linesTotal([]), budgetBalance(750000, 500000), budgetBalance(300000, 500000), budgetBalance(400000, 400000)], [750000, 0, { kind: "surplus", amountPaise: 250000 }, { kind: "deficit", amountPaise: 200000 }, { kind: "balanced", amountPaise: 0 }]);
  eq("budget: an older budget's four fixed income lines read back as rows (empty ones left out); new budgets keep their own rows; no expenses on old ones", () => [incomeLinesOf({ income: { sponsorshipPaise: 500000, stallPaise: null, participantsPaise: 250000, otherPaise: 0 } }), incomeLinesOf({ incomeLines: [L("Grant", 100)], income: { sponsorshipPaise: 9, stallPaise: null, participantsPaise: null, otherPaise: null } }), expenseLinesOf({}), incomeLinesOf({})], [[L("Sponsorship income", 500000), L("Participants income", 250000), L("Other income", 0)], [L("Grant", 100)], [], []]);
  eq("budget: versions read Original, Rev 1, Rev 2; a revision's number is the original's with -R1, -R2", () => [versionLabel(null), versionLabel(0), versionLabel(1), versionLabel(2), revisionRequestNo("BUD-2026-27-0004", 2)], ["Original", "Original", "Rev 1", "Rev 2", "BUD-2026-27-0004-R2"]);
  eq("budget: a budget's ID is BUD-<short year>-<number>, counted per year; a revision adds -R1, -R2; it can never look like an HR or expenditure number", () => [budgetRequestNo("2026-27", 1), budgetRequestNo("2026-27", 42), budgetRequestNo("2027-28", 1), budgetRequestNo("2099-00", 7), revisionRequestNo(budgetRequestNo("2026-27", 1), 2), /^(HR|EXP|EXB)-/.test(budgetRequestNo("2026-27", 1))], ["BUD-2627-0001", "BUD-2627-0042", "BUD-2728-0001", "BUD-9900-0007", "BUD-2627-0001-R2", false]);
  eq("budget: the ID shown: one Budget ID for every version once the budget has it (never with -R1/-R2); Pending approval while none; Not assigned after a rejection or withdrawal", () => [
    budgetIdView({ requestNo: "BUD-2627-0001", status: "approved" }), budgetIdView({ requestNo: null, status: "pending" }), budgetIdView({ requestNo: "BUD-2627-0001-R2", status: "pending" }),
    budgetIdView({ requestNo: null, status: "rejected" }), budgetIdView({ requestNo: null, status: "withdrawn" }), budgetIdView({ requestNo: "BUD-2627-0001-R1", status: "approved" }),
    budgetIdOf("BUD-2627-0001-R12"), budgetIdOf("BUD-2627-0001"),
  ], [{ text: "BUD-2627-0001", kind: "assigned" }, { text: "Pending approval", kind: "pending" }, { text: "BUD-2627-0001", kind: "assigned" }, { text: "Not assigned", kind: "none" }, { text: "Not assigned", kind: "none" }, { text: "BUD-2627-0001", kind: "assigned" },
    "BUD-2627-0001", "BUD-2627-0001"]);
  eq("budget: lists show a budget's ID that way, and any other request's number as it is", () => [requestNoText({ type: "budget", requestNo: null, status: "pending" }), requestNoText({ type: "hr", requestNo: "HR-2026-27-0001", status: "pending" }), requestNoText({ type: "hr", requestNo: null, status: "pending" })], ["Pending approval", "HR-2026-27-0001", "—"]);
  eq("budget: vendors are trimmed and blank ones dropped", () => cleanVendors(["  Sai Caterers ", "", "   ", "Pune Sound"]), ["Sai Caterers", "Pune Sound"]);
  eq("budget: the budget in force is the latest approved version; a rejected or pending revision leaves the one before in force; none while nothing is approved", () => [
    activeVersion([v("o", null, "approved")])?.id, activeVersion([v("o", null, "approved"), v("r1", 1, "approved"), v("r2", 2, "pending")])?.id,
    activeVersion([v("o", null, "approved"), v("r1", 1, "rejected")])?.id, activeVersion([v("o", null, "approved"), v("r1", 1, "approved"), v("r2", 2, "rejected"), v("r3", 3, "approved")])?.id,
    activeVersion([v("o", null, "pending")]),
  ], ["o", "r1", "o", "r3", null]);
  eq("budget: only the person who raised it can revise it, at any stage (waiting, approved, rejected, with a revision waiting)", () => [
    revisionBlocker(orig("approved"), [v("o", null, "approved")], "me"), revisionBlocker(orig("approved"), [v("o", null, "approved")], "someone-else")?.slice(0, 8),
    revisionBlocker(orig("pending"), [v("o", null, "pending")], "me"), revisionBlocker(orig("rejected"), [v("o", null, "rejected")], "me"),
    revisionBlocker(orig("approved"), [v("o", null, "approved"), v("r1", 1, "pending")], "me"),
    revisionBlocker(orig("approved"), [v("o", null, "approved"), v("r1", 1, "rejected"), v("r2", 2, "approved"), v("r3", 3, "withdrawn")], "me"),
  ], [null, "Only the", null, null, null, null]);
  eq("budget: a new revision replaces the one waiting (never the original); it starts from the latest version still standing", () => [
    waitingRevision([v("o", null, "pending")]), waitingRevision([v("o", null, "pending"), v("r1", 1, "rejected"), v("r2", 2, "pending")])?.id,
    revisionBase([v("o", null, "pending")])?.id, revisionBase([v("o", null, "approved"), v("r1", 1, "pending")])?.id,
    revisionBase([v("o", null, "approved"), v("r1", 1, "rejected")])?.id, revisionBase([v("o", null, "rejected"), v("r1", 1, "withdrawn")])?.id,
  ], [null, "r2", "o", "r1", "o", "r1"]);

  eq("budget compare: rows matched by name (any capitals or spacing): added, removed, changed, the same", () => diffLines(
    [L("Stall income", 2000000), L("Transport", 500000), L("Venue", 100)],
    [L("Sponsorship", 5000000), L(" stall  INCOME ", 3000000), L("Venue", 100)],
  ).map((c) => `${c.kind}:${c.name}:${c.beforePaise}:${c.afterPaise}`), ["added:Sponsorship:null:5000000", "changed: stall  INCOME :2000000:3000000", "unchanged:Venue:100:100", "removed:Transport:500000:null"]);
  const cmp = () => compareVersions(
    { incomeLines: [L("A", 1000)], expenseLines: [L("X", 2000)], vendorLines: [], amountPaise: 2000 },
    { incomeLines: [L("A", 1000)], expenseLines: [L("X", 2000), L("Y", 1500)], vendorLines: [L("V", 500)], amountPaise: 3500 },
  );
  eq("budget compare: the total's change, and the Surplus/Deficit before and after (vendors count as going out)", () => { const c = cmp(); return [c.total, c.balance.before, c.balance.after]; },
    [{ beforePaise: 2000, afterPaise: 3500, changePaise: 1500 }, { kind: "deficit", amountPaise: 1000 }, { kind: "deficit", amountPaise: 3000 }]);
  eq("budget compare: the comparisons offered: each revision with the one before, and from Rev 2 the original too; none without a revision",
    () => [comparisonPairs(1), comparisonPairs(2), comparisonPairs(4)], [[], [[0, 1]], [[0, 1], [1, 2], [0, 2], [2, 3], [0, 3]]]);

  eq("budget delete: the next ID is one more than the highest given or retired in the year (deleted IDs are never reused); other years and old formats are ignored", () => [
    nextBudgetSerial("2026-27", [], []), nextBudgetSerial("2026-27", ["BUD-2627-0002"], ["BUD-2627-0001"]), nextBudgetSerial("2026-27", ["BUD-2627-0001"], ["BUD-2627-0002"]),
    nextBudgetSerial("2026-27", ["BUD-2728-0009", "BUD-2026-27-0007", null, "BUD-2627-0003-R1"], []),
  ], [1, 3, 3, 4]);
  eq("budget delete: confirmed only by the exact Budget ID (or the event name when it has none)", () => [
    deleteConfirmed("BUD-2627-0002", "BUD-2627-0002", "Summit"), deleteConfirmed(" BUD-2627-0002 ", "BUD-2627-0002", "Summit"), deleteConfirmed("bud-2627-0002", "BUD-2627-0002", "Summit"),
    deleteConfirmed("BUD-2627-0001", "BUD-2627-0002", "Summit"), deleteConfirmed("Summit", null, "Summit"), deleteConfirmed("", null, "Summit"),
  ], [true, true, false, false, true, false]);
  eq("budget: the next revision is one more than the highest so far", () => [nextRevisionNo([v("o", null, "approved")]), nextRevisionNo([v("o", null, "approved"), v("r1", 1, "rejected"), v("r2", 2, "approved")])], [1, 3]);
});
