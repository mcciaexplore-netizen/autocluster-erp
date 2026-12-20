/**
 * What the Maintenance screens read (Module 9): the signed-in person is checked first (a switched-off module has no permissions, so every
 * loader refuses), then each loader reads what that screen needs and what this person may do with it. Dates are India time (IST).
 */
import "server-only";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { getMntSettings } from "@/db/maintenance-common";
import { departments, files, mntCalibrations, mntEquipment, mntHistory, mntRequests, quoteFacilities } from "@/db/schema";
import { blobEnv } from "@/lib/blob";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { calibrationStatus } from "@/lib/maintenance/calibration";
import { LIMIT } from "@/lib/maintenance/limits";
import { nextEquipmentId } from "@/lib/maintenance/equipment-id";
import type { ImportContext } from "@/lib/maintenance/import";
import { isEquipmentStatus } from "@/lib/maintenance/states";
import { deptsFor } from "@/lib/maintenance/access";
import type { CalibrationRow, DeptOption, EquipmentDetailView, EquipmentListView, EquipmentRow, FacilityOption, FileRef, HistoryRow, NewEquipmentView } from "@/lib/maintenance/views";
import { todayInIndia } from "@/lib/tickets";

export const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : "");
const fileRef = (id: string | null, names: Map<string, string>): FileRef | null => (id ? { id, name: names.get(id) ?? "File" } : null);

/** The departments to choose from (active ones, in the order Settings > Lists gives). */
export async function deptOptions(): Promise<DeptOption[]> {
  return db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name));
}

/** The rate-card facilities (Settings > Quotations), each with the machine in service that already provides it. The hourly rate is never read. */
export async function facilityOptions(exceptMachineId?: string): Promise<FacilityOption[]> {
  const [facs, taken] = await Promise.all([
    db.select({ id: quoteFacilities.id, name: quoteFacilities.name, deptCode: quoteFacilities.deptCode }).from(quoteFacilities).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.deptCode), asc(quoteFacilities.sortOrder), asc(quoteFacilities.name)),
    db
      .select({ facilityId: mntEquipment.facilityId, equipmentId: mntEquipment.equipmentId })
      .from(mntEquipment)
      .where(and(sql`${mntEquipment.facilityId} is not null`, ne(mntEquipment.status, "RETIRED"), exceptMachineId ? ne(mntEquipment.id, exceptMachineId) : sql`true`)),
  ]);
  const by = new Map(taken.map((t) => [t.facilityId, t.equipmentId]));
  return facs.map((f) => ({ ...f, takenBy: by.get(f.id) ?? null }));
}

/** Every machine, with its calibration state. Anyone who may see Maintenance sees every machine; only changing is limited to own departments. */
export async function getEquipmentList(): Promise<EquipmentListView> {
  const me = await need("maintenance.view");
  const s = await getMntSettings(db);
  const today = todayInIndia();
  const [rows, depts, open] = await Promise.all([
    db
      .select({ m: mntEquipment, deptName: departments.name })
      .from(mntEquipment)
      .innerJoin(departments, eq(departments.code, mntEquipment.deptCode))
      .orderBy(asc(mntEquipment.equipmentId)),
    deptOptions(),
    db.select({ equipmentId: mntRequests.equipmentId, n: sql<number>`count(*)::int` }).from(mntRequests).where(inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"])).groupBy(mntRequests.equipmentId),
  ]);
  const openBy = new Map(open.map((o) => [o.equipmentId, o.n]));
  const list: EquipmentRow[] = rows.map(({ m, deptName }) => {
    const status = isEquipmentStatus(m.status) ? m.status : "IN_SERVICE";
    return {
      id: m.id,
      equipmentId: m.equipmentId,
      name: m.name,
      deptCode: m.deptCode,
      deptName,
      makeModel: m.makeModel,
      location: m.location,
      status,
      needsCalibration: m.needsCalibration,
      lastCalibratedOn: m.lastCalibratedOn,
      nextDueOn: m.nextDueOn,
      cal: calibrationStatus({ needsCalibration: m.needsCalibration, status, nextDueOn: m.nextDueOn }, today, s.calibrationLeadDays),
      openRequests: openBy.get(m.id) ?? 0,
    };
  });
  return { rows: list, depts, today, can: { add: deptsFor(me, "maintenance.equipment", depts.map((d) => d.code)).length > 0, import: can(me, "maintenance.equipment") } };
}

/** One machine with its calibration history and History, and what this person may do with it. Not found (404) for an unknown id. */
export async function getEquipmentDetail(id: string): Promise<EquipmentDetailView> {
  const me = await need("maintenance.view");
  if (!isUuid(id)) notFound();
  const [row] = await db
    .select({ m: mntEquipment, deptName: departments.name, facilityName: quoteFacilities.name })
    .from(mntEquipment)
    .innerJoin(departments, eq(departments.code, mntEquipment.deptCode))
    .leftJoin(quoteFacilities, eq(quoteFacilities.id, mntEquipment.facilityId))
    .where(eq(mntEquipment.id, id));
  if (!row) notFound();
  const m = row.m;
  const s = await getMntSettings(db);
  const today = todayInIndia();
  const [cals, hist, depts, facilities, open] = await Promise.all([
    db.select().from(mntCalibrations).where(eq(mntCalibrations.equipmentId, id)).orderBy(desc(mntCalibrations.calibratedOn), desc(mntCalibrations.createdAt)),
    db.select().from(mntHistory).where(and(eq(mntHistory.entityKind, "equipment"), eq(mntHistory.entityId, id))).orderBy(desc(mntHistory.at), desc(mntHistory.id)).limit(200),
    deptOptions(),
    facilityOptions(id),
    db.select({ n: sql<number>`count(*)::int` }).from(mntRequests).where(and(eq(mntRequests.equipmentId, id), inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"]))),
  ]);
  const fileIds = [m.photoFileId, ...cals.map((c) => c.certificateFileId)].filter((x): x is string => !!x);
  const names = new Map((fileIds.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : []).map((f) => [f.id, f.name]));
  const status = isEquipmentStatus(m.status) ? m.status : "IN_SERVICE";
  const calibrations: CalibrationRow[] = cals.map((c) => ({
    id: c.id,
    calibratedOn: c.calibratedOn,
    nextDueOn: c.nextDueOn,
    intervalMonths: c.intervalMonths,
    dueManual: c.dueManual,
    dueReason: c.dueReason,
    agencyName: c.agencyName,
    certificateNo: c.certificateNo,
    nablRef: c.nablRef,
    certificate: fileRef(c.certificateFileId, names),
    notes: c.notes,
    voided: c.voidedAt ? { at: iso(c.voidedAt), reason: c.voidReason ?? "", by: c.voidedByName ?? "" } : null,
    by: c.createdByName,
    at: iso(c.createdAt),
  }));
  const history: HistoryRow[] = hist.map((h) => ({ id: h.id, action: h.action, detail: h.detail, reason: h.reason, by: h.byName, at: iso(h.at) }));
  return {
    machine: {
      id: m.id,
      equipmentId: m.equipmentId,
      name: m.name,
      deptCode: m.deptCode,
      deptName: row.deptName,
      makeModel: m.makeModel,
      serialNo: m.serialNo,
      location: m.location,
      status,
      purchaseDate: m.purchaseDate,
      facilityId: m.facilityId,
      facilityName: row.facilityName,
      notes: m.notes,
      photo: fileRef(m.photoFileId, names),
      needsCalibration: m.needsCalibration,
      intervalMonths: m.intervalMonths,
      lastCalibratedOn: m.lastCalibratedOn,
      nextDueOn: m.nextDueOn,
      dueManual: m.dueManual,
      dueReason: m.dueReason,
      retired: m.retiredAt ? { at: iso(m.retiredAt), reason: m.retiredReason ?? "", by: m.retiredByName ?? "" } : null,
    },
    cal: calibrationStatus({ needsCalibration: m.needsCalibration, status, nextDueOn: m.nextDueOn }, today, s.calibrationLeadDays),
    effectiveInterval: m.intervalMonths ?? s.defaultIntervalMonths,
    defaultInterval: s.defaultIntervalMonths,
    calibrations,
    history,
    openRequests: open[0]?.n ?? 0,
    idPattern: s.equipmentIdPattern,
    // Only the departments this person may put a machine in (and the one it is in now).
    depts: depts.filter((d) => d.code === m.deptCode || deptsFor(me, "maintenance.equipment", depts.map((x) => x.code)).includes(d.code)),
    facilities,
    uploadEnv: blobEnv(),
    today,
    can: {
      edit: can(me, "maintenance.equipment", { dept: m.deptCode }),
      calibrate: can(me, "maintenance.calibration", { dept: m.deptCode }),
      raise: can(me, "maintenance.request", { dept: m.deptCode }),
      manage: can(me, "maintenance.manage"),
    },
  };
}

/** The "add a machine" form: only the departments this person may add machines to, and the next ID the pattern gives. */
export async function getNewEquipment(): Promise<NewEquipmentView> {
  const me = await need("maintenance.equipment");
  const s = await getMntSettings(db);
  const all = await deptOptions();
  const allowed = new Set(deptsFor(me, "maintenance.equipment", all.map((d) => d.code)));
  const taken = await db.select({ id: mntEquipment.equipmentId }).from(mntEquipment);
  return {
    idPattern: s.equipmentIdPattern,
    nextId: nextEquipmentId(s.equipmentIdPattern, taken.map((t) => t.id)),
    depts: all.filter((d) => allowed.has(d.code)),
    facilities: await facilityOptions(),
    defaultInterval: s.defaultIntervalMonths,
    uploadEnv: blobEnv(),
  };
}

/** What the import checker compares each row with: the departments, the facilities, and the IDs and facilities already used. Server side only. */
export async function getImportContext(): Promise<ImportContext> {
  const [s, depts, facs, taken] = await Promise.all([
    getMntSettings(db),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)),
    db.select({ id: quoteFacilities.id, name: quoteFacilities.name, deptCode: quoteFacilities.deptCode }).from(quoteFacilities).where(eq(quoteFacilities.isActive, true)),
    db.select({ id: mntEquipment.equipmentId, facilityId: mntEquipment.facilityId, status: mntEquipment.status }).from(mntEquipment),
  ]);
  const map = new Map<string, string>();
  for (const d of depts) {
    map.set(d.code.toLowerCase(), d.code);
    map.set(d.name.toLowerCase(), d.code);
  }
  return {
    pattern: s.equipmentIdPattern,
    depts: map,
    facilities: facs,
    takenIds: taken.map((t) => t.id),
    takenFacilityIds: taken.filter((t) => t.facilityId && t.status !== "RETIRED").map((t) => t.facilityId as string),
    today: todayInIndia(),
  };
}

/** For the import page: who may import, and the departments (for the help text). */
export async function getImportPage() {
  const me = await need("maintenance.equipment");
  const all = await deptOptions();
  return { depts: all.filter((d) => deptsFor(me, "maintenance.equipment", all.map((x) => x.code)).includes(d.code)), maxRows: LIMIT.importRows };
}
