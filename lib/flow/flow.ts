/**
 * The approval flow (Module 4, shared): a request to do one of the 23 actions of the approval table, a first approval, then a final
 * approval, each with a reason. Built by action key (approval_rules.key), so Quotations, Purchase, Projects and the rest all use it.
 *
 * The rules, in plain words:
 *  - A request is Waiting until the final approval is given (Approved), someone rejects it (Rejected), or the person who asked
 *    withdraws it (Cancelled). One rejection at any step ends it.
 *  - A step is done when ANY ONE choice in its cell is met (lib/org/approval-table.ts isApproved): "AGM or MD" is either one; "Admin
 *    and Accounts both" needs two different people.
 *  - Nobody approves their own request, and nobody gives both the first and the final approval of the same request.
 *  - The people and steps are copied into the request when it is raised, so editing the approval table later does not change a
 *    request already running.
 * Plain functions: safe in the browser, the server and the tests.
 */
import { isApproved, parseToken, resolveApprovers, type Directory } from "@/lib/org/approval-table";

export type FlowStatus = "WAITING" | "APPROVED" | "REJECTED" | "CANCELLED";
export type FlowStage = "FIRST" | "FINAL";

export const FLOW_STATUS_LABEL: Record<FlowStatus, string> = { WAITING: "Waiting", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled" };
export const FLOW_STAGE_LABEL: Record<FlowStage, string> = { FIRST: "First approval", FINAL: "Final approval" };

export interface FlowState {
  status: FlowStatus;
  stage: FlowStage;
  firstTokens: readonly string[];
  finalTokens: readonly string[];
  requestedBy: string;
  deptCode: string | null;
}

export interface FlowStepRow {
  stage: string;
  action: string;
  userId: string | null;
}

/** The people who approved at one stage so far. */
export const approvedAt = (steps: readonly FlowStepRow[], stage: FlowStage): string[] =>
  steps.filter((s) => s.action === "APPROVE" && s.stage === stage && s.userId).map((s) => s.userId as string);

/** Where a new request starts: the first approval, or straight to the final one when the table has no first approver for the action. */
export const startStage = (firstTokens: readonly string[]): FlowStage => (firstTokens.length ? "FIRST" : "FINAL");

/** The tokens waiting to be satisfied at the request's current stage. */
export const tokensOf = (s: Pick<FlowState, "stage" | "firstTokens" | "finalTokens">): readonly string[] => (s.stage === "FIRST" ? s.firstTokens : s.finalTokens);

export type MayDecide = { ok: true } | { ok: false; message: string };

/** May this person approve or reject the request now? */
export function mayDecide(s: FlowState, steps: readonly FlowStepRow[], userId: string, dir: Directory): MayDecide {
  if (s.status !== "WAITING") return { ok: false, message: `This request is already ${FLOW_STATUS_LABEL[s.status].toLowerCase()}.` };
  if (s.requestedBy === userId) return { ok: false, message: "You cannot approve or reject your own request." };
  const mine = resolveApprovers(tokensOf(s), { deptCode: s.deptCode }, dir).userIds.includes(userId);
  if (!mine) return { ok: false, message: `This request is waiting for the ${s.stage === "FIRST" ? "first" : "final"} approval, and it is not asked of you.` };
  if (approvedAt(steps, s.stage).includes(userId)) return { ok: false, message: "You have already approved this step. It is waiting for someone else." };
  if (s.stage === "FINAL" && approvedAt(steps, "FIRST").includes(userId)) {
    return { ok: false, message: "You gave the first approval. The final approval must come from someone else." };
  }
  return { ok: true };
}

/** After one more approval: where does the request stand? */
export function afterApproval(s: FlowState, steps: readonly FlowStepRow[], dir: Directory): { status: FlowStatus; stage: FlowStage } {
  if (s.stage === "FIRST") {
    if (!isApproved(s.firstTokens, approvedAt(steps, "FIRST"), { deptCode: s.deptCode }, dir)) return { status: "WAITING", stage: "FIRST" };
    return s.finalTokens.length ? { status: "WAITING", stage: "FINAL" } : { status: "APPROVED", stage: "FINAL" };
  }
  return isApproved(s.finalTokens, approvedAt(steps, "FINAL"), { deptCode: s.deptCode }, dir) ? { status: "APPROVED", stage: "FINAL" } : { status: "WAITING", stage: "FINAL" };
}

/** Everyone who can decide the request right now (for "waiting for ..." and the bell). */
export function deciders(s: FlowState, steps: readonly FlowStepRow[], dir: Directory): string[] {
  if (s.status !== "WAITING") return [];
  return resolveApprovers(tokensOf(s), { deptCode: s.deptCode }, dir).userIds.filter((id) => mayDecide(s, steps, id, dir).ok);
}

/**
 * Tokens of a step that point at nobody (so raising is refused with a clear message, not left waiting for ever). Any ONE choice in a
 * cell is enough ("the AGM alone, or Admin and Accounts both"), so a request is refused only when no choice can be met by anyone;
 * one choice with nobody behind it is not a reason to refuse when another choice has people (issue #37).
 */
export const nobodyAtStart = (firstTokens: readonly string[], finalTokens: readonly string[], deptCode: string | null, dir: Directory): string[] => {
  const t = startStage(firstTokens) === "FIRST" ? firstTokens : finalTokens;
  const someChoiceCanBeMet = t.some((token) => {
    const one = resolveApprovers([token], { deptCode }, dir);
    return one.userIds.length > 0 && one.nobody.length === 0;
  });
  return someChoiceCanBeMet ? [] : resolveApprovers(t, { deptCode }, dir).nobody;
};

/**
 * The people the approval table lets ASK for an action (its "asked by" column: an authority level, or a department). When the action
 * belongs to a department, the ones who work in that department come first, so the right head is told; if none do, all of them.
 */
export function askerIds(tokens: readonly string[], dir: Directory, deptCode: string | null): string[] {
  const all = new Set<string>();
  for (const t of tokens) {
    const p = parseToken(t);
    if (p?.kind === "level") for (const id of dir.levelHolders.get(p.n) ?? []) all.add(id);
    else if (p?.kind === "dept") for (const id of dir.members.get(p.code) ?? []) all.add(id);
  }
  if (!deptCode) return [...all];
  const mine = new Set([...(dir.heads.get(deptCode) ?? []), ...(dir.assistants.get(deptCode) ?? []), ...(dir.members.get(deptCode) ?? [])]);
  const near = [...all].filter((id) => mine.has(id));
  return near.length ? near : [...all];
}

/** What a decision is called in the history. */
export const ACTION_LABEL: Record<string, string> = { RAISE: "Asked for approval", APPROVE: "Approved", REJECT: "Rejected", CANCEL: "Withdrawn" };
