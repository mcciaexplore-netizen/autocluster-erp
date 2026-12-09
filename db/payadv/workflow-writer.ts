/**
 * Approval workflows of the Payment Desk: finding the one a request follows, copying it onto the
 * request, and the back-office editing of workflows and their steps.
 *
 * Every function takes the organisation and checks that each id it is given (workflow, step, person,
 * role, department) belongs to it. Editing a workflow only ever touches pa_workflows and
 * pa_workflow_stages: requests already submitted keep their own copy of the steps (pa_requests.stage_plan,
 * pa_refund_requests.stage_plan) and their approval history (pa_request_approvals), which this file never
 * reads for writing. Every edit re-checks the whole workflow against lib/payadv/workflow.ts, so a workflow
 * can never be saved in a state the pipeline cannot run.
 */
import { and, asc, count, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { appUsers } from "../schema";
import {
  paDepartments,
  paOrgMembers,
  paOrganizations,
  paRefundRequests,
  paRequests,
  paRoles,
  paWorkflowStages,
  paWorkflows,
  type PaWorkflow,
  type PaWorkflowStage,
  type StagePlanItem,
} from "../schema-payadv";
import { DEFAULT_STAGES } from "../../lib/payadv/defaults";
import { isPaRequestType } from "../../lib/payadv/permissions";
import { TYPED_STAGE_KINDS, isStageKind, isTypedStageKind, type StageKind } from "../../lib/payadv/pipeline";
import {
  approverFieldsFor,
  buildStagePlan,
  defaultApprovalIndex,
  normalizeStageName,
  validateWorkflowStages,
  type StageDraft,
} from "../../lib/payadv/workflow";

type Conn = DB | Tx;

const MAX_WORKFLOW_NAME = 80;
const workflowNotFound = () => new UserFacingError("This workflow could not be found. Please refresh the page.");
const stageNotFound = () => new UserFacingError("This step could not be found. Please refresh the page.");

function cleanWorkflowName(name: string): string {
  const v = normalizeStageName(name ?? "");
  if (!v) throw new UserFacingError("Please enter the workflow's name.");
  if (v.length > MAX_WORKFLOW_NAME) throw new UserFacingError(`Keep the workflow's name under ${MAX_WORKFLOW_NAME} characters.`);
  return v;
}

const toDraft = (s: PaWorkflowStage): StageDraft => ({
  id: s.id,
  kind: s.kind,
  name: s.name,
  isActive: s.isActive,
  approverMode: s.approverMode,
  approverMemberId: s.approverMemberId,
  approverRoleId: s.approverRoleId,
  alternateMemberId: s.alternateMemberId,
});

/** Throws the first problem with this ordered list of steps (see lib/payadv/workflow.ts). */
function checkValid(requestType: string, drafts: StageDraft[]) {
  const issues = validateWorkflowStages(requestType, drafts);
  if (issues.length) throw new UserFacingError(issues[0].message);
}

// ---- locking and loading ---------------------------------------------------------------------------

/** Serialises changes that decide which workflow is the active one (create, switch on/off, delete) within one organisation. */
async function lockOrg(tx: Conn, orgId: string) {
  await tx.select({ id: paOrganizations.id }).from(paOrganizations).where(eq(paOrganizations.id, orgId)).for("update");
}

async function lockWorkflow(tx: Conn, orgId: string, id: string): Promise<PaWorkflow> {
  const [wf] = await tx
    .select()
    .from(paWorkflows)
    .where(and(eq(paWorkflows.id, id), eq(paWorkflows.orgId, orgId)))
    .for("update");
  if (!wf) throw workflowNotFound();
  return wf;
}

async function stagesOf(tx: Conn, orgId: string, workflowId: string): Promise<PaWorkflowStage[]> {
  return tx
    .select()
    .from(paWorkflowStages)
    .where(and(eq(paWorkflowStages.workflowId, workflowId), eq(paWorkflowStages.orgId, orgId)))
    .orderBy(asc(paWorkflowStages.position));
}

/** The workflow a step belongs to (the step must be in this organisation). */
async function workflowIdOfStage(tx: Conn, orgId: string, stageId: string): Promise<string> {
  const [s] = await tx
    .select({ workflowId: paWorkflowStages.workflowId })
    .from(paWorkflowStages)
    .where(and(eq(paWorkflowStages.id, stageId), eq(paWorkflowStages.orgId, orgId)));
  if (!s) throw stageNotFound();
  return s.workflowId;
}

async function touch(tx: Conn, id: string) {
  await tx.update(paWorkflows).set({ updatedAt: new Date() }).where(eq(paWorkflows.id, id));
}

/**
 * Gives the steps their new order. The (workflow_id, position) pair is unique and is checked row by row,
 * so the steps are first parked on negative positions, then placed on 1..n.
 */
async function rewritePositions(tx: Conn, workflowId: string, orderedIds: readonly string[]) {
  await tx
    .update(paWorkflowStages)
    .set({ position: sql`-${paWorkflowStages.position} - 1` })
    .where(eq(paWorkflowStages.workflowId, workflowId));
  for (const [i, id] of orderedIds.entries()) {
    await tx
      .update(paWorkflowStages)
      .set({ position: i + 1 })
      .where(and(eq(paWorkflowStages.id, id), eq(paWorkflowStages.workflowId, workflowId)));
  }
}

// ---- ids that come from the browser ------------------------------------------------------------------

async function assertMembers(tx: Conn, orgId: string, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return;
  const found = await tx
    .select({ id: paOrgMembers.id })
    .from(paOrgMembers)
    .where(and(eq(paOrgMembers.orgId, orgId), eq(paOrgMembers.isActive, true), inArray(paOrgMembers.id, wanted)));
  if (found.length !== wanted.length) throw new UserFacingError("Please choose people who work in this organisation.");
}

async function assertRole(tx: Conn, orgId: string, id: string | null | undefined) {
  if (!id) return;
  const [r] = await tx.select({ id: paRoles.id }).from(paRoles).where(and(eq(paRoles.id, id), eq(paRoles.orgId, orgId)));
  if (!r) throw new UserFacingError("Please choose a role of this organisation.");
}

async function assertDepartment(tx: Conn, orgId: string, id: string | null | undefined) {
  if (!id) return;
  const [d] = await tx.select({ id: paDepartments.id }).from(paDepartments).where(and(eq(paDepartments.id, id), eq(paDepartments.orgId, orgId)));
  if (!d) throw new UserFacingError("Please choose a department of this organisation.");
}

/** Checks approver ids that are being SET (an id already stored is left alone, so renaming a step never fails because a person has since left). */
async function assertApprovers(tx: Conn, orgId: string, fields: { approverMemberId?: string | null; approverRoleId?: string | null; alternateMemberId?: string | null }, stored?: Pick<PaWorkflowStage, "approverMemberId" | "approverRoleId" | "alternateMemberId">) {
  const changed = (next: string | null | undefined, old: string | null | undefined) => (next && next !== old ? next : null);
  await assertMembers(tx, orgId, [changed(fields.approverMemberId, stored?.approverMemberId), changed(fields.alternateMemberId, stored?.alternateMemberId)]);
  await assertRole(tx, orgId, changed(fields.approverRoleId, stored?.approverRoleId));
}

/** An active workflow for the same request type and department (or both without a department) may exist only once. */
async function assertNoActiveClash(tx: Conn, orgId: string, requestType: string, departmentId: string | null, exceptId?: string) {
  const [clash] = await tx
    .select({ name: paWorkflows.name })
    .from(paWorkflows)
    .where(
      and(
        eq(paWorkflows.orgId, orgId),
        eq(paWorkflows.requestType, requestType),
        eq(paWorkflows.isActive, true),
        departmentId ? eq(paWorkflows.departmentId, departmentId) : isNull(paWorkflows.departmentId),
        exceptId ? ne(paWorkflows.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash) {
    throw new UserFacingError(
      `"${clash.name}" is already the active workflow for ${departmentId ? "this request type and department" : "this request type"}. Switch it off first, or change it instead.`,
    );
  }
}

/** Requests of a type need one active workflow that applies to every department (departments with their own are the exception). */
async function assertNotLastGeneral(tx: Conn, wf: PaWorkflow) {
  if (!wf.isActive || wf.departmentId) return;
  const [other] = await tx
    .select({ id: paWorkflows.id })
    .from(paWorkflows)
    .where(and(eq(paWorkflows.orgId, wf.orgId), eq(paWorkflows.requestType, wf.requestType), eq(paWorkflows.isActive, true), isNull(paWorkflows.departmentId), ne(paWorkflows.id, wf.id)))
    .limit(1);
  if (!other) {
    throw new UserFacingError("This is the workflow every department uses for this kind of request, so one must stay on. Switch another one on first, or change this one instead.");
  }
}

// ---- finding the workflow for a request ------------------------------------------------------------------

/** The id of the department with this name, or null (requests keep the department as text, workflows are chosen by department id). */
export async function findDepartmentId(db: Conn, orgId: string, name: string | null | undefined): Promise<string | null> {
  const n = normalizeStageName(name ?? "").toLowerCase();
  if (!n) return null;
  const [d] = await db
    .select({ id: paDepartments.id })
    .from(paDepartments)
    .where(and(eq(paDepartments.orgId, orgId), sql`lower(btrim(${paDepartments.name})) = ${n}`))
    .limit(1);
  return d?.id ?? null;
}

/**
 * The workflow a new request follows: the most specific ACTIVE one wins (this department and request
 * type, otherwise the request type for every department). Throws when the organisation has none.
 */
export async function resolveWorkflow(db: Conn, orgId: string, requestType: string, departmentId: string | null): Promise<PaWorkflow> {
  if (!isPaRequestType(requestType)) throw new UserFacingError("This kind of request is not known.");
  const rows = await db
    .select()
    .from(paWorkflows)
    .where(
      and(
        eq(paWorkflows.orgId, orgId),
        eq(paWorkflows.requestType, requestType),
        eq(paWorkflows.isActive, true),
        departmentId ? or(eq(paWorkflows.departmentId, departmentId), isNull(paWorkflows.departmentId)) : isNull(paWorkflows.departmentId),
      ),
    )
    .orderBy(asc(paWorkflows.createdAt));
  const wf = (departmentId ? rows.find((w) => w.departmentId === departmentId) : undefined) ?? rows.find((w) => w.departmentId === null);
  if (!wf) throw new UserFacingError("No approval workflow is set up for this kind of request yet. Please ask your organisation administrator.");
  return wf;
}

/** The steps to copy onto a request: the workflow's active steps, in order, positions 1..n (see buildStagePlan). */
export async function snapshotStagePlan(db: Conn, orgId: string, workflowId: string): Promise<StagePlanItem[]> {
  const [wf] = await db.select().from(paWorkflows).where(and(eq(paWorkflows.id, workflowId), eq(paWorkflows.orgId, orgId)));
  if (!wf) throw workflowNotFound();
  const stages = await stagesOf(db, orgId, wf.id);
  if (validateWorkflowStages(wf.requestType, stages.map(toDraft)).length) {
    throw new UserFacingError("The approval workflow for this kind of request is not set up correctly. Please ask your organisation administrator.");
  }
  return buildStagePlan(stages);
}

/** `resolveWorkflow` + `snapshotStagePlan`: what to store as workflow_id and stage_plan when a request is submitted or resubmitted. */
export async function resolveStagePlan(db: Conn, orgId: string, requestType: string, departmentId: string | null): Promise<{ workflowId: string; workflowName: string; stagePlan: StagePlanItem[] }> {
  const wf = await resolveWorkflow(db, orgId, requestType, departmentId);
  return { workflowId: wf.id, workflowName: wf.name, stagePlan: await snapshotStagePlan(db, orgId, wf.id) };
}

// ---- workflows ----------------------------------------------------------------------------------------

export interface CreateWorkflowInput {
  name: string;
  requestType: string;
  /** Only requests from this department follow it. Empty = every department. */
  departmentId?: string | null;
  /** Start from the steps of this workflow (of this organisation) instead of the original pipeline. */
  copyFromWorkflowId?: string | null;
  /** Default true. */
  isActive?: boolean;
}

/** A new workflow starts as the original pipeline (or a copy of another workflow's steps). */
export async function createWorkflow(db: DB, orgId: string, input: CreateWorkflowInput): Promise<PaWorkflow> {
  const name = cleanWorkflowName(input.name);
  if (!isPaRequestType(input.requestType)) throw new UserFacingError("Please choose a kind of request.");
  const type = input.requestType;
  const departmentId = input.departmentId || null;
  const active = input.isActive ?? true;
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    await assertDepartment(tx, orgId, departmentId);
    let drafts: StageDraft[];
    if (input.copyFromWorkflowId) {
      const [src] = await tx.select().from(paWorkflows).where(and(eq(paWorkflows.id, input.copyFromWorkflowId), eq(paWorkflows.orgId, orgId)));
      if (!src) throw workflowNotFound();
      drafts = (await stagesOf(tx, orgId, src.id)).map(toDraft);
    } else {
      drafts = DEFAULT_STAGES[type].map((s) => ({ kind: s.kind, name: s.name, isActive: true }));
    }
    checkValid(type, drafts);
    if (active) await assertNoActiveClash(tx, orgId, type, departmentId);
    const [wf] = await tx.insert(paWorkflows).values({ orgId, name, requestType: type, departmentId, isActive: active }).returning();
    await tx.insert(paWorkflowStages).values(
      drafts.map((d, i) => ({ orgId, workflowId: wf.id, position: i + 1, kind: d.kind, name: normalizeStageName(d.name), isActive: d.isActive, ...approverFieldsFor(d) })),
    );
    return wf;
  });
}

export async function renameWorkflow(db: DB, orgId: string, id: string, name: string): Promise<PaWorkflow> {
  const clean = cleanWorkflowName(name);
  return db.transaction(async (tx) => {
    await lockWorkflow(tx, orgId, id);
    const [row] = await tx.update(paWorkflows).set({ name: clean }).where(and(eq(paWorkflows.id, id), eq(paWorkflows.orgId, orgId))).returning();
    return row;
  });
}

/** Switches a workflow on or off for NEW requests. Requests already in progress are not affected. */
export async function setWorkflowActive(db: DB, orgId: string, id: string, active: boolean): Promise<PaWorkflow> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const wf = await lockWorkflow(tx, orgId, id);
    if (wf.isActive === active) return wf;
    if (active) {
      checkValid(wf.requestType, (await stagesOf(tx, orgId, wf.id)).map(toDraft));
      await assertNoActiveClash(tx, orgId, wf.requestType, wf.departmentId, wf.id);
    } else {
      await assertNotLastGeneral(tx, wf);
    }
    const [row] = await tx.update(paWorkflows).set({ isActive: active }).where(eq(paWorkflows.id, wf.id)).returning();
    return row;
  });
}

async function requestsUsing(tx: Conn, orgId: string, workflowId: string): Promise<number> {
  const [a] = await tx.select({ n: count() }).from(paRequests).where(and(eq(paRequests.orgId, orgId), eq(paRequests.workflowId, workflowId)));
  const [b] = await tx.select({ n: count() }).from(paRefundRequests).where(and(eq(paRefundRequests.orgId, orgId), eq(paRefundRequests.workflowId, workflowId)));
  return Number(a.n) + Number(b.n);
}

/**
 * Deletes a workflow that no request has ever used; when a request has used it, it is switched off
 * instead (the requests keep pointing at it). Returns which of the two happened.
 */
export async function deleteWorkflow(db: DB, orgId: string, id: string): Promise<{ outcome: "deleted" | "deactivated"; workflow: PaWorkflow }> {
  return db.transaction(async (tx) => {
    await lockOrg(tx, orgId);
    const wf = await lockWorkflow(tx, orgId, id);
    await assertNotLastGeneral(tx, wf);
    if ((await requestsUsing(tx, orgId, wf.id)) > 0) {
      const [row] = await tx.update(paWorkflows).set({ isActive: false }).where(eq(paWorkflows.id, wf.id)).returning();
      return { outcome: "deactivated" as const, workflow: row };
    }
    await tx.delete(paWorkflows).where(and(eq(paWorkflows.id, wf.id), eq(paWorkflows.orgId, orgId)));
    return { outcome: "deleted" as const, workflow: wf };
  });
}

// ---- steps ----------------------------------------------------------------------------------------------

export interface StageInput {
  name: string;
  approverMode?: string | null;
  approverMemberId?: string | null;
  approverRoleId?: string | null;
  alternateMemberId?: string | null;
}

export interface AddStageInput extends StageInput {
  /** Default APPROVAL (the only kind an organisation normally adds). */
  kind?: StageKind;
  /** Put the new step right after this one. Default: just before the Payment step. */
  afterStageId?: string | null;
}

/** Where a new step of a typed kind goes: before the first typed step that must come after it. */
function typedInsertIndex(drafts: StageDraft[], kind: StageKind): number {
  const rank = (k: string) => TYPED_STAGE_KINDS.indexOf(k as never);
  const mine = rank(kind);
  const later = drafts.findIndex((d) => isTypedStageKind(d.kind) && rank(d.kind) > mine);
  return later === -1 ? drafts.length : later;
}

export async function addStage(db: DB, orgId: string, workflowId: string, input: AddStageInput): Promise<PaWorkflowStage> {
  const kind = input.kind ?? "APPROVAL";
  if (!isStageKind(kind)) throw new UserFacingError("This kind of step is not known.");
  return db.transaction(async (tx) => {
    const wf = await lockWorkflow(tx, orgId, workflowId);
    const existing = await stagesOf(tx, orgId, wf.id);
    const fields = approverFieldsFor({ kind, approverMode: input.approverMode, approverMemberId: input.approverMemberId, approverRoleId: input.approverRoleId, alternateMemberId: input.alternateMemberId });
    await assertApprovers(tx, orgId, fields);
    const drafts = existing.map(toDraft);
    let at: number;
    if (kind !== "APPROVAL") at = typedInsertIndex(drafts, kind);
    else if (input.afterStageId) {
      const i = existing.findIndex((s) => s.id === input.afterStageId);
      if (i === -1) throw stageNotFound();
      at = i + 1;
    } else at = defaultApprovalIndex(drafts);
    const next = [...drafts];
    next.splice(at, 0, { kind, name: input.name, isActive: true, ...fields });
    checkValid(wf.requestType, next);
    const maxPosition = existing.reduce((m, s) => Math.max(m, s.position), 0);
    const [row] = await tx
      .insert(paWorkflowStages)
      .values({ orgId, workflowId: wf.id, position: maxPosition + 1, kind, name: normalizeStageName(input.name), isActive: true, ...fields })
      .returning();
    const order = existing.map((s) => s.id);
    order.splice(at, 0, row.id);
    await rewritePositions(tx, wf.id, order);
    await touch(tx, wf.id);
    const [saved] = await tx.select().from(paWorkflowStages).where(eq(paWorkflowStages.id, row.id));
    return saved;
  });
}

export interface StagePatch {
  name?: string;
  isActive?: boolean;
  approverMode?: string | null;
  approverMemberId?: string | null;
  approverRoleId?: string | null;
  alternateMemberId?: string | null;
}

/** Renames a step, switches it on or off, or changes who approves at an approval level. A step's kind never changes. */
export async function updateStage(db: DB, orgId: string, stageId: string, patch: StagePatch): Promise<PaWorkflowStage> {
  return db.transaction(async (tx) => {
    const wf = await lockWorkflow(tx, orgId, await workflowIdOfStage(tx, orgId, stageId));
    const all = await stagesOf(tx, orgId, wf.id);
    const stage = all.find((s) => s.id === stageId);
    if (!stage) throw stageNotFound();
    const has = <K extends keyof StagePatch>(k: K) => patch[k] !== undefined;
    const touchesApprover = has("approverMode") || has("approverMemberId") || has("approverRoleId") || has("alternateMemberId");
    const merged = {
      kind: stage.kind,
      approverMode: has("approverMode") ? patch.approverMode : stage.approverMode,
      approverMemberId: has("approverMemberId") ? patch.approverMemberId : stage.approverMemberId,
      approverRoleId: has("approverRoleId") ? patch.approverRoleId : stage.approverRoleId,
      alternateMemberId: has("alternateMemberId") ? patch.alternateMemberId : stage.alternateMemberId,
    };
    const fields = touchesApprover ? approverFieldsFor(merged) : {};
    if (touchesApprover) await assertApprovers(tx, orgId, fields, stage);
    const name = has("name") ? normalizeStageName(patch.name!) : stage.name;
    const isActive = has("isActive") ? !!patch.isActive : stage.isActive;
    const next = all.map((s) => (s.id === stageId ? { ...toDraft(s), ...fields, name, isActive } : toDraft(s)));
    checkValid(wf.requestType, next);
    const [row] = await tx
      .update(paWorkflowStages)
      .set({ name, isActive, ...fields })
      .where(and(eq(paWorkflowStages.id, stageId), eq(paWorkflowStages.orgId, orgId)))
      .returning();
    await touch(tx, wf.id);
    return row;
  });
}

/**
 * Takes a step out of a workflow: "deactivate" keeps it (switched off) so it can be switched on again;
 * "delete" removes it. Requests already submitted keep their own copy of the steps and their approval
 * history, so neither changes them. The original (typed) steps cannot be removed or switched off.
 */
export async function removeStage(db: DB, orgId: string, stageId: string, mode: "deactivate" | "delete" = "delete"): Promise<{ outcome: "deleted" | "deactivated" }> {
  if (mode === "deactivate") {
    await updateStage(db, orgId, stageId, { isActive: false });
    return { outcome: "deactivated" };
  }
  return db.transaction(async (tx) => {
    const wf = await lockWorkflow(tx, orgId, await workflowIdOfStage(tx, orgId, stageId));
    const all = await stagesOf(tx, orgId, wf.id);
    if (!all.some((s) => s.id === stageId)) throw stageNotFound();
    const rest = all.filter((s) => s.id !== stageId);
    checkValid(wf.requestType, rest.map(toDraft));
    await tx.delete(paWorkflowStages).where(and(eq(paWorkflowStages.id, stageId), eq(paWorkflowStages.orgId, orgId)));
    await rewritePositions(tx, wf.id, rest.map((s) => s.id));
    await touch(tx, wf.id);
    return { outcome: "deleted" as const };
  });
}

/** Puts ALL the steps of a workflow (switched-off ones included) in this order. Positions stay unique throughout. */
export async function reorderStages(db: DB, orgId: string, workflowId: string, orderedStageIds: string[]): Promise<PaWorkflowStage[]> {
  return db.transaction(async (tx) => {
    const wf = await lockWorkflow(tx, orgId, workflowId);
    const all = await stagesOf(tx, orgId, wf.id);
    const ids = new Set(orderedStageIds);
    if (ids.size !== orderedStageIds.length || ids.size !== all.length || !all.every((s) => ids.has(s.id))) {
      throw new UserFacingError("The list of steps has changed. Please refresh the page and try again.");
    }
    const byId = new Map(all.map((s) => [s.id, s]));
    checkValid(wf.requestType, orderedStageIds.map((id) => toDraft(byId.get(id)!)));
    await rewritePositions(tx, wf.id, orderedStageIds);
    await touch(tx, wf.id);
    return stagesOf(tx, orgId, wf.id);
  });
}

// ---- reading for the back-office screens -----------------------------------------------------------------

export interface WorkflowListItem {
  id: string;
  name: string;
  requestType: string;
  departmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  /** Requests (and refunds) that followed this workflow. A workflow in use is switched off instead of deleted. */
  requestsUsing: number;
  stages: { id: string; position: number; kind: string; name: string; isActive: boolean }[];
  updatedAt: Date;
}

export async function listWorkflows(db: Conn, orgId: string): Promise<WorkflowListItem[]> {
  const workflows = await db
    .select({ wf: paWorkflows, departmentName: paDepartments.name })
    .from(paWorkflows)
    .leftJoin(paDepartments, and(eq(paDepartments.id, paWorkflows.departmentId), eq(paDepartments.orgId, orgId)))
    .where(eq(paWorkflows.orgId, orgId))
    .orderBy(asc(paWorkflows.requestType), asc(paWorkflows.departmentId), asc(paWorkflows.createdAt));
  const stages = await db.select().from(paWorkflowStages).where(eq(paWorkflowStages.orgId, orgId)).orderBy(asc(paWorkflowStages.position));
  const used = new Map<string, number>();
  const add = (rows: { workflowId: string | null; n: number }[]) => rows.forEach((r) => r.workflowId && used.set(r.workflowId, (used.get(r.workflowId) ?? 0) + Number(r.n)));
  add(await db.select({ workflowId: paRequests.workflowId, n: count() }).from(paRequests).where(eq(paRequests.orgId, orgId)).groupBy(paRequests.workflowId));
  add(await db.select({ workflowId: paRefundRequests.workflowId, n: count() }).from(paRefundRequests).where(eq(paRefundRequests.orgId, orgId)).groupBy(paRefundRequests.workflowId));
  return workflows.map(({ wf, departmentName }) => ({
    id: wf.id,
    name: wf.name,
    requestType: wf.requestType,
    departmentId: wf.departmentId,
    departmentName,
    isActive: wf.isActive,
    requestsUsing: used.get(wf.id) ?? 0,
    stages: stages.filter((s) => s.workflowId === wf.id).map((s) => ({ id: s.id, position: s.position, kind: s.kind, name: s.name, isActive: s.isActive })),
    updatedAt: wf.updatedAt,
  }));
}

export interface WorkflowDetailStage {
  id: string;
  position: number;
  kind: string;
  name: string;
  isActive: boolean;
  approverMode: string | null;
  approverMemberId: string | null;
  approverRoleId: string | null;
  alternateMemberId: string | null;
  approverMemberName: string | null;
  approverRoleName: string | null;
  alternateMemberName: string | null;
}

export interface WorkflowDetail {
  id: string;
  name: string;
  requestType: string;
  departmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  requestsUsing: number;
  stages: WorkflowDetailStage[];
}

/** One workflow with its steps and the names of the people and roles that approve. Null when it is not in this organisation. */
export async function getWorkflowDetail(db: Conn, orgId: string, id: string): Promise<WorkflowDetail | null> {
  const [row] = await db
    .select({ wf: paWorkflows, departmentName: paDepartments.name })
    .from(paWorkflows)
    .leftJoin(paDepartments, and(eq(paDepartments.id, paWorkflows.departmentId), eq(paDepartments.orgId, orgId)))
    .where(and(eq(paWorkflows.id, id), eq(paWorkflows.orgId, orgId)));
  if (!row) return null;
  const stages = await stagesOf(db, orgId, id);
  const memberIds = [...new Set(stages.flatMap((s) => [s.approverMemberId, s.alternateMemberId]).filter((x): x is string => !!x))];
  const roleIds = [...new Set(stages.map((s) => s.approverRoleId).filter((x): x is string => !!x))];
  const members = memberIds.length
    ? await db
        .select({ id: paOrgMembers.id, name: appUsers.fullName })
        .from(paOrgMembers)
        .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId))
        .where(and(eq(paOrgMembers.orgId, orgId), inArray(paOrgMembers.id, memberIds)))
    : [];
  const roles = roleIds.length ? await db.select({ id: paRoles.id, name: paRoles.name }).from(paRoles).where(and(eq(paRoles.orgId, orgId), inArray(paRoles.id, roleIds))) : [];
  const memberName = new Map(members.map((m) => [m.id, m.name]));
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  return {
    id: row.wf.id,
    name: row.wf.name,
    requestType: row.wf.requestType,
    departmentId: row.wf.departmentId,
    departmentName: row.departmentName,
    isActive: row.wf.isActive,
    requestsUsing: await requestsUsing(db, orgId, id),
    stages: stages.map((s) => ({
      id: s.id,
      position: s.position,
      kind: s.kind,
      name: s.name,
      isActive: s.isActive,
      approverMode: s.approverMode,
      approverMemberId: s.approverMemberId,
      approverRoleId: s.approverRoleId,
      alternateMemberId: s.alternateMemberId,
      approverMemberName: s.approverMemberId ? (memberName.get(s.approverMemberId) ?? null) : null,
      approverRoleName: s.approverRoleId ? (roleName.get(s.approverRoleId) ?? null) : null,
      alternateMemberName: s.alternateMemberId ? (memberName.get(s.alternateMemberId) ?? null) : null,
    })),
  };
}
