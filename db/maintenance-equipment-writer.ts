/**
 * The equipment register (Module 9): add, change, retire and reinstate machines, and import them from a file. A machine is never deleted:
 * retiring keeps its history, calibrations and certificates. Kept free of Next.js imports.
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { dueAfter, isIsoDate } from "../lib/maintenance/calibration";
import { idProblem, nextEquipmentId } from "../lib/maintenance/equipment-id";
import { type EquipmentInput } from "../lib/maintenance/import";
import { LIMIT, cleanText } from "../lib/maintenance/limits";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { applyStatus, recordCalibrationTx, setManualDueTx } from "./maintenance-calibration-writer";
import { checkMntFiles, getMntSettings, mntLog, nameOf, needReason, told, uuidLike } from "./maintenance-common";
import { UserFacingError } from "./quote-writer";
import { departments, mntEquipment, mntRequests, mntDowntime, quoteFacilities } from "./schema";

export interface EquipmentForm {
  equipmentId: string;
  name: string;
  deptCode: string;
  makeModel: string;
  serialNo: string;
  location: string;
  purchaseDate: string | null;
  facilityId: string | null;
  notes: string;
  photoFileId: string | null;
  needsCalibration: boolean;
  intervalMonths: number | null;
}

/** Checks one machine's details and gives them back cleaned. Throws a plain message. */
async function clean(tx: DB | Tx, f: EquipmentForm, selfId: string | null, pattern: string): Promise<EquipmentForm> {
  const equipmentId = told(() => cleanText(f.equipmentId, LIMIT.id + 1, "the equipment ID"));
  const p = idProblem(pattern, equipmentId, LIMIT.id);
  if (p) throw new UserFacingError(p);
  const name = told(() => cleanText(f.name, LIMIT.name, "the name"));
  if (!name) throw new UserFacingError("Please write the machine's name.");
  const deptCode = String(f.deptCode ?? "").trim();
  const [dept] = deptCode ? await tx.select({ code: departments.code }).from(departments).where(eq(departments.code, deptCode)) : [];
  if (!dept) throw new UserFacingError("Please choose the department the machine belongs to.");
  const purchaseDate = f.purchaseDate ? f.purchaseDate : null;
  if (purchaseDate && !isIsoDate(purchaseDate)) throw new UserFacingError("Please choose the purchase date.");
  let intervalMonths: number | null = null;
  if (f.intervalMonths != null) {
    if (!Number.isInteger(f.intervalMonths) || f.intervalMonths < 1 || f.intervalMonths > 120) throw new UserFacingError("The calibration interval is a whole number of months from 1 to 120.");
    intervalMonths = f.intervalMonths;
  }
  const same = await tx
    .select({ id: mntEquipment.id })
    .from(mntEquipment)
    .where(and(sql`lower(${mntEquipment.equipmentId}) = ${equipmentId.toLowerCase()}`, selfId ? ne(mntEquipment.id, selfId) : sql`true`))
    .limit(1);
  if (same.length) throw new UserFacingError(`The equipment ID ${equipmentId} is already used by another machine.`);
  let facilityId: string | null = null;
  if (f.facilityId) {
    if (!uuidLike(f.facilityId)) throw new UserFacingError("Please choose the facility again.");
    const [fac] = await tx.select({ id: quoteFacilities.id, dept: quoteFacilities.deptCode, name: quoteFacilities.name }).from(quoteFacilities).where(eq(quoteFacilities.id, f.facilityId));
    if (!fac) throw new UserFacingError("That facility could not be found. Please choose it again.");
    if (fac.dept !== deptCode) throw new UserFacingError(`The facility “${fac.name}” belongs to another department's rate card.`);
    const other = await tx
      .select({ id: mntEquipment.id, equipmentId: mntEquipment.equipmentId })
      .from(mntEquipment)
      .where(and(eq(mntEquipment.facilityId, fac.id), ne(mntEquipment.status, "RETIRED"), selfId ? ne(mntEquipment.id, selfId) : sql`true`))
      .limit(1);
    if (other.length) throw new UserFacingError(`The facility “${fac.name}” already belongs to machine ${other[0].equipmentId}. A facility is provided by one machine in service.`);
    facilityId = fac.id;
  }
  const photoFileId = f.photoFileId || null;
  if (photoFileId) {
    if (!uuidLike(photoFileId)) throw new UserFacingError("That file could not be found. Please upload it again.");
    await checkMntFiles(tx, [photoFileId]);
  }
  return {
    equipmentId,
    name,
    deptCode,
    makeModel: told(() => cleanText(f.makeModel, LIMIT.name, "the make and model")),
    serialNo: told(() => cleanText(f.serialNo, LIMIT.short, "the serial number")),
    location: told(() => cleanText(f.location, LIMIT.short, "the location")),
    purchaseDate,
    facilityId,
    notes: told(() => cleanText(f.notes, LIMIT.text, "the notes")),
    photoFileId,
    needsCalibration: !!f.needsCalibration,
    intervalMonths,
  };
}

const unique = (e: unknown): never => {
  if ((e as { code?: string })?.code === "23505" || /duplicate key|unique/i.test(String((e as Error)?.message))) throw new UserFacingError("That equipment ID or facility is already used by another machine. Please refresh the page.");
  throw e;
};

/** Adds a machine (in service; the status follows its dates and downtime from then on). */
export async function createEquipment(db: DB, userId: string, form: EquipmentForm): Promise<{ id: string }> {
  return db.transaction(async (tx) => createEquipmentTx(tx, userId, form, null, "Added"));
}

export async function createEquipmentTx(tx: Tx, userId: string | null, form: EquipmentForm, calibration: Pick<EquipmentInput, "lastCalibratedOn" | "nextDueOn"> | null, how: string): Promise<{ id: string }> {
  const s = await getMntSettings(tx);
  let given = form;
  if (!String(form.equipmentId ?? "").trim()) {
    // No ID typed: the next one from the pattern in Settings > Maintenance (when there is a pattern).
    const taken = await tx.select({ id: mntEquipment.equipmentId }).from(mntEquipment);
    const next = nextEquipmentId(s.equipmentIdPattern, taken.map((t) => t.id));
    if (!next) throw new UserFacingError("Please write the equipment ID. Settings > Maintenance can number the machines for you once a pattern is set there.");
    given = { ...form, equipmentId: next };
  }
  const v = await clean(tx, given, null, s.equipmentIdPattern);
  let row: { id: string };
  try {
    [row] = await tx.insert(mntEquipment).values({ ...v, status: "IN_SERVICE", createdBy: userId }).returning({ id: mntEquipment.id });
  } catch (e) {
    return unique(e);
  }
  await mntLog(tx, { kind: "equipment", id: row.id }, "added", `${how} machine ${v.equipmentId}, ${v.name} (${v.deptCode}).`, userId);
  if (calibration && (calibration.lastCalibratedOn || calibration.nextDueOn)) {
    if (!v.needsCalibration) throw new UserFacingError(`Machine ${v.equipmentId} needs no calibration, so it cannot have calibration dates.`);
    const interval = v.intervalMonths ?? s.defaultIntervalMonths;
    if (calibration.lastCalibratedOn) {
      const computed = dueAfter(calibration.lastCalibratedOn, interval);
      const due = calibration.nextDueOn ?? computed;
      await recordCalibrationTx(tx, userId, row.id, { calibratedOn: calibration.lastCalibratedOn, nextDueOn: due, agencyVendorId: null, agencyName: "", certificateNo: "", nablRef: "", certificateFileId: null, notes: "From the import file.", dueReason: due !== computed ? "Taken from the import file." : null }, { today: todayInIndia() });
    } else if (calibration.nextDueOn) {
      await setManualDueTx(tx, userId, row.id, calibration.nextDueOn, "Entered when the machines were imported.");
    }
  }
  await applyStatus(tx, row.id, userId, new Date());
  return row;
}

/** Changes a machine's details. A new ID, or switching calibration on or off, needs a reason (reports print the ID). */
export async function updateEquipment(db: DB, userId: string, id: string, form: EquipmentForm, reason: string | null) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, id)).for("update");
    if (!cur) throw new UserFacingError("This machine could not be found.");
    if (cur.status === "RETIRED") throw new UserFacingError("A retired machine cannot be changed. Reinstate it first.");
    const s = await getMntSettings(tx);
    // The ID may stay as it was even when it no longer matches a newly set pattern.
    const v = await clean(tx, form, id, cur.equipmentId.toLowerCase() === String(form.equipmentId ?? "").trim().toLowerCase() ? "" : s.equipmentIdPattern);
    const idChanged = v.equipmentId !== cur.equipmentId;
    const calChanged = v.needsCalibration !== cur.needsCalibration;
    const why = idChanged || calChanged ? needReason(reason) : null;
    try {
      await tx.update(mntEquipment).set({ ...v, updatedAt: new Date() }).where(eq(mntEquipment.id, id));
    } catch (e) {
      return unique(e);
    }
    const bits: string[] = [];
    const diff = (label: string, a: unknown, b: unknown) => {
      if ((a ?? "") !== (b ?? "")) bits.push(`${label}: ${String(a ?? "") || "empty"} to ${String(b ?? "") || "empty"}`);
    };
    diff("ID", cur.equipmentId, v.equipmentId);
    diff("name", cur.name, v.name);
    diff("department", cur.deptCode, v.deptCode);
    diff("make and model", cur.makeModel, v.makeModel);
    diff("serial number", cur.serialNo, v.serialNo);
    diff("location", cur.location, v.location);
    diff("purchase date", cur.purchaseDate, v.purchaseDate);
    diff("facility", cur.facilityId, v.facilityId);
    diff("calibration needed", cur.needsCalibration ? "yes" : "no", v.needsCalibration ? "yes" : "no");
    diff("calibration interval", cur.intervalMonths, v.intervalMonths);
    diff("notes", cur.notes, v.notes);
    diff("photo", cur.photoFileId, v.photoFileId);
    await mntLog(tx, { kind: "equipment", id }, "changed", bits.length ? `Changed machine ${v.equipmentId}: ${bits.join("; ")}.` : `Saved machine ${v.equipmentId} with no changes.`, userId, why);
    await applyStatus(tx, id, userId, new Date());
  });
}

/** Retires a machine: it stays in the register with its history. Refused while it has an open request. */
export async function retireEquipment(db: DB, userId: string, id: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, id)).for("update");
    if (!cur) throw new UserFacingError("This machine could not be found.");
    if (cur.status === "RETIRED") throw new UserFacingError("This machine is already retired.");
    const open = await tx.select({ n: mntRequests.requestNo }).from(mntRequests).where(and(eq(mntRequests.equipmentId, id), inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"])));
    if (open.length) throw new UserFacingError(`Machine ${cur.equipmentId} still has open requests (${open.map((o) => o.n).join(", ")}). Close or cancel them before retiring it.`);
    const now = new Date();
    await tx.update(mntDowntime).set({ endsAt: now, endedByName: "Retired" }).where(and(eq(mntDowntime.equipmentId, id), sql`${mntDowntime.endsAt} is null`));
    const by = await nameOf(tx, userId);
    await tx.update(mntEquipment).set({ status: "RETIRED", retiredAt: now, retiredReason: why, retiredByName: by, updatedAt: now }).where(eq(mntEquipment.id, id));
    await mntLog(tx, { kind: "equipment", id }, "retired", `Retired machine ${cur.equipmentId}, ${cur.name}.`, userId, why);
  });
}

/** Brings a retired machine back; its status follows its dates again. */
export async function reinstateEquipment(db: DB, userId: string, id: string, reason: string) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, id)).for("update");
    if (!cur) throw new UserFacingError("This machine could not be found.");
    if (cur.status !== "RETIRED") throw new UserFacingError("This machine is not retired.");
    if (cur.facilityId) {
      const other = await tx.select({ id: mntEquipment.id }).from(mntEquipment).where(and(eq(mntEquipment.facilityId, cur.facilityId), ne(mntEquipment.status, "RETIRED"), ne(mntEquipment.id, id))).limit(1);
      if (other.length) throw new UserFacingError("Another machine in service now provides this machine's facility. Change that machine's facility first.");
    }
    await tx.update(mntEquipment).set({ status: "IN_SERVICE", retiredAt: null, retiredReason: null, retiredByName: null, updatedAt: new Date() }).where(eq(mntEquipment.id, id));
    await mntLog(tx, { kind: "equipment", id }, "reinstated", `Reinstated machine ${cur.equipmentId}, ${cur.name}.`, userId, why);
    await applyStatus(tx, id, userId, new Date());
  });
}

/** Imports checked rows (lib/maintenance/import.ts does the checking, again, before this). All or nothing. */
export async function importEquipment(db: DB, userId: string, rows: EquipmentInput[], fileName: string): Promise<{ added: number }> {
  if (!rows.length) throw new UserFacingError("There is nothing to import.");
  if (rows.length > LIMIT.importRows) throw new UserFacingError(`Please import at most ${LIMIT.importRows} machines at a time.`);
  return db.transaction(async (tx) => {
    for (const r of rows) {
      await createEquipmentTx(
        tx,
        userId,
        { equipmentId: r.equipmentId, name: r.name, deptCode: r.deptCode, makeModel: r.makeModel, serialNo: r.serialNo, location: r.location, purchaseDate: r.purchaseDate, facilityId: r.facilityId, notes: r.notes, photoFileId: null, needsCalibration: r.needsCalibration, intervalMonths: r.intervalMonths },
        r,
        `Imported from ${fileName.slice(0, 80)}:`,
      );
    }
    return { added: rows.length };
  });
}

