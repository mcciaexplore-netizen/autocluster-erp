/**
 * The module's money and routing rules as plain functions: no database, no server-only imports, so the forms (live budget boxes,
 * the "wrong form" message) and the server run exactly the same code. All amounts are integer paise.
 */
import { formatINR } from "./format";

export type ExpenditureForm = "large" | "small";

/** An expenditure of exactly the threshold counts as "large": 10,000 and above goes to the DG, 9,999.99 and below does not. */
export const formFor = (amountPaise: number, thresholdPaise: number): ExpenditureForm => (amountPaise >= thresholdPaise ? "large" : "small");

/** The message for an amount typed into the wrong expenditure form, or null when it belongs. The page adds the link to the other form. */
export function wrongFormMessage(form: ExpenditureForm, amountPaise: number | null, thresholdPaise: number): string | null {
  if (amountPaise == null) return null;
  if (amountPaise <= 0) return "Please enter a valid amount greater than ₹0.";
  const limit = formatINR(thresholdPaise, { symbol: true }).replace(/\.00$/, "");
  if (form === "small" && amountPaise >= thresholdPaise) return `Amounts of ${limit} and above must be submitted through DG Expenditure Approval.`;
  if (form === "large" && amountPaise < thresholdPaise) return `Amounts below ${limit} must be submitted through the Expenses form.`;
  return null;
}

/* ---------------------------------------------------------------- approver steps */

export type RuleLike = {
  stepNo: number;
  stepLabel: string;
  minAmountPaise: number;
  maxAmountPaise: number | null;
  approverUserIds: readonly string[];
  active: boolean;
};
type PlannedStep = { stepNo: number; stepLabel: string; approverUserId: string };
type StepPlanProblem = "no-approver" | "only-self" | "same-approver" | "requester-is-dg";
export type StepPlan = { steps: PlannedStep[]; problem: null } | { steps: []; problem: StepPlanProblem };

/** Who decides a request when the person who would normally approve it is the one who raised it: the Director General. */
export type Escalation = { approverUserId: string; stepLabel: string };

/**
 * The Director General for the escalation above: the person on the last staffed step of the expenditure rules (or, with none, the HR
 * rules). Null when nobody is named there.
 */
export function escalationApprover(rules: readonly (RuleLike & { requestType: string })[]): Escalation | null {
  for (const type of ["expenditure_large", "hr"]) {
    const last = rules.filter((r) => r.requestType === type && r.active && r.stepNo > 1 && r.approverUserIds.length > 0).sort((a, b) => b.stepNo - a.stepNo)[0];
    if (last) return { approverUserId: last.approverUserIds[0], stepLabel: last.stepLabel };
  }
  return null;
}

/**
 * Turns a request type's routing rules into the steps this request will go through, in order.
 * - A rule applies when its amount band holds the amount (min inclusive, max exclusive, no max means no upper bound).
 * - A rule with nobody named is skipped, so leaving "Reviewer" empty makes the DG the only approver.
 * - A step goes to the first person named who is not the requester: nobody approves their own request, and a step that can
 *   only be done by the requester is dropped. When that leaves nothing (the first approver raising their own request), the
 *   Director General decides it instead. If there is still nothing, the request cannot be routed, and the reason says why.
 * - Two steps held by the same person are refused: the first approver and the Director General must be different people.
 */
export function planSteps(rules: readonly RuleLike[], requesterUserId: string, amountPaise: number, escalation: Escalation | null = null): StepPlan {
  const applicable = rules
    .filter((r) => r.active && amountPaise >= r.minAmountPaise && (r.maxAmountPaise == null || amountPaise < r.maxAmountPaise))
    .sort((a, b) => a.stepNo - b.stepNo);
  const staffed = applicable.filter((r) => r.approverUserIds.length > 0);
  if (staffed.length === 0) return { steps: [], problem: "no-approver" };
  const steps: PlannedStep[] = [];
  let droppedForRequester = false;
  for (const r of staffed) {
    // ERPOne: several people can be named at a level, so someone not already deciding an earlier step is preferred.
    const approver = r.approverUserIds.find((id) => id !== requesterUserId && !steps.some((st) => st.approverUserId === id)) ?? r.approverUserIds.find((id) => id !== requesterUserId);
    if (approver) steps.push({ stepNo: steps.length + 1, stepLabel: r.stepLabel, approverUserId: approver });
    else droppedForRequester = true;
  }
  if (steps.length === 0 && droppedForRequester && escalation && escalation.approverUserId !== requesterUserId) {
    steps.push({ stepNo: 1, stepLabel: escalation.stepLabel, approverUserId: escalation.approverUserId });
  }
  if (steps.length === 0) {
    // The Director General raised it themselves and there is nobody else to hand it to (the hand-over above refuses to give it back to them).
    if (droppedForRequester && escalation && escalation.approverUserId === requesterUserId) return { steps: [], problem: "requester-is-dg" };
    return { steps: [], problem: "only-self" };
  }
  if (new Set(steps.map((s) => s.approverUserId)).size !== steps.length) return { steps: [], problem: "same-approver" };
  return { steps, problem: null };
}

export const planProblemMessage = (p: StepPlanProblem): string =>
  p === "no-approver"
    ? "Nobody can approve this kind of request yet. Ask an admin to give someone the HR approver, Spending approver or Final approver permission (Settings > Roles), or to set the approval levels in Settings > Approvals."
    : p === "requester-is-dg"
      ? "You are the final approver and also the requester, so this request cannot be routed: nobody else can give the final decision. Ask an admin to name another final approver."
    : p === "only-self"
      ? "You are the only approver of this kind of request, and nobody can approve their own request. Ask an admin to give the Final approver permission to someone else."
      : "The same person would approve this request twice. Ask an admin to check the approval levels in Settings > Approvals.";

/* ---------------------------------------------------------------- decisions */

/** Whether the approver must write a comment: to reject or to return a request for corrections, never to approve it. */
export function commentRequired(action: "approve" | "reject" | "return"): boolean {
  return action !== "approve";
}

/* ---------------------------------------------------------------- request numbers */

/** "EXP", "2026-27", 1 -> "EXP-2026-27-0001". The counter restarts every financial year. */
export const formatRequestNo = (prefix: string, financialYear: string, n: number) => `${prefix}-${financialYear}-${String(n).padStart(4, "0")}`;

/* ---------------------------------------------------------------- labels */

export const TYPE_LABEL = { hr: "HR request", expenditure_large: "Expenditure request", expenditure_small: "Expense request", budget: "Budget approval" } as const;
export const STATUS_LABEL = { draft: "Draft", pending: "Pending", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn", returned: "Returned", historical: "Historical" } as const;

/* ---------------------------------------------------------------- what "approve" means at a step */

export type DecisionMode = "recommend" | "final" | "single";
/**
 * A decision before the last step is a recommendation to the next approver ("Recommend to DG"); the last of several steps is the final
 * decision; a request with one step simply gets approved. The same call is made on the server either way: only the wording differs.
 */
export const decisionMode = (currentStep: number, totalSteps: number): DecisionMode => (currentStep < totalSteps ? "recommend" : totalSteps > 1 ? "final" : "single");
export const MODE_WORDS: Record<DecisionMode, { approve: string; reject: string; done: string }> = {
  recommend: { approve: "Recommend to DG", reject: "Reject", done: "Recommended to the DG" },
  final: { approve: "Final approve", reject: "Final reject", done: "Request approved" },
  single: { approve: "Approve", reject: "Reject", done: "Request approved" },
};
