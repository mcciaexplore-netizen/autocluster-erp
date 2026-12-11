/**
 * Approval System: the 10,000 rule, who approves (routing), escalation, decisions and request numbers.
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 */
import { describe, expect, it } from "vitest";
import {
  commentRequired, decisionMode, escalationApprover, MODE_WORDS, formFor, formatRequestNo, planProblemMessage, planSteps, STATUS_LABEL, wrongFormMessage,
  type RuleLike,
} from "@/lib/approvals/calc";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

describe("approvals/calc: the 10,000 rule. Exactly 10,000 is \"large\"", () => {
  eq("threshold: 9,999.99 is small, 10,000.00 is large", () => [formFor(999_999, 1_000_000), formFor(1_000_000, 1_000_000)], ["small", "large"]);
  eq("wrong form: small form with 10,000", () => wrongFormMessage("small", 1_000_000, 1_000_000), "Amounts of ₹10,000 and above must be submitted through DG Expenditure Approval.");
  eq("wrong form: large form with 9,999", () => wrongFormMessage("large", 999_900, 1_000_000), "Amounts below ₹10,000 must be submitted through the Expenses form.");
  eq("wrong form: nothing to say when it fits or is empty", () => [wrongFormMessage("small", 999_900, 1_000_000), wrongFormMessage("large", 1_000_000, 1_000_000), wrongFormMessage("small", null, 1_000_000)], [null, null, null]);
  eq("wrong form: a zero or negative amount says so, instead of passing the form", () => [wrongFormMessage("small", 0, 1_000_000), wrongFormMessage("large", -500, 1_000_000)], ["Please enter a valid amount greater than ₹0.", "Please enter a valid amount greater than ₹0."]);
});

describe("approvals/calc: who approves. A rule with nobody named is skipped; nobody approves their own request", () => {
  const rule = (stepNo: number, label: string, ids: string[], extra: Partial<RuleLike> = {}): RuleLike => ({ stepNo, stepLabel: label, minAmountPaise: 0, maxAmountPaise: null, approverUserIds: ids, active: true, ...extra });
  eq("routing: an empty Reviewer step is skipped, so the DG is the only approver", () => planSteps([rule(1, "Reviewer", []), rule(2, "Director General", ["dg"])], "req", 100),
    { steps: [{ stepNo: 1, stepLabel: "Director General", approverUserId: "dg" }], problem: null });
  eq("routing: two named steps run in order and are renumbered", () => planSteps([rule(2, "Director General", ["dg"]), rule(1, "Reviewer", ["rev"])], "req", 100).steps.map((s) => [s.stepNo, s.approverUserId]), [[1, "rev"], [2, "dg"]]);
  eq("routing: nothing named anywhere", () => planSteps([rule(1, "Reviewer", []), rule(2, "Director General", [])], "req", 100), { steps: [], problem: "no-approver" });
  eq("routing: no rules at all", () => planSteps([], "req", 100).problem, "no-approver");
  eq("routing: the requester is never their own approver, the next person named is used", () => planSteps([rule(1, "Reviewer", ["req", "other"])], "req", 100).steps[0].approverUserId, "other");
  eq("routing: a step only the requester could do is dropped, the rest stay", () => planSteps([rule(1, "Reviewer", ["req"]), rule(2, "Director General", ["dg"])], "req", 100).steps.map((s) => s.approverUserId), ["dg"]);
  eq("routing: the requester being the only approver cannot be routed", () => planSteps([rule(1, "Director General", ["req"])], "req", 100), { steps: [], problem: "only-self" });
  eq("routing: inactive rules are ignored", () => planSteps([rule(1, "Reviewer", ["a"], { active: false })], "req", 100).problem, "no-approver");
  eq("routing: amount bands, min inclusive and max exclusive", () => [
    planSteps([rule(1, "Small", ["a"], { maxAmountPaise: 1_000_000 })], "r", 999_999).problem,
    planSteps([rule(1, "Small", ["a"], { maxAmountPaise: 1_000_000 })], "r", 1_000_000).problem,
    planSteps([rule(1, "Large", ["a"], { minAmountPaise: 1_000_000 })], "r", 1_000_000).problem,
  ], [null, "no-approver", null]);

  // When the first approver raises a request himself, the Director General decides it; the same person never holds two steps.
  const dgEsc = { approverUserId: "dg", stepLabel: "Director General" };
  eq("routing: the first approver raising a small request goes to the DG, not refused", () => planSteps([rule(1, "Reviewer", ["shrotri"])], "shrotri", 100, dgEsc),
    { steps: [{ stepNo: 1, stepLabel: "Director General", approverUserId: "dg" }], problem: null });
  eq("routing: without a DG to hand it to, the first approver's own small request is still refused", () => planSteps([rule(1, "Reviewer", ["shrotri"])], "shrotri", 100).problem, "only-self");
  eq("routing: the first approver raising a large request has the DG only (step 1 of 1)", () => planSteps([rule(1, "Reviewer", ["shrotri"]), rule(2, "Director General", ["dg"])], "shrotri", 2_000_000, dgEsc).steps.map((s) => [s.stepNo, s.approverUserId]), [[1, "dg"]]);
  eq("routing: the DG being the one who raised it is not handed to themselves, and the reason names it", () => [planSteps([rule(1, "Reviewer", ["dg"])], "dg", 100, dgEsc).problem, planProblemMessage("requester-is-dg").startsWith("You are the final approver and also the requester")], ["requester-is-dg", true]);
  eq("routing: a first approver on their own, with a DG who is somebody else named, is handed on; with nobody to hand to it stays only-self", () => [planSteps([rule(1, "Reviewer", ["shrotri"])], "shrotri", 100, dgEsc).problem, planSteps([rule(1, "Reviewer", ["shrotri"])], "shrotri", 100).problem], [null, "only-self"]);
  eq("routing: nobody named still says so, the DG is not invented", () => planSteps([rule(1, "Reviewer", [])], "shrotri", 100, dgEsc).problem, "no-approver");
  eq("routing: with several people named, a level prefers someone not already deciding an earlier one", () => planSteps([rule(1, "Spending approver", ["a"]), rule(2, "Final approver", ["a", "b"])], "req", 100).steps.map((s) => s.approverUserId), ["a", "b"]);
  eq("routing: the same person on two steps is refused", () => planSteps([rule(1, "Reviewer", ["a"]), rule(2, "Director General", ["a"])], "req", 100).problem, "same-approver");
  eq("routing: two different people on two steps are fine", () => planSteps([rule(1, "Reviewer", ["a"]), rule(2, "Director General", ["b"])], "req", 100).problem, null);
  const typed = (requestType: string, r: RuleLike) => ({ ...r, requestType });
  eq("escalation: the DG is the last staffed step of the large expenditure rules", () => escalationApprover([typed("hr", rule(2, "Director General", ["hrdg"])), typed("expenditure_large", rule(1, "Reviewer", ["shrotri"])), typed("expenditure_large", rule(2, "Director General", ["dg"]))]), { approverUserId: "dg", stepLabel: "Director General" });
  eq("escalation: with no large expenditure DG the HR one is used, and with none at all there is none", () => [escalationApprover([typed("hr", rule(2, "Director General", ["hrdg"]))])?.approverUserId, escalationApprover([typed("expenditure_large", rule(1, "Reviewer", ["a"]))])], ["hrdg", null]);
});

describe("approvals/calc: decisions, utilisation, numbers", () => {
  eq("comment: needed to reject and to return, never to approve", () => [commentRequired("reject"), commentRequired("return"), commentRequired("approve")], [true, true, false]);
  eq("status: a returned request has a label", () => STATUS_LABEL.returned, "Returned");
  eq("decisions: a step before the last recommends to the next approver, the last of several decides finally, a lone step just approves", () => [decisionMode(1, 2), decisionMode(2, 2), decisionMode(1, 1), decisionMode(1, 3), decisionMode(3, 3)], ["recommend", "final", "single", "recommend", "final"]);
  eq("decisions: the buttons say what they do", () => [MODE_WORDS.recommend.approve, MODE_WORDS.final.approve, MODE_WORDS.final.reject, MODE_WORDS.single.approve, MODE_WORDS.single.reject], ["Recommend to DG", "Final approve", "Final reject", "Approve", "Reject"]);
  eq("request number", () => [formatRequestNo("HR", "2026-27", 1), formatRequestNo("EXB", "2026-27", 123), formatRequestNo("EXP", "2027-28", 12345)], ["HR-2026-27-0001", "EXB-2026-27-0123", "EXP-2027-28-12345"]);
});
