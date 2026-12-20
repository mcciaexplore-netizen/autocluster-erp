/**
 * The plan of a department for a project (Module 5): what is planned on which facility and day.
 *
 * - Only the head of the department changes the plan, and every change has a reason (the Reason dialog). The History pop-up of the plan
 *   shows every reschedule.
 * - "Start test" stamps the date and time and locks the plan. Nothing is changed in the past.
 * - A change after a test started, or on a day that has already passed, is a special issue: the Execution team asks for it through the
 *   approval table (row 7). Any other change the Execution team wants goes through row 6. An approved request is applied by the flow hook.
 *
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq } from "drizzle-orm";
import { changeProblem, describeChange, isBackdated, routeOf, RULE_OF_ROUTE, SPECIAL_PREFIX, type PlanChange } from "@/lib/projects/plan";
import { cleanReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { raiseFlow } from "./flow-writer";
import { loadDirectory } from "./org-writer";
import { doerOf, recordEvent, type Doer } from "./project-writer";
import { UserFacingError } from "./quote-writer";
import { crmLeadEmails, projectPlanEntries, projectPlanNotes, projectPlans, projects, quoteFacilities, type FlowRequest } from "./schema";

export const PLAN_ENTITY = "project_plan";

/** Is this person the head of the department (the one who changes its plan)? */
export async function isHeadOf(db: DB | Tx, userId: string, deptCode: string): Promise<boolean> {
  const dir = await loadDirectory(db);
  return !!dir.heads.get(deptCode)?.includes(userId);
}

export type PlanTarget = { planId: string } | { projectId: string; deptCode: string };

async function resolvePlan(tx: Tx, target: PlanTarget) {
  if ("planId" in target) {
    const [plan] = await tx.select().from(projectPlans).where(eq(projectPlans.id, target.planId)).for("update");
    if (!plan) throw new UserFacingError("This plan could not be found.");
    return plan;
  }
  const [have] = await tx.select().from(projectPlans).where(and(eq(projectPlans.projectId, target.projectId), eq(projectPlans.deptCode, target.deptCode))).for("update");
  if (have) return have;
  const [made] = await tx.insert(projectPlans).values({ projectId: target.projectId, deptCode: target.deptCode }).onConflictDoNothing().returning();
  if (made) return made;
  const [again] = await tx.select().from(projectPlans).where(and(eq(projectPlans.projectId, target.projectId), eq(projectPlans.deptCode, target.deptCode))).for("update");
  return again;
}

async function liveProject(tx: Tx, projectId: string) {
  const [p] = await tx.select().from(projects).where(eq(projects.id, projectId));
  if (!p) throw new UserFacingError("This project could not be found.");
  if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled, so its plan can't be changed.");
  if (p.status === "CLOSED") throw new UserFacingError("This project is closed, so its plan can't be changed.");
  return p;
}

async function entryOf(tx: Tx, planId: string, entryId: string | undefined) {
  if (!entryId) throw new UserFacingError("Please choose the activity.");
  const [e] = await tx.select().from(projectPlanEntries).where(and(eq(projectPlanEntries.id, entryId), eq(projectPlanEntries.planId, planId))).for("update");
  if (!e || e.status === "REMOVED") throw new UserFacingError("This activity could not be found. It may have been removed.");
  return e;
}

async function facilityOf(tx: Tx, deptCode: string, facilityId: string | null | undefined) {
  if (!facilityId) return null;
  const [f] = await tx.select().from(quoteFacilities).where(and(eq(quoteFacilities.id, facilityId), eq(quoteFacilities.deptCode, deptCode)));
  if (!f) throw new UserFacingError("Please choose a facility of this department.");
  return f;
}

/** Writes the change itself (no checks about who or when: callers did those). Returns one line saying what was done. */
async function writeChange(tx: Tx, plan: typeof projectPlans.$inferSelect, c: PlanChange, userId: string | null): Promise<string> {
  if (c.op === "ADD") {
    const f = await facilityOf(tx, plan.deptCode, c.facilityId);
    const fname = f?.name ?? "No facility chosen";
    await tx.insert(projectPlanEntries).values({ planId: plan.id, facilityId: f?.id ?? null, facilityName: fname, activity: c.activity!.replace(/\s+/g, " ").trim().slice(0, 300), planDate: c.planDate!, startsAt: c.startsAt || null, endsAt: c.endsAt || null, note: c.note?.trim().slice(0, 500) || null, createdBy: userId });
    return describeChange(c, fname);
  }
  const e = await entryOf(tx, plan.id, c.entryId);
  const now = { activity: e.activity, planDate: e.planDate, facilityName: e.facilityName };
  if (c.op === "REMOVE") {
    await tx.update(projectPlanEntries).set({ status: "REMOVED", updatedAt: new Date() }).where(eq(projectPlanEntries.id, e.id));
    return describeChange(c, e.facilityName, now);
  }
  const f = c.facilityId === undefined ? null : await facilityOf(tx, plan.deptCode, c.facilityId);
  await tx
    .update(projectPlanEntries)
    .set({ planDate: c.planDate!, startsAt: c.startsAt === undefined ? e.startsAt : c.startsAt || null, endsAt: c.endsAt === undefined ? e.endsAt : c.endsAt || null, ...(c.facilityId !== undefined ? { facilityId: f?.id ?? null, facilityName: f?.name ?? "No facility chosen" } : {}), updatedAt: new Date() })
    .where(eq(projectPlanEntries.id, e.id));
  return describeChange(c, f?.name ?? e.facilityName, now);
}

async function datesTouched(tx: Tx, planId: string, c: PlanChange): Promise<(string | null)[]> {
  if (c.op === "ADD") return [c.planDate ?? null];
  const e = await entryOf(tx, planId, c.entryId);
  return [e.planDate, c.op === "MOVE" ? (c.planDate ?? null) : null];
}

/**
 * The head of the department changes the plan. Refused, with the way to ask, when the plan is locked (a test started) or the change touches a
 * day that has passed: those are special issues asked for by the Execution team.
 */
export async function changePlanDirect(db: DB, target: PlanTarget, c: PlanChange, userId: string, reason: string, today: string = todayInIndia()) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  const bad = changeProblem(c);
  if (bad) throw new UserFacingError(bad);
  return db.transaction(async (tx) => {
    const plan = await resolvePlan(tx, target);
    await liveProject(tx, plan.projectId);
    if (!(await isHeadOf(tx, userId, plan.deptCode))) throw new UserFacingError(`Only the head of ${plan.deptCode} changes this plan. The Execution team can ask for a change.`);
    const route = routeOf({ isHead: true, started: !!plan.startedAt, backdated: isBackdated(today, await datesTouched(tx, plan.id, c)) });
    if (route === "SPECIAL_REQUEST") {
      throw new UserFacingError(
        plan.startedAt
          ? "A test has started, so this plan is locked. A change now is a special issue: the Execution team asks for it, and the head of the department and the AGM approve it."
          : "Nothing is changed in the past. A change on a day that has already passed is a special issue: the Execution team asks for it, and the head of the department and the AGM approve it.",
      );
    }
    const line = await writeChange(tx, plan, c, userId);
    const by = await doerOf(tx, userId);
    await recordEvent(tx, plan.projectId, { kind: "PLAN", summary: `Plan of ${plan.deptCode} changed: ${line}.`, reason: why.reason, by, entity: { type: PLAN_ENTITY, id: plan.id }, data: { planId: plan.id, op: c.op } });
    return { planId: plan.id };
  });
}

/** The Execution team asks for a change: row 6 for an ordinary one, row 7 (a special issue) after a test started or for a past day. */
export async function askPlanChange(db: DB, target: PlanTarget, c: PlanChange, userId: string, reason: string, today: string = todayInIndia()) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  const bad = changeProblem(c);
  if (bad) throw new UserFacingError(bad);
  return db.transaction(async (tx) => {
    const plan = await resolvePlan(tx, target);
    const p = await liveProject(tx, plan.projectId);
    const special = !!plan.startedAt || isBackdated(today, await datesTouched(tx, plan.id, c));
    if (!special && (await isHeadOf(tx, userId, plan.deptCode))) throw new UserFacingError("You are the head of this department: change the plan yourself.");
    const rule = RULE_OF_ROUTE[special ? "SPECIAL_REQUEST" : "NORMAL_REQUEST"];
    const fac = c.facilityId ? (await facilityOf(tx, plan.deptCode, c.facilityId))?.name ?? "" : "";
    let current: { activity: string; planDate: string; facilityName: string } | undefined;
    if (c.op !== "ADD") {
      const e = await entryOf(tx, plan.id, c.entryId);
      current = { activity: e.activity, planDate: e.planDate, facilityName: e.facilityName };
    }
    const line = describeChange(c, fac || current?.facilityName || "", current);
    const req = await raiseFlow(tx, {
      ruleKey: rule,
      subjectKind: "plan_change",
      subjectId: plan.id,
      subjectLabel: `Plan of ${plan.deptCode} for project ${p.ref}`,
      link: `/projects/${p.id}`,
      deptCode: plan.deptCode,
      summary: `${special ? SPECIAL_PREFIX : ""}Plan of ${plan.deptCode}, project ${p.ref}: ${line}`,
      reason: why.reason,
      payload: { change: c, special, projectId: p.id },
      requestedBy: userId,
    });
    const by = await doerOf(tx, userId);
    await recordEvent(tx, p.id, { kind: "PLAN", summary: `${special ? "Special issue: asked" : "Asked"} for a change to the plan of ${plan.deptCode}: ${line}. It waits for approval.`, reason: why.reason, by, entity: { type: PLAN_ENTITY, id: plan.id }, data: { planId: plan.id, requestId: req.id, special } });
    return { requestId: req.id, special };
  });
}

/** An approved request: the change is made as asked (the approvers have decided; no head or lock checks now). */
export async function applyApprovedPlanChange(tx: Tx, req: FlowRequest) {
  const payload = (req.payload ?? {}) as { change?: PlanChange; special?: boolean; projectId?: string };
  if (!req.subjectId || !payload.change) return;
  const [plan] = await tx.select().from(projectPlans).where(eq(projectPlans.id, req.subjectId)).for("update");
  if (!plan) return;
  const system: Doer = { id: null, name: "Approval" };
  try {
    const line = await tx.transaction((sp) => writeChange(sp, plan, payload.change as PlanChange, req.requestedBy));
    await recordEvent(tx, plan.projectId, { kind: "PLAN", summary: `${payload.special ? "Special issue approved. " : "Approved. "}Plan of ${plan.deptCode} changed: ${line}.`, reason: req.reason, by: system, entity: { type: PLAN_ENTITY, id: plan.id }, data: { planId: plan.id, requestId: req.id, special: !!payload.special } });
  } catch (e) {
    const msg = e instanceof UserFacingError ? e.message : "It could not be applied.";
    await recordEvent(tx, plan.projectId, { kind: "PLAN", summary: `The approved change to the plan of ${plan.deptCode} could not be made: ${msg}`, by: system, entity: { type: PLAN_ENTITY, id: plan.id }, data: { planId: plan.id, requestId: req.id } });
  }
}

export async function planRequestEnded(tx: Tx, req: FlowRequest, how: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [plan] = await tx.select().from(projectPlans).where(eq(projectPlans.id, req.subjectId));
  if (!plan) return;
  const special = !!(req.payload as { special?: boolean } | null)?.special;
  await recordEvent(tx, plan.projectId, { kind: "PLAN", summary: `${special ? "The special issue" : "The request"} for a change to the plan of ${plan.deptCode} was ${how === "rejected" ? "not approved" : "withdrawn"}: ${req.summary.replace(SPECIAL_PREFIX, "")}.`, by: { id: null, name: "Approval" }, entity: { type: PLAN_ENTITY, id: plan.id }, data: { planId: plan.id, requestId: req.id } });
}

/** Start test: stamps the date and time and locks the plan. */
export async function startTest(db: DB, target: PlanTarget, userId: string) {
  return db.transaction(async (tx) => {
    const plan = await resolvePlan(tx, target);
    const p = await liveProject(tx, plan.projectId);
    if (p.status === "ON_HOLD") throw new UserFacingError("This project is on hold. Please resume it first.");
    if (plan.startedAt) throw new UserFacingError("The test has already started.");
    const live = await tx.select({ id: projectPlanEntries.id }).from(projectPlanEntries).where(and(eq(projectPlanEntries.planId, plan.id), eq(projectPlanEntries.status, "PLANNED"))).limit(1);
    if (!live.length) throw new UserFacingError("Nothing is planned yet. The head of the department plans the activities first.");
    const by = await doerOf(tx, userId);
    await tx.update(projectPlans).set({ startedAt: new Date(), startedBy: userId, startedByName: by.name }).where(eq(projectPlans.id, plan.id));
    await recordEvent(tx, plan.projectId, { kind: "TEST", summary: `Test started in ${plan.deptCode}. The plan is locked.`, by, entity: { type: PLAN_ENTITY, id: plan.id }, data: { planId: plan.id } });
    return { planId: plan.id };
  });
}

/** End test (Lab work, Module 6): says the testing is finished. It stamps the day, which the job card shows as the testing end date. */
export async function endTest(db: DB, target: PlanTarget, userId: string) {
  return db.transaction(async (tx) => {
    const plan = await resolvePlan(tx, target);
    await liveProject(tx, plan.projectId);
    if (!plan.startedAt) throw new UserFacingError("The test has not started yet. Press \"Start test\" first.");
    if (plan.endedAt) throw new UserFacingError("The test has already ended.");
    const by = await doerOf(tx, userId);
    await tx.update(projectPlans).set({ endedAt: new Date(), endedBy: userId, endedByName: by.name }).where(eq(projectPlans.id, plan.id));
    await recordEvent(tx, plan.projectId, { kind: "TEST", summary: `Test ended in ${plan.deptCode}.`, by, entity: { type: PLAN_ENTITY, id: plan.id }, data: { planId: plan.id } });
    return { planId: plan.id };
  });
}

// ---- Planning negotiation notes ---------------------------------------------------------------------------------------------------

export async function addPlanNote(db: DB, projectId: string, input: { heldOn: string; note: string; emailId?: string | null }, userId: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.heldOn)) throw new UserFacingError("Please choose the date.");
  const note = input.note.replace(/\s+/g, " ").trim();
  if (note.length < 3) throw new UserFacingError("Please write what was discussed.");
  if (note.length > 2000) throw new UserFacingError("Please keep the note under 2,000 characters.");
  return db.transaction(async (tx) => {
    const p = await liveProject(tx, projectId);
    if (input.emailId) {
      const [m] = await tx.select({ id: crmLeadEmails.id }).from(crmLeadEmails).where(and(eq(crmLeadEmails.id, input.emailId), eq(crmLeadEmails.leadId, p.leadId)));
      if (!m) throw new UserFacingError("That email is not attached to this enquiry.");
    }
    const rounds = await tx.select({ n: projectPlanNotes.roundNo }).from(projectPlanNotes).where(eq(projectPlanNotes.projectId, projectId)).orderBy(asc(projectPlanNotes.roundNo));
    const roundNo = (rounds.at(-1)?.n ?? 0) + 1;
    const [row] = await tx.insert(projectPlanNotes).values({ projectId, roundNo, heldOn: input.heldOn, note, emailId: input.emailId ?? null, createdBy: userId }).returning();
    const by = await doerOf(tx, userId);
    await recordEvent(tx, projectId, { kind: "PLAN_NOTE", summary: `Planning negotiation round ${roundNo} (${input.heldOn}): ${note}`, by, data: { noteId: row.id } });
    return row;
  });
}
