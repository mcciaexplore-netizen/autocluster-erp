/**
 * Maintenance on the Planning board (Pratik's answer 5 for Module 9): a machine whose calibration is due, or past due, is NOT hidden from
 * Planning. It is shown with a clear "calibration due" warning; it can still be booked, unless Settings > Maintenance has the policy on
 * Block, and then a booking on a day when the machine is out of calibration is refused.
 *
 * A Planning machine and a register machine are the same machine when they have the same code (the equipment ID, ignoring capital letters):
 * give the Planning machine the equipment ID as its code. Nothing is read while Maintenance is switched off or its tables are not there yet,
 * so Planning behaves exactly as it always did. Kept free of Next.js imports (scripts and tests use it).
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { formatDate } from "../lib/format";
import { calibrationStatus } from "../lib/maintenance/calibration";
import { blockedMessage } from "../lib/maintenance/policy";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { labCalibrationRule, registerReady } from "./maintenance-lab-link";
import { UserFacingError } from "./quote-writer";
import { mntEquipment, mntSettings } from "./schema";

export interface PlanningCalibration {
  /** The register machine's ID. */
  equipmentId: string;
  state: "OVERDUE" | "DUE_SOON";
  /** "Calibration due in 12 days", "Calibration overdue by 3 days": plain words for the chip. */
  label: string;
  dueOn: string;
  /** Bookings on this machine are refused (the policy is Block and the calibration is overdue). */
  blocks: boolean;
}

/** The warning for each Planning machine that has one (due within the lead days, or overdue). Machines with nothing to warn about are left out. */
export async function planningCalibration(db: DB | Tx, planning: { id: string; code: string }[], today: string = todayInIndia()): Promise<Map<string, PlanningCalibration>> {
  const out = new Map<string, PlanningCalibration>();
  if (!planning.length || !(await registerReady(db))) return out;
  const byCode = new Map(planning.map((m) => [m.code.trim().toLowerCase(), m.id]));
  const rows = await db
    .select()
    .from(mntEquipment)
    .where(and(ne(mntEquipment.status, "RETIRED"), eq(mntEquipment.needsCalibration, true), sql`${mntEquipment.nextDueOn} is not null`, inArray(sql`lower(${mntEquipment.equipmentId})`, [...byCode.keys()])));
  if (!rows.length) return out;
  // Read only (this runs while the board is drawn): no settings row yet means the 30 days it would start with.
  const [[s], rule] = await Promise.all([db.select({ lead: mntSettings.calibrationLeadDays }).from(mntSettings).where(eq(mntSettings.id, 1)), labCalibrationRule(db)]);
  for (const e of rows) {
    const st = calibrationStatus(e, today, s?.lead ?? 30);
    if (st.state !== "OVERDUE" && st.state !== "DUE_SOON") continue;
    const id = byCode.get(e.equipmentId.trim().toLowerCase());
    if (!id) continue;
    out.set(id, { equipmentId: e.equipmentId, state: st.state, label: `Calibration ${st.label.charAt(0).toLowerCase()}${st.label.slice(1)}`, dueOn: e.nextDueOn!, blocks: rule.block && st.state === "OVERDUE" });
  }
  return out;
}

/**
 * Refuses a booking that starts on a day when the machine is out of calibration, but only while Maintenance's policy is Block. Warn (and Off)
 * never stop a booking: the board shows the warning instead.
 */
export async function refuseUncalibratedBooking(db: DB | Tx, machine: { code: string; name: string }, start: Date): Promise<void> {
  if (!(await registerReady(db))) return;
  const rule = await labCalibrationRule(db);
  if (!rule.block) return;
  const [e] = await db
    .select()
    .from(mntEquipment)
    .where(and(ne(mntEquipment.status, "RETIRED"), eq(mntEquipment.needsCalibration, true), sql`lower(${mntEquipment.equipmentId}) = ${machine.code.trim().toLowerCase()}`))
    .limit(1);
  const day = todayInIndia(start);
  if (!e || !e.nextDueOn || e.nextDueOn >= day) return;
  throw new UserFacingError(blockedMessage([`${machine.name} (${e.equipmentId}) is out of calibration on ${formatDate(day)}: its calibration was due on ${formatDate(e.nextDueOn)}.`]));
}
