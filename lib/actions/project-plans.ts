"use server";

/**
 * The plan of a department for a project (Module 5): only the head of the department changes it, every change with a reason; "Start test"
 * locks it; the Execution team asks for changes through the approval table (row 6, or row 7 for a special issue); planning negotiation notes.
 */
import "@/db/flow-hooks";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { addPlanNote, askPlanChange, changePlanDirect, endTest, startTest, type PlanTarget } from "@/db/project-plan-writer";
import { projectPlans } from "@/db/schema";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import { denyMessage } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";
import type { CurrentUser } from "@/lib/auth/current-user";
import { day, runAction, uuid } from "@/lib/actions/run-action";

const target = z.union([z.object({ planId: uuid }), z.object({ projectId: uuid, deptCode: z.string().min(1).max(10) })]);
const time = z.string().max(5).nullable().optional();
const change = z.object({
  op: z.enum(["ADD", "MOVE", "REMOVE"]),
  entryId: uuid.optional(),
  facilityId: uuid.nullable().optional(),
  activity: z.string().max(300).optional(),
  planDate: day.optional(),
  startsAt: time,
  endsAt: time,
  note: z.string().max(500).nullable().optional(),
});

/** The department the plan is for: a scoped permission only works on the person's own departments. */
async function deptOf(t: PlanTarget): Promise<string> {
  if ("deptCode" in t) return t.deptCode;
  const [p] = await db.select({ d: projectPlans.deptCode }).from(projectPlans).where(eq(projectPlans.id, t.planId));
  if (!p) throw new UserFacingError("This plan could not be found.");
  return p.d;
}

async function inDept(me: CurrentUser, perm: Permission, t: PlanTarget) {
  const dept = await deptOf(t);
  if (!can(me, perm, { dept })) throw new UserFacingError(denyMessage(perm, dept));
}

/** The head of the department changes the plan: add, move or remove an activity (needs a reason). */
export async function changePlanAction(t: unknown, c: unknown, reason: string) {
  return runAction("projects.plan", async (me) => {
    const tg = target.parse(t) as PlanTarget;
    await inDept(me, "projects.plan", tg);
    return changePlanDirect(db, tg, change.parse(c), me.id, reason);
  });
}

/** The Execution team asks for a change (row 6), or for a special issue (row 7) when a test has started or the day has passed. */
export async function askPlanChangeAction(t: unknown, c: unknown, reason: string) {
  return runAction("projects.run", async (me) => {
    const tg = target.parse(t) as PlanTarget;
    await inDept(me, "projects.run", tg);
    return askPlanChange(db, tg, change.parse(c), me.id, reason);
  });
}

/** Start test: stamps the date and time and locks the plan. */
export async function startTestAction(t: unknown) {
  return runAction("projects.run", async (me) => {
    const tg = target.parse(t) as PlanTarget;
    await inDept(me, "projects.run", tg);
    return startTest(db, tg, me.id);
  });
}

/** End test: stamps the day the testing ended (the job card's testing end date). */
export async function endTestAction(t: unknown) {
  return runAction("projects.run", async (me) => {
    const tg = target.parse(t) as PlanTarget;
    await inDept(me, "projects.run", tg);
    return endTest(db, tg, me.id);
  });
}

export async function addPlanNoteAction(projectId: string, input: { heldOn: string; note: string; emailId: string | null }) {
  return runAction(["projects.plan", "projects.run"], async (me) => {
    const v = z.object({ heldOn: day, note: z.string().max(2000), emailId: uuid.nullable() }).parse(input);
    await addPlanNote(db, uuid.parse(projectId), v, me.id);
    return {};
  });
}
