import { describe, expect, it } from "vitest";
import { DEFAULT_STAGES } from "./defaults";
import { PA_REQUEST_TYPES } from "./permissions";
import {
  APPROVER_MODES,
  MAX_STAGE_NAME,
  assertValidWorkflowStages,
  buildStagePlan,
  approverFieldsFor,
  defaultApprovalIndex,
  moveStage,
  stageRules,
  validateWorkflowStages,
  WorkflowValidationError,
  type PlanSourceStage,
  type StageDraft,
} from "./workflow";

const draft = (kind: string, name: string, over: Partial<StageDraft> = {}): StageDraft => ({ kind, name, isActive: true, ...over });
const level = (name: string, over: Partial<StageDraft> = {}): StageDraft => draft("APPROVAL", name, { approverMode: "REPORTING_MANAGER", ...over });
const standard = (): StageDraft[] => DEFAULT_STAGES.PAYMENT_ADVICE.map((s) => draft(s.kind, s.name));
const messages = (type: string, list: StageDraft[]) => validateWorkflowStages(type, list).map((i) => i.message);

describe("the default workflows are valid", () => {
  it.each(PA_REQUEST_TYPES)("%s", (type) => {
    expect(validateWorkflowStages(type, DEFAULT_STAGES[type].map((s) => draft(s.kind, s.name)))).toEqual([]);
  });
});

describe("typed steps", () => {
  it("require the Recommending Authority, first", () => {
    expect(messages("PAYMENT_ADVICE", standard().slice(1))).toContain("The Recommending Authority step is required. Every request starts with it.");
    const moved = [standard()[1], standard()[0], ...standard().slice(2)];
    expect(messages("PAYMENT_ADVICE", moved).join("|")).toMatch(/must come first/);
  });

  it("can't be switched off", () => {
    const list = standard();
    list[0].isActive = false;
    expect(messages("PAYMENT_ADVICE", list)).toContain("The Recommending Authority step can't be switched off.");
    const list2 = standard();
    list2[2].isActive = false;
    expect(messages("PAYMENT_ADVICE", list2).join("|")).toMatch(/can't be switched off/);
  });

  it("keep the order Authority < Received < Verified < Payment", () => {
    const [a, r, v, p] = standard();
    expect(messages("PAYMENT_ADVICE", [a, v, r, p]).join("|")).toMatch(/must come after the steps before it/);
    expect(validateWorkflowStages("PAYMENT_ADVICE", [a, r, v, p])).toEqual([]);
  });

  it("allow at most one of each", () => {
    expect(messages("PAYMENT_ADVICE", [...standard().slice(0, 3), draft("VERIFY", "Verified again"), standard()[3]]).join("|")).toMatch(/only one/);
    expect(messages("PAYMENT_ADVICE", [draft("AUTHORITY", "Another"), ...standard()]).join("|")).toMatch(/only one/);
  });

  it("make Payment the last step", () => {
    expect(messages("PAYMENT_ADVICE", [...standard(), level("After payment")])).toContain("The Payment step must be the last step.");
  });

  it("need all the Finance steps for Payment Advice, Cash Voucher and Reimbursement", () => {
    for (const type of ["PAYMENT_ADVICE", "CASH_VOUCHER", "REIMBURSEMENT"]) {
      expect(messages(type, [draft("AUTHORITY", "Recommending Authority")]).join("|")).toMatch(/"Finance: Received & In Process" step is required/);
      expect(messages(type, standard().filter((s) => s.kind !== "PAYMENT")).join("|")).toMatch(/"Finance: Payment" step is required/);
    }
  });

  it("allow only the Authority and approval levels in a Refund workflow", () => {
    expect(validateWorkflowStages("REFUND", [draft("AUTHORITY", "Recommending Authority"), level("Director")])).toEqual([]);
    expect(messages("REFUND", standard()).join("|")).toMatch(/no Finance steps/);
    expect(messages("REFUND", [draft("AUTHORITY", "Recommending Authority"), draft("RECEIVE", "Received")]).join("|")).toMatch(/no Finance steps/);
  });
});

describe("approval levels", () => {
  it("may sit anywhere after the Authority and before Payment", () => {
    const [a, r, v, p] = standard();
    for (const list of [[a, level("One"), r, v, p], [a, r, level("One"), v, p], [a, r, v, level("One"), p], [a, level("One"), level("Two"), r, v, p]]) {
      expect(validateWorkflowStages("PAYMENT_ADVICE", list)).toEqual([]);
    }
  });

  it("can't come before the Authority", () => {
    expect(messages("PAYMENT_ADVICE", [level("Early"), ...standard()]).join("|")).toMatch(/must come first/);
  });

  it("need an approver by mode", () => {
    const [a, r, v, p] = standard();
    const check = (over: Partial<StageDraft>) => messages("PAYMENT_ADVICE", [a, level("Director", over), r, v, p]);
    expect(check({ approverMode: null })).toContain("Please choose who approves at this level.");
    expect(check({ approverMode: "NOPE" })).toContain("Please choose who approves at this level.");
    expect(check({ approverMode: "USER" })).toContain("Please choose the person who approves at this level.");
    expect(check({ approverMode: "USER", approverMemberId: "m1" })).toEqual([]);
    expect(check({ approverMode: "ROLE" })).toContain("Please choose the role whose people approve at this level.");
    expect(check({ approverMode: "ROLE", approverRoleId: "r1" })).toEqual([]);
    expect(check({ approverMode: "DEPARTMENT_HEAD" })).toEqual([]);
    expect(check({ approverMode: "REPORTING_MANAGER", alternateMemberId: "m9" })).toEqual([]);
    expect(check({ approverMode: "USER", approverMemberId: "m1", alternateMemberId: "m1" })).toContain("The alternate must be a different person from the approver.");
    expect(APPROVER_MODES).toHaveLength(4);
  });

  it("can be switched off without breaking the workflow", () => {
    const [a, r, v, p] = standard();
    expect(validateWorkflowStages("PAYMENT_ADVICE", [a, level("Director", { isActive: false }), r, v, p])).toEqual([]);
  });

  it("are limited to 20", () => {
    const many = Array.from({ length: 21 }, (_, i) => level(`Level ${i + 1}`));
    const [a, r, v, p] = standard();
    expect(messages("PAYMENT_ADVICE", [a, ...many, r, v, p]).join("|")).toMatch(/at most 20 approval levels/);
  });
});

describe("names and the whole workflow", () => {
  it("every step needs a name, unique within the workflow, of a sensible length", () => {
    const [a, r, v, p] = standard();
    expect(messages("PAYMENT_ADVICE", [a, level("   "), r, v, p])).toContain("Every step needs a name.");
    expect(messages("PAYMENT_ADVICE", [a, level("verified"), r, v, p]).join("|")).toMatch(/Two steps are called/);
    expect(messages("PAYMENT_ADVICE", [a, level("x".repeat(MAX_STAGE_NAME + 1)), r, v, p]).join("|")).toMatch(/under 60 characters/);
  });

  it("needs at least one step, and at least one that is on", () => {
    expect(messages("PAYMENT_ADVICE", [])).toContain("A workflow needs at least one step.");
    expect(messages("REFUND", [draft("AUTHORITY", "Authority", { isActive: false })])).toContain("At least one step must be switched on.");
  });

  it("rejects an unknown request type or step kind", () => {
    expect(messages("ADVANCE", standard())).toContain("This request type is not known.");
    expect(messages("PAYMENT_ADVICE", [...standard().slice(0, 1), draft("WHATEVER", "Odd"), ...standard().slice(1)])).toContain("This kind of step is not known.");
  });

  it("assertValidWorkflowStages throws with the first problem", () => {
    expect(() => assertValidWorkflowStages("PAYMENT_ADVICE", [])).toThrow(WorkflowValidationError);
    expect(() => assertValidWorkflowStages("PAYMENT_ADVICE", standard())).not.toThrow();
  });
});

describe("buildStagePlan", () => {
  const src = (id: string, position: number, kind: string, name: string, over: Partial<PlanSourceStage> = {}): PlanSourceStage => ({ id, position, kind, name, isActive: true, ...over });

  it("keeps the active steps in order and renumbers positions 1..n", () => {
    const plan = buildStagePlan([
      src("pay", 40, "PAYMENT", "Payment"),
      src("auth", 10, "AUTHORITY", " Recommending   Authority "),
      src("off", 15, "APPROVAL", "Switched off", { isActive: false, approverMode: "ROLE", approverRoleId: "r" }),
      src("dir", 20, "APPROVAL", "Director", { approverMode: "ROLE", approverRoleId: "r1", approverMemberId: "stale", alternateMemberId: "m2" }),
    ]);
    expect(plan.map((s) => [s.id, s.position, s.kind, s.name])).toEqual([
      ["auth", 1, "AUTHORITY", "Recommending Authority"],
      ["dir", 2, "APPROVAL", "Director"],
      ["pay", 3, "PAYMENT", "Payment"],
    ]);
    expect(plan[1]).toMatchObject({ approverMode: "ROLE", approverRoleId: "r1", alternateMemberId: "m2" });
    // typed steps carry no approver details
    expect(plan[0]).not.toHaveProperty("approverMode");
  });

  it("copies approver details for approval levels exactly (a snapshot)", () => {
    const [item] = buildStagePlan([src("x", 1, "APPROVAL", "Level", { approverMode: "USER", approverMemberId: "m1" })]);
    expect(item).toEqual({ id: "x", position: 1, kind: "APPROVAL", name: "Level", approverMode: "USER", approverMemberId: "m1", approverRoleId: null, alternateMemberId: null });
  });
});

describe("editing helpers", () => {
  it("moveStage swaps neighbours and stops at the edges", () => {
    expect(moveStage([1, 2, 3], 1, "up")).toEqual([2, 1, 3]);
    expect(moveStage([1, 2, 3], 1, "down")).toEqual([1, 3, 2]);
    expect(moveStage([1, 2, 3], 0, "up")).toEqual([1, 2, 3]);
    expect(moveStage([1, 2, 3], 2, "down")).toEqual([1, 2, 3]);
  });

  it("new approval levels go before the Payment step", () => {
    expect(defaultApprovalIndex(standard())).toBe(3);
    expect(defaultApprovalIndex([draft("AUTHORITY", "A")])).toBe(1);
  });

  it("stageRules: typed steps are fixed (but can be renamed), approval levels are free within the limits", () => {
    const list = [...standard().slice(0, 1), level("Director"), ...standard().slice(1)];
    const authority = stageRules("PAYMENT_ADVICE", list, 0);
    expect(authority).toMatchObject({ canRename: true, canDeactivate: false, canRemove: false, canMoveUp: false, canMoveDown: false });
    expect(authority.fixedBecause).toMatch(/starts with/);
    const director = stageRules("PAYMENT_ADVICE", list, 1);
    expect(director).toMatchObject({ canDeactivate: true, canRemove: true, canMoveUp: false, canMoveDown: true, fixedBecause: null });
    // Moving down past Received is fine, but not past Payment.
    const last = stageRules("PAYMENT_ADVICE", [...standard().slice(0, 3), level("Last"), standard()[3]], 3);
    expect(last.canMoveDown).toBe(false);
    expect(last.canMoveUp).toBe(true);
    expect(stageRules("PAYMENT_ADVICE", list, 4).fixedBecause).toMatch(/original steps/);
  });

  it("approverFieldsFor keeps only what the mode uses", () => {
    expect(approverFieldsFor({ kind: "RECEIVE", approverMode: "USER", approverMemberId: "m" })).toEqual({ approverMode: null, approverMemberId: null, approverRoleId: null, alternateMemberId: null });
    expect(approverFieldsFor({ kind: "APPROVAL", approverMode: "ROLE", approverRoleId: "r", approverMemberId: "m", alternateMemberId: "a" })).toEqual({ approverMode: "ROLE", approverMemberId: null, approverRoleId: "r", alternateMemberId: "a" });
    expect(approverFieldsFor({ kind: "APPROVAL", approverMode: "USER", approverRoleId: "r", approverMemberId: "m" })).toEqual({ approverMode: "USER", approverMemberId: "m", approverRoleId: null, alternateMemberId: null });
    expect(approverFieldsFor({ kind: "APPROVAL", approverMode: "DEPARTMENT_HEAD", approverMemberId: "m" })).toEqual({ approverMode: "DEPARTMENT_HEAD", approverMemberId: null, approverRoleId: null, alternateMemberId: null });
  });
});
