"use server";

/**
 * Projects (Module 5): open a project from a confirmed enquiry, mark its steps done or move them back, the promise date, hold and resume,
 * in-house or outsourced, and cancelling (approval table row 4). Every action checks its permission; every edit, move back, hold and
 * cancellation asks for a reason (lib/reason.ts), which is kept in the History pop-up and on the project's timeline.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { stepTickedFromInvoicing } from "@/db/invoicing-step-writer";
import { UserFacingError } from "@/db/quote-writer";
import { askProjectCancel, holdProject, markStepDone, moveStepBack, openProject, resumeProject, setProjectOutsourced, setPromiseDate, untickStep } from "@/db/project-writer";
import { can } from "@/lib/auth/can";
import { assertLeadsInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { day, runAction, uuid } from "@/lib/actions/run-action";

/** Opens the project of a confirmed enquiry (the enquiry has to be one this person may see). */
export async function openProjectAction(leadId: string) {
  return runAction("projects.edit", async (me) => {
    const id = uuid.parse(leadId);
    if (can(me, "crm.view")) await assertLeadsInScope(leadScopeOf(me), [id]);
    return openProject(db, id, me.id);
  });
}

export async function markStepDoneAction(projectId: string, stageId: string, note: string) {
  return runAction("projects.steps", async (me) => {
    const project = uuid.parse(projectId);
    const stage = uuid.parse(stageId);
    const owned = await stepTickedFromInvoicing(db, project, stage);
    if (owned) throw new UserFacingError(`"${owned}" is ticked from the Invoicing section on this project, once the work behind it is done. It cannot be marked done from the steps list while Invoicing is switched on.`);
    await markStepDone(db, project, stage, me.id, z.string().max(300).parse(note ?? ""));
    return {};
  });
}

export async function moveStepBackAction(projectId: string, stageId: string, reason: string) {
  return runAction("projects.steps", async (me) => {
    await moveStepBack(db, uuid.parse(projectId), uuid.parse(stageId), me.id, reason);
    return {};
  });
}

/** Takes the tick off one step (the ones the ERP ticked by itself); the later steps stay as they are. */
export async function untickStepAction(projectId: string, stageId: string, reason: string) {
  return runAction("projects.steps", async (me) => {
    await untickStep(db, uuid.parse(projectId), uuid.parse(stageId), me.id, reason);
    return {};
  });
}

export async function setPromiseDateAction(projectId: string, date: string, reason: string) {
  return runAction("projects.edit", async (me) => {
    await setPromiseDate(db, uuid.parse(projectId), day.parse(date), me.id, reason);
    return {};
  });
}

export async function holdProjectAction(projectId: string, reason: string) {
  return runAction("projects.edit", async (me) => {
    await holdProject(db, uuid.parse(projectId), me.id, reason);
    return {};
  });
}

export async function resumeProjectAction(projectId: string, reason: string) {
  return runAction("projects.edit", async (me) => {
    await resumeProject(db, uuid.parse(projectId), me.id, reason);
    return {};
  });
}

export async function setOutsourcedAction(projectId: string, outsourced: boolean, reason: string) {
  return runAction("projects.edit", async (me) => {
    await setProjectOutsourced(db, uuid.parse(projectId), z.boolean().parse(outsourced), me.id, reason);
    return {};
  });
}

/** Asks to cancel the project (approval table row 4: the HOD asks, then the AGM, then the MD). The table says who may ask. */
export async function askCancelProjectAction(projectId: string, reason: string) {
  return runAction("projects.edit", async (me) => {
    const r = await askProjectCancel(db, uuid.parse(projectId), me.id, reason);
    return { requestId: r.requestId };
  });
}
