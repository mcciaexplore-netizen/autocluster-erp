/**
 * Rules for an approval workflow (pure: used by the writer, the editor screens and the tests).
 *
 * A workflow is an ordered list of steps (pa_workflow_stages). Four are TYPED and keep their original
 * meaning: AUTHORITY (the authority chosen on the form recommends), RECEIVE, VERIFY and PAYMENT (the
 * original Finance steps). Any number of extra APPROVAL levels sit between them. The rules below keep
 * every workflow a valid version of the original pipeline:
 *
 *  - AUTHORITY is required and comes first (the original always starts with the authority's recommendation).
 *  - The typed steps keep the order AUTHORITY < RECEIVE < VERIFY < PAYMENT, at most one of each.
 *  - PAYMENT, when there is one, is last. APPROVAL levels sit after AUTHORITY and before PAYMENT.
 *  - A Payment Advice, Cash Voucher or Reimbursement workflow needs all of RECEIVE, VERIFY and PAYMENT
 *    (a request that can never be paid would be stuck). Change REQUIRED_FINANCE_KINDS to relax this.
 *  - A Refund workflow may only contain AUTHORITY and APPROVAL steps (refunds have no Finance steps).
 *  - Names are required (and unique within the workflow); an APPROVAL level names who approves.
 *  - At least one step is active. Typed steps can be renamed but, being required, cannot be switched off,
 *    removed or moved; only APPROVAL levels can.
 */
import type { StagePlanItem } from "../../db/schema-payadv";
import { MAX_APPROVAL_LEVELS, TYPED_STAGE_KINDS, isStageKind, isTypedStageKind, type StageKind, type TypedStageKind } from "./pipeline";
import { isPaRequestType } from "./permissions";

export const APPROVER_MODES = ["USER", "ROLE", "REPORTING_MANAGER", "DEPARTMENT_HEAD"] as const;
export type ApproverMode = (typeof APPROVER_MODES)[number];
export const isApproverMode = (v: unknown): v is ApproverMode => typeof v === "string" && (APPROVER_MODES as readonly string[]).includes(v);

/** The request types that go through the Finance steps. */
export const FINANCE_REQUEST_TYPES = ["PAYMENT_ADVICE", "CASH_VOUCHER", "REIMBURSEMENT"] as const;
export const isFinanceRequestType = (v: string) => (FINANCE_REQUEST_TYPES as readonly string[]).includes(v);

/** The typed steps a Finance-type workflow must contain (and keep switched on). */
export const REQUIRED_FINANCE_KINDS: readonly TypedStageKind[] = ["RECEIVE", "VERIFY", "PAYMENT"];

export const MAX_STAGE_NAME = 60;
/** Typed steps plus the largest number of extra levels. */
export const MAX_WORKFLOW_STAGES = MAX_APPROVAL_LEVELS + TYPED_STAGE_KINDS.length;

/** A step as it is edited (the stage row, without its id/position bookkeeping). */
export interface StageDraft {
  id?: string;
  kind: string;
  name: string;
  isActive: boolean;
  approverMode?: string | null;
  approverMemberId?: string | null;
  approverRoleId?: string | null;
  alternateMemberId?: string | null;
}

export interface WorkflowIssue {
  /** Index in the list that was checked; null for a problem with the workflow as a whole. */
  index: number | null;
  message: string;
}

export const APPROVER_MODE_LABELS: Record<ApproverMode, string> = {
  USER: "A specific person",
  ROLE: "Anyone with a role",
  REPORTING_MANAGER: "The submitter's reporting manager",
  DEPARTMENT_HEAD: "The head of the submitter's department",
};

export const STAGE_KIND_LABELS: Record<StageKind, string> = {
  AUTHORITY: "Recommending Authority",
  RECEIVE: "Finance: Received & In Process",
  VERIFY: "Finance: Verified",
  PAYMENT: "Finance: Payment",
  APPROVAL: "Approval level",
};

/** Plain-language explanation of what each kind of step means. */
export const STAGE_KIND_HELP: Record<StageKind, string> = {
  AUTHORITY: "The authority picked on the request form recommends it, sends it back or rejects it. Always the first step.",
  RECEIVE: "Finance marks the request Received & In Process.",
  VERIFY: "Finance checks the request and marks it Verified.",
  PAYMENT: "Finance pays it: NEFT payments are recorded one by one, a Cash Voucher is marked paid. Always the last step.",
  APPROVAL: "An extra level you add. The people you choose approve it, send it back or reject it.",
};

export const normalizeStageName = (name: string) => name.trim().replace(/\s+/g, " ");

const approverProblem = (s: StageDraft): string | null => {
  const mode = s.approverMode;
  if (!isApproverMode(mode)) return "Please choose who approves at this level.";
  if (mode === "USER" && !s.approverMemberId) return "Please choose the person who approves at this level.";
  if (mode === "ROLE" && !s.approverRoleId) return "Please choose the role whose people approve at this level.";
  if (s.alternateMemberId && mode === "USER" && s.alternateMemberId === s.approverMemberId) return "The alternate must be a different person from the approver.";
  return null;
};

/**
 * Everything wrong with this ordered list of steps (the whole list, switched-off steps included). An
 * empty result means the workflow is valid. `requestType` is one of PAYMENT_ADVICE, CASH_VOUCHER,
 * REIMBURSEMENT, REFUND.
 */
export function validateWorkflowStages(requestType: string, stages: readonly StageDraft[]): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const add = (index: number | null, message: string) => issues.push({ index, message });

  if (!isPaRequestType(requestType)) add(null, "This request type is not known.");
  if (stages.length === 0) {
    add(null, "A workflow needs at least one step.");
    return issues;
  }
  if (stages.length > MAX_WORKFLOW_STAGES) add(null, `A workflow can have at most ${MAX_WORKFLOW_STAGES} steps.`);
  if (!stages.some((s) => s.isActive)) add(null, "At least one step must be switched on.");

  const finance = isFinanceRequestType(requestType);
  const seenNames = new Map<string, number>();
  const kindIndex = new Map<TypedStageKind, number>();
  let approvals = 0;

  stages.forEach((s, i) => {
    const name = normalizeStageName(s.name ?? "");
    if (!name) add(i, "Every step needs a name.");
    else if (name.length > MAX_STAGE_NAME) add(i, `Keep a step's name under ${MAX_STAGE_NAME} characters.`);
    else {
      const key = name.toLowerCase();
      if (seenNames.has(key)) add(i, `Two steps are called "${name}". Give each step its own name.`);
      seenNames.set(key, i);
    }

    if (!isStageKind(s.kind)) {
      add(i, "This kind of step is not known.");
      return;
    }
    if (s.kind === "APPROVAL") {
      if (s.isActive) approvals += 1;
      const p = approverProblem(s);
      if (p) add(i, p);
      return;
    }
    if (kindIndex.has(s.kind)) {
      add(i, `A workflow can have only one "${STAGE_KIND_LABELS[s.kind]}" step.`);
      return;
    }
    kindIndex.set(s.kind, i);
    if (!finance && s.kind !== "AUTHORITY") add(i, "A refund goes through the Recommending Authority and any approval levels you add. It has no Finance steps.");
  });

  if (approvals > MAX_APPROVAL_LEVELS) add(null, `A workflow can have at most ${MAX_APPROVAL_LEVELS} approval levels.`);

  const authority = kindIndex.get("AUTHORITY");
  if (authority === undefined) add(null, "The Recommending Authority step is required. Every request starts with it.");
  else {
    if (!stages[authority].isActive) add(authority, "The Recommending Authority step can't be switched off.");
    if (authority !== 0) add(authority, "The Recommending Authority step must come first.");
  }

  // The typed steps keep their relative order, and PAYMENT is last.
  let last = -1;
  for (const kind of TYPED_STAGE_KINDS) {
    const at = kindIndex.get(kind);
    if (at === undefined) continue;
    if (at < last) add(at, `"${STAGE_KIND_LABELS[kind]}" must come after the steps before it (Recommending Authority, Received, Verified, Payment, in that order).`);
    last = Math.max(last, at);
  }
  const payment = kindIndex.get("PAYMENT");
  if (payment !== undefined && payment !== stages.length - 1) add(payment, "The Payment step must be the last step.");

  if (finance) {
    for (const kind of REQUIRED_FINANCE_KINDS) {
      const at = kindIndex.get(kind);
      if (at === undefined) add(null, `The "${STAGE_KIND_LABELS[kind]}" step is required for this kind of request.`);
      else if (!stages[at].isActive) add(at, `The "${STAGE_KIND_LABELS[kind]}" step can't be switched off.`);
    }
  }
  return issues;
}

export class WorkflowValidationError extends Error {
  constructor(readonly issues: WorkflowIssue[]) {
    super(issues[0]?.message ?? "This workflow is not valid.");
    this.name = "WorkflowValidationError";
  }
}

export function assertValidWorkflowStages(requestType: string, stages: readonly StageDraft[]): void {
  const issues = validateWorkflowStages(requestType, stages);
  if (issues.length) throw new WorkflowValidationError(issues);
}

/** What may be done to one step of a (valid) workflow: used to enable and explain the buttons. */
export interface StageRules {
  canRename: boolean;
  canDeactivate: boolean;
  canRemove: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Why a typed step is fixed, in plain words; null for approval levels. */
  fixedBecause: string | null;
}

export function moveStage<T>(list: readonly T[], index: number, direction: "up" | "down"): T[] {
  const to = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const copy = [...list];
  [copy[index], copy[to]] = [copy[to], copy[index]];
  return copy;
}

const ok = (requestType: string, list: readonly StageDraft[]) => validateWorkflowStages(requestType, list).length === 0;

export function stageRules(requestType: string, stages: readonly StageDraft[], index: number): StageRules {
  const s = stages[index];
  const typed = isTypedStageKind(s.kind);
  return {
    canRename: true,
    canDeactivate: s.isActive && ok(requestType, stages.map((x, i) => (i === index ? { ...x, isActive: false } : x))),
    canRemove: ok(requestType, stages.filter((_, i) => i !== index)),
    canMoveUp: !typed && ok(requestType, moveStage(stages, index, "up")) && index > 0,
    canMoveDown: !typed && ok(requestType, moveStage(stages, index, "down")) && index < stages.length - 1,
    fixedBecause: typed ? (s.kind === "AUTHORITY" ? "Every request starts with the authority's recommendation." : "This is one of Finance's original steps. Requests cannot be paid without it.") : null,
  };
}

/** Where a new approval level goes by default: before the Payment step, otherwise at the end. */
export function defaultApprovalIndex(stages: readonly StageDraft[]): number {
  const payment = stages.findIndex((s) => s.kind === "PAYMENT");
  return payment === -1 ? stages.length : payment;
}

/** A stage row as stored: the draft plus its id and position. */
export interface PlanSourceStage extends StageDraft {
  id: string;
  position: number;
}

/**
 * The plan copied onto a request when it is submitted: only the steps that are switched on, in order,
 * positions renumbered 1..n. Approver details are kept for APPROVAL levels only.
 */
export function buildStagePlan(stages: readonly PlanSourceStage[]): StagePlanItem[] {
  return [...stages]
    .sort((a, b) => a.position - b.position)
    .filter((s) => s.isActive)
    .map((s, i): StagePlanItem => {
      const kind = s.kind as StageKind;
      const item: StagePlanItem = { id: s.id, position: i + 1, kind, name: normalizeStageName(s.name) };
      if (kind === "APPROVAL") {
        item.approverMode = isApproverMode(s.approverMode) ? s.approverMode : null;
        item.approverMemberId = s.approverMemberId ?? null;
        item.approverRoleId = s.approverRoleId ?? null;
        item.alternateMemberId = s.alternateMemberId ?? null;
      }
      return item;
    });
}

/** The approver fields as stored for a step: only an APPROVAL level has them, and only the ones its mode uses. */
export function approverFieldsFor(s: Pick<StageDraft, "kind" | "approverMode" | "approverMemberId" | "approverRoleId" | "alternateMemberId">) {
  if (s.kind !== "APPROVAL" || !isApproverMode(s.approverMode)) {
    return { approverMode: null, approverMemberId: null, approverRoleId: null, alternateMemberId: null };
  }
  return {
    approverMode: s.approverMode,
    approverMemberId: s.approverMode === "USER" ? (s.approverMemberId ?? null) : null,
    approverRoleId: s.approverMode === "ROLE" ? (s.approverRoleId ?? null) : null,
    alternateMemberId: s.alternateMemberId ?? null,
  };
}
