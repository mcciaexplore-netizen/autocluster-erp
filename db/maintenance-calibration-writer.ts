/**
 * Calibration (Module 9): recording a calibration, voiding a wrong entry, a due date typed by hand, and keeping each machine's status in step
 * with its dates and downtime. History is never overwritten: a wrong entry is voided with a reason. Kept free of Next.js imports.
 */
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { dueAfter, dueOnTestDate, isIsoDate, wantedStatus } from "../lib/maintenance/calibration";
import { LIMIT, cleanText } from "../lib/maintenance/limits";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { checkMntFiles, getMntSettings, mntLog, nameOf, needReason, told, uuidLike } from "./maintenance-common";
import { UserFacingError } from "./quote-writer";
import { mntCalibrations, mntDowntime, mntEquipment, vendors } from "./schema";

export interface CalibrationInput {
  calibratedOn: string;
  /** Empty: worked out from the date and the interval. A different date needs a reason. */
  nextDueOn: string | null;
  dueReason: string | null;
  agencyVendorId: string | null;
  agencyName: string;
  certificateNo: string;
  nablRef: string;
  certificateFileId: string | null;
  notes: string;
}

/** The latest calibration that has not been voided gives the machine's dates. With none, the dates are empty. */
async function recompute(tx: DB | Tx, equipmentId: string) {
  const [latest] = await tx
    .select()
    .from(mntCalibrations)
    .where(and(eq(mntCalibrations.equipmentId, equipmentId), isNull(mntCalibrations.voidedAt)))
    .orderBy(desc(mntCalibrations.calibratedOn), desc(mntCalibrations.createdAt))
    .limit(1);
  await tx
    .update(mntEquipment)
    .set(latest ? { lastCalibratedOn: latest.calibratedOn, nextDueOn: latest.nextDueOn, dueManual: latest.dueManual, dueReason: latest.dueReason, updatedAt: new Date() } : { lastCalibratedOn: null, nextDueOn: null, dueManual: false, dueReason: null, updatedAt: new Date() })
    .where(eq(mntEquipment.id, equipmentId));
}

/**
 * Sets the machine's status from its dates and downtime (In service, Under maintenance, Out of calibration), and keeps History of a change.
 * Retired machines are left alone. `userId` null: the system did it (the job, or a date passing).
 */
export async function applyStatus(tx: DB | Tx, equipmentId: string, userId: string | null, now: Date): Promise<string> {
  const [m] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, equipmentId));
  if (!m) return "IN_SERVICE";
  const [down] = await tx
    .select({ id: mntDowntime.id })
    .from(mntDowntime)
    .where(and(eq(mntDowntime.equipmentId, equipmentId), lte(mntDowntime.startsAt, now), or(isNull(mntDowntime.endsAt), sql`${mntDowntime.endsAt} > ${now}`)))
    .limit(1);
  const want = wantedStatus(m, todayInIndia(now), !!down);
  if (want !== m.status) {
    await tx.update(mntEquipment).set({ status: want, updatedAt: now }).where(eq(mntEquipment.id, equipmentId));
    const word = (s: string) => s.toLowerCase().replace(/_/g, " ");
    await mntLog(tx, { kind: "equipment", id: equipmentId }, "status", `Machine ${m.equipmentId}: status changed from ${word(m.status)} to ${word(want)}.`, userId);
  }
  return want;
}

/** The job's pass: every machine's status, so a date that has passed or a downtime that has started or ended shows without anyone opening the machine. */
export async function syncStatuses(db: DB, now: Date = new Date()): Promise<{ changed: number }> {
  const rows = await db.select({ id: mntEquipment.id, status: mntEquipment.status }).from(mntEquipment).where(sql`${mntEquipment.status} <> 'RETIRED'`);
  let changed = 0;
  for (const r of rows) {
    const now2 = await db.transaction((tx) => applyStatus(tx, r.id, null, now));
    if (now2 !== r.status) changed++;
  }
  return { changed };
}

/** Records one calibration: adds a history row, sets the machine's last and due dates, keeps the certificate, and puts the status right. */
export async function recordCalibration(db: DB, userId: string, equipmentId: string, input: CalibrationInput) {
  return db.transaction((tx) => recordCalibrationTx(tx, userId, equipmentId, input, { today: todayInIndia() }));
}

export async function recordCalibrationTx(tx: Tx, userId: string | null, equipmentId: string, input: CalibrationInput, ctx: { today: string }): Promise<{ id: string }> {
  const [m] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, equipmentId)).for("update");
  if (!m) throw new UserFacingError("This machine could not be found.");
  if (m.status === "RETIRED") throw new UserFacingError("A retired machine cannot be calibrated. Reinstate it first.");
  if (!m.needsCalibration) throw new UserFacingError("This machine is marked as not needing calibration. Change that on the machine first.");
  if (!isIsoDate(input.calibratedOn)) throw new UserFacingError("Please choose the date the machine was calibrated.");
  if (input.calibratedOn > ctx.today) throw new UserFacingError("The calibration date cannot be in the future.");
  const s = await getMntSettings(tx);
  const interval = m.intervalMonths ?? s.defaultIntervalMonths;
  const computed = dueAfter(input.calibratedOn, interval);
  const due = input.nextDueOn || computed;
  if (!isIsoDate(due)) throw new UserFacingError("Please choose the date the next calibration is due.");
  if (due < input.calibratedOn) throw new UserFacingError("The next due date cannot be before the calibration date.");
  const manual = due !== computed;
  const dueReason = manual ? needReason(input.dueReason) : null;
  const twin = await tx.select({ id: mntCalibrations.id }).from(mntCalibrations).where(and(eq(mntCalibrations.equipmentId, equipmentId), eq(mntCalibrations.calibratedOn, input.calibratedOn), isNull(mntCalibrations.voidedAt))).limit(1);
  if (twin.length) throw new UserFacingError("A calibration on this date is already recorded for this machine. If it is wrong, void it with a reason first.");

  let agencyName = told(() => cleanText(input.agencyName, LIMIT.name, "the agency's name"));
  let agencyVendorId: string | null = null;
  if (input.agencyVendorId) {
    if (!uuidLike(input.agencyVendorId)) throw new UserFacingError("Please choose the agency again.");
    const [v] = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.id, input.agencyVendorId));
    if (!v) throw new UserFacingError("That agency could not be found in the vendor list. Please choose it again.");
    agencyVendorId = v.id;
    agencyName = v.name;
  }
  const certificateFileId = input.certificateFileId || null;
  if (certificateFileId) {
    if (!uuidLike(certificateFileId)) throw new UserFacingError("That file could not be found. Please upload the certificate again.");
    await checkMntFiles(tx, [certificateFileId], "That certificate file could not be found. Please upload it again.");
  }
  const [row] = await tx
    .insert(mntCalibrations)
    .values({
      equipmentId,
      calibratedOn: input.calibratedOn,
      nextDueOn: due,
      intervalMonths: interval,
      dueManual: manual,
      dueReason,
      agencyVendorId,
      agencyName,
      certificateNo: told(() => cleanText(input.certificateNo, LIMIT.id, "the certificate number")),
      nablRef: told(() => cleanText(input.nablRef, LIMIT.name, "the NABL reference")),
      certificateFileId,
      notes: told(() => cleanText(input.notes, LIMIT.text, "the notes")),
      createdBy: userId,
      createdByName: await nameOf(tx, userId),
    })
    .returning({ id: mntCalibrations.id });
  await recompute(tx, equipmentId);
  await mntLog(tx, { kind: "calibration", id: row.id }, "calibrated", `Calibration of machine ${m.equipmentId} recorded: done ${input.calibratedOn}, next due ${due}${manual ? " (typed, not worked out)" : ""}.`, userId, dueReason);
  await mntLog(tx, { kind: "equipment", id: equipmentId }, "calibrated", `Calibrated on ${input.calibratedOn}; next due ${due}.`, userId, dueReason);
  await applyStatus(tx, equipmentId, userId, new Date());
  return row;
}

/** A wrong calibration is voided, never deleted. The machine's dates go back to the one before it. */
export async function voidCalibration(db: DB, userId: string, calibrationId: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(mntCalibrations).where(eq(mntCalibrations.id, calibrationId)).for("update");
    if (!c) throw new UserFacingError("This calibration could not be found.");
    if (c.voidedAt) throw new UserFacingError("This calibration is already voided.");
    const [m] = await tx.select({ equipmentId: mntEquipment.equipmentId }).from(mntEquipment).where(eq(mntEquipment.id, c.equipmentId));
    await tx.update(mntCalibrations).set({ voidedAt: new Date(), voidReason: why, voidedByName: await nameOf(tx, userId) }).where(eq(mntCalibrations.id, calibrationId));
    await recompute(tx, c.equipmentId);
    await mntLog(tx, { kind: "calibration", id: calibrationId }, "voided", `Calibration of machine ${m?.equipmentId ?? ""} done ${c.calibratedOn} was voided.`, userId, why);
    await mntLog(tx, { kind: "equipment", id: c.equipmentId }, "calibration voided", `The calibration done ${c.calibratedOn} was voided; the machine's dates follow the one before it.`, userId, why);
    await applyStatus(tx, c.equipmentId, userId, new Date());
  });
}

/** Types the due date by hand (the certificate or ACDRI's own schedule says so), with the reason. The next calibration recorded replaces it. */
export async function setManualDue(db: DB, userId: string, equipmentId: string, dueOn: string, reason: string) {
  return db.transaction((tx) => setManualDueTx(tx, userId, equipmentId, dueOn, reason));
}

export async function setManualDueTx(tx: DB | Tx, userId: string | null, equipmentId: string, dueOn: string, reason: string) {
  const why = needReason(reason);
  if (!isIsoDate(dueOn)) throw new UserFacingError("Please choose the due date.");
  const [m] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, equipmentId)).for("update");
  if (!m) throw new UserFacingError("This machine could not be found.");
  if (m.status === "RETIRED") throw new UserFacingError("A retired machine cannot be changed. Reinstate it first.");
  if (!m.needsCalibration) throw new UserFacingError("This machine is marked as not needing calibration.");
  await tx.update(mntEquipment).set({ nextDueOn: dueOn, dueManual: true, dueReason: why, updatedAt: new Date() }).where(eq(mntEquipment.id, equipmentId));
  await mntLog(tx, { kind: "equipment", id: equipmentId }, "due date set", `The calibration due date of machine ${m.equipmentId} was set by hand to ${dueOn} (was ${m.nextDueOn ?? "empty"}).`, userId, why);
  await applyStatus(tx, equipmentId, userId, new Date());
}

/** What Lab work prints for each machine on a test date: the machine's ID and the due date in force that day (from the history, not today's date). */
export async function registerValuesOn(db: DB | Tx, equipmentIds: string[], testDate: string): Promise<Map<string, { equipmentId: string; name: string; dueOn: string | null; status: string; needsCalibration: boolean }>> {
  if (!equipmentIds.length) return new Map();
  const machines = await db.select().from(mntEquipment).where(inArray(mntEquipment.id, equipmentIds));
  const cals = await db.select().from(mntCalibrations).where(inArray(mntCalibrations.equipmentId, equipmentIds)).orderBy(asc(mntCalibrations.calibratedOn));
  return new Map(
    machines.map((m) => [
      m.id,
      {
        equipmentId: m.equipmentId,
        name: m.name,
        dueOn: m.needsCalibration ? dueOnTestDate(cals.filter((c) => c.equipmentId === m.id).map((c) => ({ calibratedOn: c.calibratedOn, nextDueOn: c.nextDueOn, voided: !!c.voidedAt })), testDate, m.nextDueOn) : null,
        status: m.status,
        needsCalibration: m.needsCalibration,
      },
    ]),
  );
}
