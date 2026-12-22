"use server";

/**
 * Maintenance requests (Module 9): raising one (the head and assistant managers of the machine's department), and working on it
 * (Purchase / Store / Maintenance: assign, write the action down, mark done); the machine's downtime and its preventive tasks.
 * Every action checks the permission, the module switch and, where the permission is limited to departments, the machine's department.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { assignRequest, cancelRequest, completeRequest, endDowntime, raiseRequest, saveAction, savePmSchedule, startDowntime } from "@/db/maintenance-request-writer";
import { UserFacingError } from "@/db/quote-writer";
import { mntDowntime, mntPmSchedules, mntRequests } from "@/db/schema";
import { can } from "@/lib/auth/can";
import { runAction, uuid } from "@/lib/actions/run-action";
import { inDept, machineDept } from "@/lib/maintenance-guard";
import { PM_UNITS, REQUEST_KINDS, URGENCIES } from "@/lib/maintenance/states";

const OPTS = { module: "maintenance" } as const;

const raiseInput = z.object({
  equipmentId: uuid,
  kind: z.enum(REQUEST_KINDS),
  problem: z.string().max(10000),
  urgency: z.enum(URGENCIES),
  noticedAt: z.string().max(40).nullable(),
  machineDown: z.boolean(),
});

/** Raise a breakdown or maintenance request: only for a machine of the person's own departments (maintenance.request). */
export async function raiseRequestAction(data: unknown) {
  return runAction(
    "maintenance.request",
    async (me) => {
      const v = raiseInput.parse(data);
      inDept(me, "maintenance.request", await machineDept(v.equipmentId));
      return raiseRequest(db, me.id, v);
    },
    OPTS,
  );
}

/** Give the request to a person, or take it off them (Purchase / Store / Maintenance). */
export async function assignRequestAction(requestId: string, assigneeId: string | null) {
  return runAction(
    "maintenance.manage",
    async (me) => {
      await assignRequest(db, me.id, uuid.parse(requestId), assigneeId === null ? null : uuid.parse(assigneeId));
      return {};
    },
    OPTS,
  );
}

const actionInput = z.object({ actionTaken: z.string().max(10000), partsUsed: z.string().max(10000), vendorId: uuid.nullable(), vendorName: z.string().max(1000) });

/** Write down the action taken so far, without closing the request. */
export async function saveRequestActionAction(requestId: string, data: unknown) {
  return runAction(
    "maintenance.manage",
    async (me) => {
      await saveAction(db, me.id, uuid.parse(requestId), actionInput.parse(data));
      return {};
    },
    OPTS,
  );
}

/** Mark the request done, with the action taken and when it was fixed. */
export async function completeRequestAction(requestId: string, data: unknown) {
  return runAction(
    "maintenance.manage",
    async (me) => {
      const v = actionInput.extend({ fixedAt: z.string().max(40).nullable() }).parse(data);
      await completeRequest(db, me.id, uuid.parse(requestId), v);
      return {};
    },
    OPTS,
  );
}

/** Cancel a request with a reason: Purchase / Store / Maintenance any request, the person who raised it their own. */
export async function cancelRequestAction(requestId: string, why: string) {
  return runAction(
    ["maintenance.manage", "maintenance.request"],
    async (me) => {
      const id = uuid.parse(requestId);
      const reason = z.string().max(2000).parse(why);
      if (!can(me, "maintenance.manage")) {
        const [r] = await db.select({ dept: mntRequests.deptCode, by: mntRequests.raisedBy }).from(mntRequests).where(eq(mntRequests.id, id));
        inDept(me, "maintenance.request", r?.dept);
        if (r?.by !== me.id) throw new UserFacingError("Only the person who raised a request, or Purchase / Store / Maintenance, can cancel it.");
      }
      await cancelRequest(db, me.id, id, reason);
      return {};
    },
    OPTS,
  );
}

const downtimeInput = z.object({ equipmentId: uuid, startsAt: z.string().max(40), endsAt: z.string().max(40).nullable(), reason: z.string().max(2000) });

/** Mark a machine under maintenance for a range (planned, or from now until it is ended). */
export async function startDowntimeAction(data: unknown) {
  return runAction(
    "maintenance.manage",
    async (me) => {
      await startDowntime(db, me.id, downtimeInput.parse(data));
      return {};
    },
    OPTS,
  );
}

/** End a maintenance period now, or at the time given: the machine is back in service. */
export async function endDowntimeAction(downtimeId: string, endsAt: string | null) {
  return runAction(
    "maintenance.manage",
    async (me) => {
      const id = uuid.parse(downtimeId);
      const [d] = await db.select({ id: mntDowntime.id }).from(mntDowntime).where(eq(mntDowntime.id, id));
      if (!d) throw new UserFacingError("This period could not be found.");
      await endDowntime(db, me.id, id, endsAt === null ? null : z.string().max(40).parse(endsAt));
      return {};
    },
    OPTS,
  );
}

const pmInput = z.object({ id: uuid.optional(), equipmentId: uuid, title: z.string().max(1000), everyN: z.number().int(), unit: z.enum(PM_UNITS), nextDueOn: z.string().max(10), isActive: z.boolean() });

/** Add or change a preventive task of a machine: it makes a request when it falls due. */
export async function savePmScheduleAction(data: unknown) {
  return runAction(
    "maintenance.manage",
    async (me) => {
      const v = pmInput.parse(data);
      if (v.id) {
        const [p] = await db.select({ e: mntPmSchedules.equipmentId }).from(mntPmSchedules).where(eq(mntPmSchedules.id, v.id));
        if (!p || p.e !== v.equipmentId) throw new UserFacingError("This task could not be found.");
      }
      return savePmSchedule(db, me.id, v);
    },
    OPTS,
  );
}
