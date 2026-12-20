"use server";

/**
 * Calibration (Module 9): record a calibration (the history is never overwritten), void a wrong entry with a reason, and type a due date
 * by hand with a reason. Limited to the machine's department (maintenance.calibration); every action checks the module switch too.
 */
import { z } from "zod";
import { db } from "@/db";
import { recordCalibration, setManualDue, voidCalibration } from "@/db/maintenance-calibration-writer";
import { mntCalibrations } from "@/db/schema";
import { eq } from "drizzle-orm";
import { runAction, uuid } from "@/lib/actions/run-action";
import { inDept, machineDept } from "@/lib/maintenance-guard";

const OPTS = { module: "maintenance" } as const;
const PERM = "maintenance.calibration" as const;

const input = z.object({
  calibratedOn: z.string().max(10),
  nextDueOn: z.string().max(10).nullable(),
  dueReason: z.string().max(2000).nullable(),
  agencyVendorId: uuid.nullable(),
  agencyName: z.string().max(1000),
  certificateNo: z.string().max(1000),
  nablRef: z.string().max(1000),
  certificateFileId: uuid.nullable(),
  notes: z.string().max(10000),
});

export async function recordCalibrationAction(equipmentId: string, data: unknown) {
  return runAction(
    PERM,
    async (me) => {
      const id = uuid.parse(equipmentId);
      const v = input.parse(data);
      inDept(me, PERM, await machineDept(id));
      return recordCalibration(db, me.id, id, v);
    },
    OPTS,
  );
}

export async function voidCalibrationAction(calibrationId: string, why: string) {
  return runAction(
    PERM,
    async (me) => {
      const cid = uuid.parse(calibrationId);
      const reason = z.string().max(2000).parse(why);
      const [c] = await db.select({ e: mntCalibrations.equipmentId }).from(mntCalibrations).where(eq(mntCalibrations.id, cid));
      inDept(me, PERM, c ? await machineDept(c.e) : undefined);
      await voidCalibration(db, me.id, cid, reason);
      return {};
    },
    OPTS,
  );
}

export async function setManualDueAction(equipmentId: string, dueOn: string, why: string) {
  return runAction(
    PERM,
    async (me) => {
      const id = uuid.parse(equipmentId);
      const due = z.string().max(10).parse(dueOn);
      const reason = z.string().max(2000).parse(why);
      inDept(me, PERM, await machineDept(id));
      await setManualDue(db, me.id, id, due, reason);
      return {};
    },
    OPTS,
  );
}
