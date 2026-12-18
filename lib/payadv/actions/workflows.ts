"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { writeAudit } from "@/db/payadv/config-writer";
import { addStage, createWorkflow, deleteWorkflow, removeStage, renameWorkflow, reorderStages, setWorkflowActive, updateStage } from "@/db/payadv/workflow-writer";
import { UserFacingError } from "@/db/quote-writer";
import { failureMessage, type ActionResult } from "@/lib/payadv/admin/result";
import { allowPa, type PaContext } from "@/lib/payadv/context";
import { PA_REQUEST_TYPES } from "@/lib/payadv/permissions";
import { APPROVER_MODES } from "@/lib/payadv/workflow";

/**
 * Approval workflows: every action needs "org.workflows" in the person's own organisation. The writers
 * re-check that every id (workflow, step, person, role, department) belongs to that organisation, and
 * that the workflow stays valid. Changes apply to NEW requests only: a request keeps the steps it was
 * submitted with.
 */
async function run<T>(fn: (ctx: PaContext) => Promise<T>): Promise<ActionResult<T>> {
  const g = await allowPa("org.workflows");
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (!(e instanceof UserFacingError) && !(e instanceof z.ZodError)) console.error("payadv workflows", e);
    return { ok: false, message: failureMessage(e) };
  }
}

const actor = (ctx: PaContext) => ({ name: ctx.user.name, userId: ctx.user.id });
const id = z.string().uuid("This could not be found. Please refresh the page.");
const optionalId = z.string().uuid("This could not be found. Please refresh the page.").nullable().optional();
const text = (max: number) => z.string().max(max, "One of the entries is too long.");

const createSchema = z.object({
  name: text(200),
  requestType: z.enum(PA_REQUEST_TYPES, { message: "Please choose a kind of request." }),
  departmentId: optionalId,
  copyFromWorkflowId: optionalId,
});

/** A new workflow starts as the standard steps (or a copy of another workflow's steps) and is switched on. */
export async function createWorkflowAction(input: z.input<typeof createSchema>) {
  return run(async (ctx) => {
    const v = createSchema.parse(input);
    const wf = await createWorkflow(db, ctx.org.id, v);
    await writeAudit(db, ctx.org.id, actor(ctx), "WORKFLOW_CREATED", { workflow: wf.name, requestType: wf.requestType, departmentId: wf.departmentId, copiedFrom: v.copyFromWorkflowId ?? null });
    return { id: wf.id };
  });
}

export async function renameWorkflowAction(workflowId: string, name: string) {
  return run(async (ctx) => {
    const wf = await renameWorkflow(db, ctx.org.id, id.parse(workflowId), text(200).parse(name));
    await writeAudit(db, ctx.org.id, actor(ctx), "WORKFLOW_RENAMED", { workflow: wf.name });
    return { name: wf.name };
  });
}

/** Switches a workflow on or off for new requests. */
export async function setWorkflowActiveAction(workflowId: string, active: boolean) {
  return run(async (ctx) => {
    const wf = await setWorkflowActive(db, ctx.org.id, id.parse(workflowId), z.boolean().parse(active));
    await writeAudit(db, ctx.org.id, actor(ctx), active ? "WORKFLOW_SWITCHED_ON" : "WORKFLOW_SWITCHED_OFF", { workflow: wf.name });
    return { isActive: wf.isActive };
  });
}

/** Deletes a workflow no request has used; one that has been used is switched off instead (the answer says which). */
export async function deleteWorkflowAction(workflowId: string) {
  return run(async (ctx) => {
    const r = await deleteWorkflow(db, ctx.org.id, id.parse(workflowId));
    await writeAudit(db, ctx.org.id, actor(ctx), r.outcome === "deleted" ? "WORKFLOW_DELETED" : "WORKFLOW_SWITCHED_OFF", { workflow: r.workflow.name, because: r.outcome === "deactivated" ? "requests have used it" : undefined });
    return { outcome: r.outcome, name: r.workflow.name };
  });
}

const stageSchema = z.object({
  name: text(200),
  approverMode: z.enum(APPROVER_MODES).nullable().optional(),
  approverMemberId: optionalId,
  approverRoleId: optionalId,
  alternateMemberId: optionalId,
});

/** Adds an approval level (just before the Payment step unless `afterStageId` says otherwise). */
export async function addStageAction(workflowId: string, input: z.input<typeof stageSchema> & { afterStageId?: string | null }) {
  return run(async (ctx) => {
    const { afterStageId, ...rest } = input;
    const v = stageSchema.parse(rest);
    const stage = await addStage(db, ctx.org.id, id.parse(workflowId), { ...v, afterStageId: optionalId.parse(afterStageId) });
    await writeAudit(db, ctx.org.id, actor(ctx), "WORKFLOW_STEP_ADDED", { step: stage.name, workflowId: stage.workflowId, approverMode: stage.approverMode });
    return { id: stage.id };
  });
}

const patchSchema = z.object({
  name: text(200).optional(),
  isActive: z.boolean().optional(),
  approverMode: z.enum(APPROVER_MODES).nullable().optional(),
  approverMemberId: optionalId,
  approverRoleId: optionalId,
  alternateMemberId: optionalId,
});

/** Renames a step, switches it on or off, or changes who approves at a level. */
export async function updateStageAction(stageId: string, patch: z.input<typeof patchSchema>) {
  return run(async (ctx) => {
    const stage = await updateStage(db, ctx.org.id, id.parse(stageId), patchSchema.parse(patch));
    await writeAudit(db, ctx.org.id, actor(ctx), "WORKFLOW_STEP_CHANGED", { step: stage.name, workflowId: stage.workflowId, changed: Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined) });
    return { id: stage.id };
  });
}

/** Switches a level off (it can be switched on again) or deletes it. The original steps cannot be removed. */
export async function removeStageAction(stageId: string, mode: "deactivate" | "delete") {
  return run(async (ctx) => {
    const r = await removeStage(db, ctx.org.id, id.parse(stageId), z.enum(["deactivate", "delete"]).parse(mode));
    await writeAudit(db, ctx.org.id, actor(ctx), r.outcome === "deleted" ? "WORKFLOW_STEP_DELETED" : "WORKFLOW_STEP_SWITCHED_OFF", { stepId: stageId });
    return r;
  });
}

/** All the steps of a workflow, in their new order. */
export async function reorderStagesAction(workflowId: string, orderedStageIds: string[]) {
  return run(async (ctx) => {
    const wf = id.parse(workflowId);
    await reorderStages(db, ctx.org.id, wf, z.array(id).max(60).parse(orderedStageIds));
    await writeAudit(db, ctx.org.id, actor(ctx), "WORKFLOW_STEPS_REORDERED", { workflowId: wf });
    return { ok: true };
  });
}
