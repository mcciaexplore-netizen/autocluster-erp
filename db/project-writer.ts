/**
 * Projects (Module 5): a confirmed enquiry becomes a project that moves along the Project board from Material in to Payment.
 *
 * - A project opens when the customer's confirmation (PO, email or advance) is recorded on the enquiry, or when someone presses "Open
 *   project". Its reference is the accepted quotation's number (no new number series). One project per enquiry.
 * - Its steps are the project steps of Settings > CRM that have a board column (Settings > Projects); an outsourced job also has the
 *   outsourced-only steps. A step is marked done by the person its owner level (or named owner) says; moving a step back needs a reason.
 * - The promise date can be changed only with a reason; hold, resume, in-house or outsourced all go on the timeline (project_events,
 *   kept for good) and in the History pop-up (the Activity log).
 * - Cancelling goes through the approval table (row 4: the HOD asks, then the AGM, then the MD).
 *
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { byColumnThenOrder, columnOfStage, DEFAULT_COLUMNS, mayActOnStep, skippedAheadOf, stepsFor, stepsToReopen, withoutLabSteps, type Actor, type StageLike } from "@/lib/projects/board";
import { cleanReason, withReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { loadDirectory } from "./org-writer";
import { raiseFlow, whoIs } from "./flow-writer";
import { logLeadEvent } from "./lead-writer";
import { joinLeadInwards } from "./lead-inward-writer";
import { syncProjectSteps } from "./project-auto-steps";
import { UserFacingError } from "./quote-writer";
import { wholeVendorLeads } from "./vendor-parts-read";
import {
  appUsers,
  crmCompanies,
  leadDepartments,
  leads,
  projectColumns,
  projectEvents,
  projectSettings,
  projectStages,
  projectSteps,
  projects,
  quotations,
  type Project,
  type ProjectSettings,
} from "./schema";

export const PROJECT_ENTITY = "project";
const AREA = "Projects";

export interface Doer {
  id: string | null;
  name: string;
}

/** Who ticked a step nobody pressed: the ERP itself, because the work behind it is done (db/project-auto-steps.ts). */
export const AUTO_DOER: Doer = { id: null, name: "Automatic" };

export async function doerOf(db: DB | Tx, userId: string | null): Promise<Doer> {
  if (!userId) return { id: null, name: "System" };
  const [u] = await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return { id: userId, name: u?.n ?? "Someone" };
}

export interface EventInput {
  kind: string;
  summary: string;
  reason?: string | null;
  by: Doer;
  promiseDate?: string | null;
  data?: Record<string, unknown> | null;
  /** Where the History pop-up finds it (the project by default). */
  entity?: { type: string; id: string };
}

/** One thing that happened on a project: on its timeline (kept for good) and in the Activity log (the History pop-up). */
export async function recordEvent(tx: DB | Tx, projectId: string, e: EventInput) {
  await tx.insert(projectEvents).values({
    projectId,
    kind: e.kind,
    byUserId: e.by.id,
    byName: e.by.name,
    summary: e.summary,
    reason: e.reason ?? null,
    promiseDate: e.promiseDate ?? null,
    data: e.data ?? null,
  });
  await reportActivity(tx, {
    area: AREA,
    action: e.kind.toLowerCase().replace(/_/g, " "),
    summary: e.reason ? withReason(e.summary, e.reason) : e.summary,
    entityType: e.entity?.type ?? PROJECT_ENTITY,
    entityId: e.entity?.id ?? projectId,
  });
}

// ---- Settings and set-up -------------------------------------------------------------------------------------------------------

export async function getProjectSettings(db: DB | Tx): Promise<ProjectSettings> {
  const [row] = await db.select().from(projectSettings).where(eq(projectSettings.id, 1));
  if (row) return row;
  await db.insert(projectSettings).values({ id: 1 }).onConflictDoNothing();
  const [again] = await db.select().from(projectSettings).where(eq(projectSettings.id, 1));
  return again;
}

/** The board's columns, left to right (the standard ones when none are stored yet). */
export async function projectColumnsInOrder(db: DB | Tx): Promise<{ key: string; name: string; sortOrder: number }[]> {
  const rows = await db.select().from(projectColumns).orderBy(asc(projectColumns.sortOrder), asc(projectColumns.key));
  return rows.length ? rows : DEFAULT_COLUMNS;
}

/**
 * Adds the "Work at the vendor" step an outsourced job needs, next to the other outsourced steps, if it is not there. Safe to repeat.
 * Does nothing until ACDRI's project steps have been set up (Settings > CRM).
 */
export async function ensureProjectDefaults(tx: DB | Tx): Promise<{ added: boolean }> {
  const stages = await tx.select().from(projectStages).orderBy(asc(projectStages.sortOrder));
  if (!stages.length || stages.some((s) => s.key === "os_work_at_vendor")) return { added: false };
  const after = stages.find((s) => s.key === "os_material_dispatch") ?? stages.find((s) => s.key === "os_vendor_po");
  if (!after) return { added: false };
  await tx.update(projectStages).set({ sortOrder: sql`${projectStages.sortOrder} + 1` }).where(gt(projectStages.sortOrder, after.sortOrder));
  await tx.insert(projectStages).values({ key: "os_work_at_vendor", name: "Work at the vendor", color: "teal", path: "OUTSOURCED", ownerLevel: 9, sortOrder: after.sortOrder + 1 });
  return { added: true };
}

// ---- Reading what a project is made of --------------------------------------------------------------------------------------------

export interface OrderedStep extends StageLike {
  stageId: string;
  status: string;
  column: string | null;
  step: typeof projectSteps.$inferSelect | null;
}

/** The project's steps in board order (column by column), each with its stage and its own row (null until created). */
export async function orderedStepsOf(tx: DB | Tx, p: Pick<Project, "id" | "isOutsourced">): Promise<OrderedStep[]> {
  const [stages, cols, rows] = await Promise.all([
    tx.select().from(projectStages).orderBy(asc(projectStages.sortOrder)),
    projectColumnsInOrder(tx),
    tx.select().from(projectSteps).where(eq(projectSteps.projectId, p.id)),
  ]);
  const byStage = new Map(rows.map((r) => [r.stageId, r]));
  const [own] = p.isOutsourced ? await tx.select({ leadId: projects.leadId }).from(projects).where(eq(projects.id, p.id)) : [];
  const whole = own ? (await wholeVendorLeads(tx, [own.leadId])).has(own.leadId) : false;
  const steps = stepsFor(stages, p.isOutsourced, cols)
    .sort(byColumnThenOrder(cols))
    .map((s) => ({ ...s, stageId: s.id, status: byStage.get(s.id)?.status ?? "PENDING", column: columnOfStage(s), step: byStage.get(s.id) ?? null }));
  return withoutLabSteps(steps, whole);
}

/** The departments a project belongs to: the enquiry's departments and the project's own. */
export async function projectDepts(tx: DB | Tx, p: Pick<Project, "leadId" | "deptCode">): Promise<string[]> {
  const rows = await tx.select({ c: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, p.leadId));
  return [...new Set([...(p.deptCode ? [p.deptCode] : []), ...rows.map((r) => r.c)])];
}

async function lockProject(tx: Tx, projectId: string): Promise<Project> {
  const [p] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
  if (!p) throw new UserFacingError("This project could not be found.");
  return p;
}

/** Makes sure every step of the project has its row, and brings the project's current step, status and its enquiry's pointer up to date. */
export async function refreshProject(tx: Tx, projectId: string, by: Doer): Promise<{ currentStageId: string | null }> {
  const p = await lockProject(tx, projectId);
  const steps = await orderedStepsOf(tx, p);
  const missing = steps.filter((s) => !s.step);
  if (missing.length) await tx.insert(projectSteps).values(missing.map((s) => ({ projectId, stageId: s.stageId }))).onConflictDoNothing();
  const current = steps.find((s) => s.status !== "DONE") ?? null;
  const patch: Partial<typeof projects.$inferInsert> = { currentStageId: current?.stageId ?? null, updatedAt: new Date() };
  const leadPatch: Partial<typeof leads.$inferInsert> = { projectStageId: current?.stageId ?? steps.at(-1)?.stageId ?? null, isOutsourced: p.isOutsourced };
  if (p.status === "ACTIVE" && steps.length && !current) {
    patch.status = "CLOSED";
    patch.closedAt = new Date();
    leadPatch.projectClosedAt = patch.closedAt;
    await recordEvent(tx, projectId, { kind: "CLOSED", summary: "Every step is done. The project is closed.", by });
  } else if (p.status === "CLOSED" && current) {
    patch.status = "ACTIVE";
    patch.closedAt = null;
    leadPatch.projectClosedAt = null;
    await recordEvent(tx, projectId, { kind: "REOPENED", summary: "A step was reopened. The project is active again.", by });
  }
  await tx.update(projects).set(patch).where(eq(projects.id, projectId));
  await tx.update(leads).set(leadPatch).where(eq(leads.id, p.leadId));
  return { currentStageId: current?.stageId ?? null };
}

// ---- Opening a project ------------------------------------------------------------------------------------------------------------

/** The quotation a project is named after: the accepted one, else the latest that is still alive. */
export async function pickQuotation(tx: DB | Tx, leadId: string) {
  const rows = await tx
    .select({ id: quotations.id, quoteNo: quotations.quoteNo, status: quotations.status, deptCode: quotations.deptCode, companyId: quotations.companyId, leadTimeDays: quotations.leadTimeDays })
    .from(quotations)
    .where(and(eq(quotations.leadId, leadId), isNull(quotations.deletedAt), isNull(quotations.cancelledAt)))
    .orderBy(asc(quotations.createdAt));
  return rows.filter((r) => r.status === "ACCEPTED").at(-1) ?? rows.at(-1) ?? null;
}

export interface OpenResult {
  id: string;
  created: boolean;
}

/**
 * Opens the project of a confirmed enquiry. Safe to call again: an enquiry that already has a project gets that project back.
 * `by` is the person who pressed the button, or null when it opened by itself when the confirmation was saved.
 */
export async function openProject(db: DB | Tx, leadId: string, byUserId: string | null): Promise<OpenResult> {
  return db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt))).for("update");
    if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been deleted.");
    const [existing] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.leadId, leadId));
    if (existing) return { id: existing.id, created: false };
    if (!lead.confirmedAt) throw new UserFacingError("This enquiry is not confirmed yet. A project opens once the customer has confirmed with a PO, an email or an advance.");
    await ensureProjectDefaults(tx);
    const stages = await tx.select({ n: sql<number>`count(*)::int` }).from(projectStages);
    if (!stages[0]?.n) throw new UserFacingError("There are no project steps yet. Please add the project steps in Settings > CRM first.");
    const by = await doerOf(tx, byUserId);
    const q = await pickQuotation(tx, leadId);
    const depts = await tx.select({ c: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, leadId)).orderBy(asc(leadDepartments.deptCode));
    const deptCode = q?.deptCode ?? depts[0]?.c ?? null;
    let ownerUserId: string | null = null;
    if (lead.assignedTo) {
      const [u] = await tx.select({ id: appUsers.id }).from(appUsers).where(eq(appUsers.teamMemberId, lead.assignedTo));
      ownerUserId = u?.id ?? null;
    }
    const [p] = await tx
      .insert(projects)
      .values({
        leadId,
        quotationId: q?.id ?? null,
        companyId: lead.companyId,
        ref: q?.quoteNo ?? lead.leadNo,
        deptCode,
        isOutsourced: lead.isOutsourced,
        ownerUserId,
        confirmedVia: lead.confirmationKind,
        confirmedNote: lead.confirmationNote,
        confirmedAt: lead.confirmedAt,
        openedBy: byUserId,
      })
      .returning();
    await tx.update(leads).set({ projectStartedAt: new Date(), projectClosedAt: null }).where(eq(leads.id, leadId));
    const via = lead.confirmationKind === "PO" ? "a purchase order" : lead.confirmationKind === "EMAIL" ? "an email" : lead.confirmationKind === "ADVANCE" ? "an advance" : "their confirmation";
    await recordEvent(tx, p.id, {
      kind: "OPENED",
      summary: `Project opened (${q ? `quotation ${q.quoteNo}` : `enquiry ${lead.leadNo}; no quotation yet`}${lead.isOutsourced ? ", outsourced job" : ", in-house job"}). The customer confirmed with ${via}.`,
      by,
    });
    await joinLeadInwards(tx, leadId, p.id, by);
    await refreshProject(tx, p.id, by);
    await syncProjectSteps(tx, p.id);
    await logLeadEvent(tx, leadId, "PROJECT", `Project opened${q ? ` (${q.quoteNo})` : ""}`, { projectId: p.id });
    return { id: p.id, created: true };
  });
}

/** When a quotation of an enquiry is accepted, a project that is already open takes its number as its reference. */
export async function linkAcceptedQuotation(tx: DB | Tx, leadId: string, quotationId: string, quoteNo: string, byUserId: string | null) {
  const [p] = await tx.select().from(projects).where(eq(projects.leadId, leadId));
  if (!p || p.quotationId === quotationId) return;
  const by = await doerOf(tx, byUserId);
  await tx.update(projects).set({ quotationId, ref: quoteNo, updatedAt: new Date() }).where(eq(projects.id, p.id));
  await recordEvent(tx, p.id, { kind: "REFERENCE", summary: `The accepted quotation is ${quoteNo}. It is now this project's reference (it was ${p.ref}).`, by });
}

// ---- Steps ---------------------------------------------------------------------------------------------------------------------

/** The person's levels and departments from the organisation directory, in the shape the board rules use. */
export async function actorOf(db: DB | Tx, userId: string): Promise<Actor> {
  const w = whoIs(userId, await loadDirectory(db));
  return { userId, levels: w.levels, deptCodes: w.deptCodes };
}

/** May this person mark this step done or move it back? (The step's owner: see lib/projects/board.ts mayActOnStep.) */
export async function mayActOnProjectStep(db: DB | Tx, projectId: string, stageId: string, userId: string): Promise<boolean> {
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  const [s] = await db.select().from(projectStages).where(eq(projectStages.id, stageId));
  if (!p || !s) return false;
  return mayActOnStep(s, await actorOf(db, userId), await projectDepts(db, p));
}

function notOpenProblem(p: Project): string | null {
  if (p.status === "CANCELLED") return "This project was cancelled, so it can't be changed.";
  if (p.status === "ON_HOLD") return "This project is on hold. Please resume it first.";
  return null;
}

async function stepAction(tx: Tx, projectId: string, stageId: string, userId: string) {
  const p = await lockProject(tx, projectId);
  const problem = notOpenProblem(p);
  if (problem) throw new UserFacingError(problem);
  const steps = await orderedStepsOf(tx, p);
  const s = steps.find((x) => x.stageId === stageId);
  if (!s) throw new UserFacingError("That step is not part of this project.");
  if (!mayActOnStep(s, await actorOf(tx, userId), await projectDepts(tx, p))) throw new UserFacingError("This step belongs to someone else. Only the owner of a step can mark it done or move it back.");
  return { p, steps, s };
}

/** Marks a step done: who and when are kept. The project moves on to its next step. */
export async function markStepDone(db: DB | Tx, projectId: string, stageId: string, userId: string, note?: string | null) {
  return db.transaction(async (tx) => {
    const { s, steps } = await stepAction(tx, projectId, stageId, userId);
    if (s.status === "DONE") throw new UserFacingError("This step is already done.");
    const skipped = skippedAheadOf(steps, stageId);
    const by = await doerOf(tx, userId);
    const text = (note ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null;
    await tx
      .insert(projectSteps)
      .values({ projectId, stageId, status: "DONE", doneBy: userId, doneByName: by.name, doneAt: new Date(), note: text })
      .onConflictDoUpdate({ target: [projectSteps.projectId, projectSteps.stageId], set: { status: "DONE", doneBy: userId, doneByName: by.name, doneAt: new Date(), note: text } });
    await recordEvent(tx, projectId, { kind: "STEP_DONE", summary: `${s.name} was marked done.${text ? ` ${text}` : ""}`, by, data: { stageId, step: s.name, skippedAhead: skipped } });
    await refreshProject(tx, projectId, by);
  });
}

/** Moves the project back to a done step: that step and every later step become pending again. Needs a reason. */
export async function moveStepBack(db: DB | Tx, projectId: string, stageId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const { steps, s } = await stepAction(tx, projectId, stageId, userId);
    if (s.status !== "DONE") throw new UserFacingError("Only a step that is done can be moved back to.");
    const reopen = stepsToReopen(steps, stageId).filter((x) => x.status === "DONE");
    const by = await doerOf(tx, userId);
    await tx
      .update(projectSteps)
      .set({ status: "PENDING", doneBy: null, doneByName: null, doneAt: null, note: null })
      .where(and(eq(projectSteps.projectId, projectId), inArray(projectSteps.stageId, reopen.map((x) => x.stageId))));
    await recordEvent(tx, projectId, { kind: "STEP_BACK", summary: `Moved back to ${s.name}${reopen.length > 1 ? ` (${reopen.length} steps are open again)` : ""}.`, reason: why.reason, by, data: { stageId, step: s.name } });
    await refreshProject(tx, projectId, by);
  });
}

/** Marks steps done on behalf of the module that just did their work (material in, delivery): only those still pending, no owner check. */
export async function completeStepsByKey(tx: Tx, projectId: string, keys: readonly string[], by: Doer, note: string) {
  const p = await lockProject(tx, projectId);
  if (p.status !== "ACTIVE" && p.status !== "CLOSED") return;
  const steps = await orderedStepsOf(tx, p);
  const todo = steps.filter((s) => s.key && keys.includes(s.key) && s.status !== "DONE");
  const doneNow = new Set<string>();
  for (const s of todo) {
    const skipped = skippedAheadOf(steps, s.stageId, doneNow);
    doneNow.add(s.stageId);
    await tx
      .insert(projectSteps)
      .values({ projectId, stageId: s.stageId, status: "DONE", doneBy: by.id, doneByName: by.name, doneAt: new Date(), note })
      .onConflictDoUpdate({ target: [projectSteps.projectId, projectSteps.stageId], set: { status: "DONE", doneBy: by.id, doneByName: by.name, doneAt: new Date(), note } });
    await recordEvent(tx, projectId, { kind: "STEP_DONE", summary: `${s.name} was ${by === AUTO_DOER ? "ticked automatically" : "marked done"}. ${note}`, by, data: { stageId: s.stageId, step: s.name, skippedAhead: skipped } });
  }
  if (todo.length) await refreshProject(tx, projectId, by);
}

const PENDING = { status: "PENDING", doneBy: null, doneByName: null, doneAt: null, note: null };

/** Opens one step again and leaves the later ones as they are. Needs a reason. The ERP does not tick it again by itself: it is the owner's now. */
export async function untickStep(db: DB | Tx, projectId: string, stageId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const { s } = await stepAction(tx, projectId, stageId, userId);
    if (s.status !== "DONE") throw new UserFacingError("This step is not ticked.");
    const by = await doerOf(tx, userId);
    await tx.update(projectSteps).set(PENDING).where(and(eq(projectSteps.projectId, projectId), eq(projectSteps.stageId, stageId)));
    await recordEvent(tx, projectId, { kind: "STEP_UNTICKED", summary: `${s.name} was unticked.`, reason: why.reason, by, data: { stageId, step: s.name } });
    await refreshProject(tx, projectId, by);
  });
}

/** The work behind a step the ERP ticked is undone (an invoice cancelled, a payment removed): the tick goes too. */
export async function untickAutoStep(tx: Tx, projectId: string, s: Pick<OrderedStep, "stageId" | "name">) {
  await tx.update(projectSteps).set(PENDING).where(and(eq(projectSteps.projectId, projectId), eq(projectSteps.stageId, s.stageId)));
  await recordEvent(tx, projectId, { kind: "STEP_UNTICKED", summary: `${s.name} was unticked automatically: the work behind it is no longer complete.`, by: AUTO_DOER, data: { stageId: s.stageId, step: s.name } });
  await refreshProject(tx, projectId, AUTO_DOER);
}

// ---- The promise date, hold, in-house or outsourced ---------------------------------------------------------------------------

const isoDay = /^\d{4}-\d{2}-\d{2}$/;

/** Sets or changes the promise date. The first time needs no reason; any change after that does. */
export async function setPromiseDate(db: DB | Tx, projectId: string, date: string, userId: string, reason?: string | null) {
  if (!isoDay.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new UserFacingError("Please choose the promise date.");
  return db.transaction(async (tx) => {
    const p = await lockProject(tx, projectId);
    const problem = notOpenProblem(p);
    if (problem) throw new UserFacingError(problem);
    if (p.promiseDate === date) return;
    let why: string | null = null;
    if (p.promiseDate) {
      const r = cleanReason(reason);
      if (!r.ok) throw new UserFacingError(`The promise date is already set. ${r.message}`);
      why = r.reason;
    }
    const by = await doerOf(tx, userId);
    await tx.update(projects).set({ promiseDate: date, updatedAt: new Date() }).where(eq(projects.id, projectId));
    await recordEvent(tx, projectId, {
      kind: "PROMISE",
      summary: p.promiseDate ? `Promise date changed from ${p.promiseDate} to ${date}.` : `Promise date set to ${date}.`,
      reason: why,
      by,
      promiseDate: date,
      data: { from: p.promiseDate, to: date },
    });
  });
}

export async function holdProject(db: DB | Tx, projectId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const p = await lockProject(tx, projectId);
    if (p.status === "ON_HOLD") throw new UserFacingError("This project is already on hold.");
    if (p.status !== "ACTIVE") throw new UserFacingError(p.status === "CANCELLED" ? "This project was cancelled." : "This project is closed.");
    const by = await doerOf(tx, userId);
    await tx.update(projects).set({ status: "ON_HOLD", holdReason: why.reason, heldAt: new Date(), updatedAt: new Date() }).where(eq(projects.id, projectId));
    await recordEvent(tx, projectId, { kind: "HOLD", summary: "Project put on hold.", reason: why.reason, by });
  });
}

export async function resumeProject(db: DB | Tx, projectId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const p = await lockProject(tx, projectId);
    if (p.status !== "ON_HOLD") throw new UserFacingError("This project is not on hold.");
    const by = await doerOf(tx, userId);
    await tx.update(projects).set({ status: "ACTIVE", holdReason: null, heldAt: null, updatedAt: new Date() }).where(eq(projects.id, projectId));
    await recordEvent(tx, projectId, { kind: "RESUME", summary: "Project resumed.", reason: why.reason, by });
    await syncProjectSteps(tx, projectId); // what was finished while it was on hold
  });
}

export async function setProjectOutsourced(db: DB | Tx, projectId: string, outsourced: boolean, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const p = await lockProject(tx, projectId);
    const problem = notOpenProblem(p);
    if (problem) throw new UserFacingError(problem);
    if (p.isOutsourced === outsourced) return;
    if (outsourced) await ensureProjectDefaults(tx);
    const by = await doerOf(tx, userId);
    await tx.update(projects).set({ isOutsourced: outsourced, updatedAt: new Date() }).where(eq(projects.id, projectId));
    await recordEvent(tx, projectId, { kind: "OUTSOURCED", summary: outsourced ? "Marked as an outsourced job: the outsourced steps were added." : "Marked as an in-house job: the outsourced steps were left out.", reason: why.reason, by });
    await refreshProject(tx, projectId, by);
    await syncProjectSteps(tx, projectId);
  });
}

// ---- Cancelling (approval table row 4) --------------------------------------------------------------------------------------------

/** The HOD asks to cancel; the AGM and then the MD decide (the approval table). The project stays as it is until it is approved. */
export async function askProjectCancel(db: DB | Tx, projectId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const p = await lockProject(tx, projectId);
    if (p.status === "CANCELLED") throw new UserFacingError("This project is already cancelled.");
    if (p.status === "CLOSED") throw new UserFacingError("This project is closed. A closed project can't be cancelled.");
    const [c] = p.companyId ? await tx.select({ n: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, p.companyId)) : [];
    const req = await raiseFlow(tx, {
      ruleKey: "project_cancel",
      subjectKind: "project_cancel",
      subjectId: p.id,
      subjectLabel: `Project ${p.ref}`,
      link: `/projects/${p.id}`,
      deptCode: p.deptCode,
      summary: `Cancel project ${p.ref}${c ? ` (${c.n})` : ""}`,
      reason: why.reason,
      requestedBy: userId,
    });
    const by = await doerOf(tx, userId);
    await tx.update(projects).set({ cancelRequestId: req.id, updatedAt: new Date() }).where(eq(projects.id, projectId));
    await recordEvent(tx, projectId, { kind: "CANCEL_ASKED", summary: "Asked to cancel the project. It waits for the AGM and the MD.", reason: why.reason, by });
    return { requestId: req.id };
  });
}

/** The approval was given: the project is cancelled, with the reason it was asked for. */
export async function applyProjectCancel(tx: Tx, projectId: string, reason: string, requestedBy: string) {
  const p = await lockProject(tx, projectId);
  if (p.status === "CANCELLED") return;
  const by = await doerOf(tx, requestedBy);
  await tx.update(projects).set({ status: "CANCELLED", cancelReason: reason, cancelledAt: new Date(), cancelRequestId: null, updatedAt: new Date() }).where(eq(projects.id, projectId));
  await recordEvent(tx, projectId, { kind: "CANCELLED", summary: "The project was cancelled (approved).", reason, by: { id: null, name: "Approval" }, data: { askedBy: by.name } });
}

/** The request was refused or withdrawn: the project carries on, and says so. */
export async function cancelRefused(tx: Tx, projectId: string, why: "rejected" | "withdrawn") {
  const [p] = await tx.select().from(projects).where(eq(projects.id, projectId));
  if (!p) return;
  await tx.update(projects).set({ cancelRequestId: null, updatedAt: new Date() }).where(eq(projects.id, projectId));
  await recordEvent(tx, projectId, { kind: "CANCEL_REFUSED", summary: why === "rejected" ? "The request to cancel the project was not approved. The project carries on." : "The request to cancel the project was withdrawn.", by: { id: null, name: "Approval" } });
}

export const todayForProjects = () => todayInIndia();
