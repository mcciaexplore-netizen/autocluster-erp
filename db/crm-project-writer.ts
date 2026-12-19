/**
 * The Project board: a won enquiry becomes a project that moves through the steps from material in to payment (and customer feedback).
 * Outsourced (OS) jobs also pass through the extra outsourced steps. Kept free of Next.js imports.
 *
 * Rules enforced here:
 * - Only a Won enquiry can start a project, and only once (a closed project can be reopened).
 * - An in-house project may not be put in an outsourced-only step; an outsourced one may be in any step.
 * - Every change is written to the enquiry's history.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { UserFacingError } from "./quote-writer";
import { crmStages, leads, projectStages, type ProjectStage } from "./schema";

async function lockLead(tx: Tx, leadId: string) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
  if (!lead || lead.deletedAt) throw new UserFacingError("This enquiry could not be found. It may have been deleted.");
  return lead;
}

const orderedStages = (tx: DB | Tx) => tx.select().from(projectStages).orderBy(asc(projectStages.sortOrder), asc(projectStages.createdAt));

/** The first step a project may be in. */
const firstFor = (stages: ProjectStage[], outsourced: boolean) => stages.find((s) => outsourced || s.path === "ALL");

/** Starts the project of a won enquiry, in the first step of its path. */
export async function startProject(db: DB | Tx, leadId: string, opts: { outsourced?: boolean } = {}) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    const [stage] = await tx.select({ type: crmStages.type, name: crmStages.name }).from(crmStages).where(eq(crmStages.id, lead.stageId));
    if (stage?.type !== "WON") throw new UserFacingError("A project can start only when the enquiry is won. Please move it to Won first.");
    if (lead.projectStageId && !lead.projectClosedAt) throw new UserFacingError("The project has already started.");
    const stages = await orderedStages(tx);
    if (!stages.length) throw new UserFacingError("There are no project steps yet. Please add ACDRI's stages in Settings > CRM first.");
    const outsourced = !!opts.outsourced;
    const first = firstFor(stages, outsourced)!;
    const now = new Date();
    await tx.update(leads).set({ isOutsourced: outsourced, projectStageId: first.id, projectStartedAt: now, projectClosedAt: null }).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "PROJECT", `Project started${outsourced ? " (outsourced job)" : ""}: ${first.name}`, { to: first.name, outsourced });
    return { stageId: first.id, stageName: first.name };
  });
}

/** Moves a project to another step. */
export async function moveProject(db: DB | Tx, leadId: string, toStageId: string) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    if (!lead.projectStageId) throw new UserFacingError("This enquiry has no project yet. Please start the project first.");
    if (lead.projectClosedAt) throw new UserFacingError("This project is closed. Please reopen it to move it.");
    const stages = await orderedStages(tx);
    const to = stages.find((s) => s.id === toStageId);
    if (!to) throw new UserFacingError("That project step no longer exists. Please refresh the page.");
    const from = stages.find((s) => s.id === lead.projectStageId);
    if (to.id === lead.projectStageId) return { changed: false, toName: to.name };
    if (to.path === "OUTSOURCED" && !lead.isOutsourced) throw new UserFacingError(`“${to.name}” is only for outsourced jobs. This is an in-house job.`);
    await tx.update(leads).set({ projectStageId: to.id }).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "PROJECT", `Project moved from ${from?.name ?? "a deleted step"} to ${to.name}`, { from: from?.name ?? null, to: to.name });
    return { changed: true, toName: to.name };
  });
}

/** Marks a job as outsourced (or in-house again). Turning outsourced off while it sits in an outsourced-only step moves it to the first in-house step. */
export async function setOutsourced(db: DB | Tx, leadId: string, outsourced: boolean) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    if (lead.isOutsourced === outsourced) return { changed: false };
    const patch: Partial<typeof leads.$inferInsert> = { isOutsourced: outsourced };
    let extra = "";
    if (!outsourced && lead.projectStageId) {
      const stages = await orderedStages(tx);
      const here = stages.find((s) => s.id === lead.projectStageId);
      if (here?.path === "OUTSOURCED") {
        const first = firstFor(stages, false);
        if (!first) throw new UserFacingError("There is no in-house project step to move it to. Please add one in Settings > CRM.");
        patch.projectStageId = first.id;
        extra = `, moved to ${first.name}`;
      }
    }
    await tx.update(leads).set(patch).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "PROJECT", `Job marked as ${outsourced ? "outsourced" : "in-house"}${extra}`, { outsourced });
    return { changed: true };
  });
}

/** Closes a finished project (payment received and feedback taken). It leaves the Project board. */
export async function closeProject(db: DB | Tx, leadId: string) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    if (!lead.projectStageId) throw new UserFacingError("This enquiry has no project.");
    if (lead.projectClosedAt) throw new UserFacingError("This project is already closed.");
    await tx.update(leads).set({ projectClosedAt: new Date() }).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "PROJECT", "Project closed");
  });
}

export async function reopenProject(db: DB | Tx, leadId: string) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    if (!lead.projectClosedAt) throw new UserFacingError("This project is not closed.");
    await tx.update(leads).set({ projectClosedAt: null }).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "PROJECT", "Project reopened");
  });
}

/** Won enquiries that have not started a project yet (for the "Start a project" list). */
export async function wonWithoutProject(db: DB | Tx) {
  return db
    .select({ id: leads.id, leadNo: leads.leadNo, title: leads.title, companyName: leads.companyName, wonAt: leads.wonAt })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(and(isNull(leads.deletedAt), eq(crmStages.type, "WON"), isNull(leads.projectStageId)))
    .orderBy(asc(leads.wonAt));
}
