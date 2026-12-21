/**
 * What the Maintenance screens read (Module 9): the signed-in person is checked first (a switched-off module has no permissions, so every
 * loader refuses), then each loader reads what that screen needs and what this person may do with it. Dates are India time (IST).
 */
import "server-only";
import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { getMntSettings } from "@/db/maintenance-common";
import { PSM_DEPT } from "@/db/maintenance-notices";
import { MNT_SETTINGS_ENTITY } from "@/db/maintenance-settings-writer";
import { loadDirectory } from "@/db/org-writer";
import { appUsers, departments, files, mntAmcMachines, mntAmcVisits, mntAmcs, mntCalibrations, mntDowntime, mntEquipment, mntHistory, mntPmSchedules, mntRequests, quoteFacilities, vendors } from "@/db/schema";
import { blobEnv } from "@/lib/blob";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { need } from "@/lib/auth/guard";
import { AMC_ORDER, amcStatus } from "@/lib/maintenance/amc";
import { placeChoices, placesOf } from "@/lib/maintenance/amc-filter";
import { CAL_ORDER, calibrationStatus } from "@/lib/maintenance/calibration";
import { LIMIT } from "@/lib/maintenance/limits";
import { nextEquipmentId } from "@/lib/maintenance/equipment-id";
import type { ImportContext } from "@/lib/maintenance/import";
import { istLocal } from "@/lib/maintenance/ist";
import { isEquipmentStatus, isOpenRequest } from "@/lib/maintenance/states";
import { deptsFor, mayViewRequest, requestDepts } from "@/lib/maintenance/access";
import type { AmcDetailView, HomeView, AmcFormView, AmcListView, AmcMachine, AmcRow, CalibrationRow, DeptOption, DowntimeRow, MachineAmcRow, DueRow, DueView, EquipmentDetailView, EquipmentListView, EquipmentRow, FacilityOption, FileRef, HistoryRow, MaintenanceSettingsView, NewEquipmentView, NewRequestView, PersonOption, PmRow, RequestDetailView, RequestListView, RequestRow, VendorOption } from "@/lib/maintenance/views";
import { addDays, todayInIndia } from "@/lib/tickets";

export const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : "");
const fileRef = (id: string | null, names: Map<string, string>): FileRef | null => (id ? { id, name: names.get(id) ?? "File" } : null);

/** The departments to choose from (active ones, in the order Settings > Lists gives). */
export async function deptOptions(): Promise<DeptOption[]> {
  return db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name));
}

/** The vendors (Settings > Projects keeps the list): who a calibration agency or an AMC contractor can be. */
export async function vendorOptions(): Promise<VendorOption[]> {
  return db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.isActive, true)).orderBy(asc(vendors.name));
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
    db.select({ equipmentId: mntRequests.equipmentId, n: sql<number>`count(*)::int` }).from(mntRequests).where(and(inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"]), onlyMine(me))).groupBy(mntRequests.equipmentId),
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
  const [cals, hist, depts, facilities, open, vendorList, requests, downtime, pm, amcRows] = await Promise.all([
    db.select().from(mntCalibrations).where(eq(mntCalibrations.equipmentId, id)).orderBy(desc(mntCalibrations.calibratedOn), desc(mntCalibrations.createdAt)),
    db.select().from(mntHistory).where(and(eq(mntHistory.entityKind, "equipment"), eq(mntHistory.entityId, id))).orderBy(desc(mntHistory.at), desc(mntHistory.id)).limit(200),
    deptOptions(),
    facilityOptions(id),
    db.select({ n: sql<number>`count(*)::int` }).from(mntRequests).where(and(eq(mntRequests.equipmentId, id), inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"]), onlyMine(me))),
    vendorOptions(),
    requestRows(and(eq(mntRequests.equipmentId, id), onlyMine(me)), 10),
    downtimeRows(id),
    pmRows(id),
    db
      .select({ a: mntAmcs, vendorName: vendors.name })
      .from(mntAmcMachines)
      .innerJoin(mntAmcs, eq(mntAmcs.id, mntAmcMachines.amcId))
      .innerJoin(vendors, eq(vendors.id, mntAmcs.vendorId))
      .where(eq(mntAmcMachines.equipmentId, id))
      .orderBy(desc(mntAmcs.endsOn)),
  ]);
  const amcs: MachineAmcRow[] = amcRows.map(({ a, vendorName }) => ({ id: a.id, vendorName, startsOn: a.startsOn, endsOn: a.endsOn, st: amcStatus(a, today, s.amcLeadDays) }));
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
    requests,
    amcs,
    downtime,
    pm,
    nowLocal: istLocal(new Date()),
    idPattern: s.equipmentIdPattern,
    // Only the departments this person may put a machine in (and the one it is in now).
    depts: depts.filter((d) => d.code === m.deptCode || deptsFor(me, "maintenance.equipment", depts.map((x) => x.code)).includes(d.code)),
    facilities,
    vendors: vendorList,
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

/**
 * Calibration due: every machine that needs calibration (not retired), worst first: overdue, due soon, no due date, then the rest.
 * Anyone who may see Maintenance sees the list; recording is limited to the machine's department.
 */
export async function getCalibrationDue(): Promise<DueView> {
  const me = await need("maintenance.view");
  const s = await getMntSettings(db);
  const today = todayInIndia();
  const [rows, depts] = await Promise.all([
    db
      .select({ m: mntEquipment, deptName: departments.name })
      .from(mntEquipment)
      .innerJoin(departments, eq(departments.code, mntEquipment.deptCode))
      .where(and(eq(mntEquipment.needsCalibration, true), ne(mntEquipment.status, "RETIRED"))),
    deptOptions(),
  ]);
  const list: DueRow[] = rows
    .map(({ m, deptName }) => {
      const status = isEquipmentStatus(m.status) ? m.status : "IN_SERVICE";
      return {
        id: m.id,
        equipmentId: m.equipmentId,
        name: m.name,
        deptCode: m.deptCode,
        deptName,
        status,
        lastCalibratedOn: m.lastCalibratedOn,
        nextDueOn: m.nextDueOn,
        dueManual: m.dueManual,
        cal: calibrationStatus({ needsCalibration: true, status, nextDueOn: m.nextDueOn }, today, s.calibrationLeadDays),
        canCalibrate: can(me, "maintenance.calibration", { dept: m.deptCode }),
      };
    })
    .sort((a, b) => CAL_ORDER[a.cal.state] - CAL_ORDER[b.cal.state] || (a.nextDueOn ?? "9999").localeCompare(b.nextDueOn ?? "9999") || a.equipmentId.localeCompare(b.equipmentId, "en", { numeric: true }));
  const n = (state: string) => list.filter((r) => r.cal.state === state).length;
  return { rows: list, depts, today, leadDays: s.calibrationLeadDays, counts: { overdue: n("OVERDUE"), dueSoon: n("DUE_SOON"), noDate: n("NO_DATE"), ok: n("OK") } };
}

/** Settings > Maintenance, with the last changes. */
export async function getMaintenanceSettingsPage(): Promise<MaintenanceSettingsView> {
  await need("maintenance.settings");
  const s = await getMntSettings(db);
  const [hist, machines] = await Promise.all([
    db.select().from(mntHistory).where(and(eq(mntHistory.entityKind, "settings"), eq(mntHistory.entityId, MNT_SETTINGS_ENTITY))).orderBy(desc(mntHistory.at), desc(mntHistory.id)).limit(30),
    db.select({ id: mntEquipment.equipmentId }).from(mntEquipment),
  ]);
  return {
    equipmentIdPattern: s.equipmentIdPattern,
    requestPrefix: s.requestPrefix,
    defaultIntervalMonths: s.defaultIntervalMonths,
    calibrationLeadDays: s.calibrationLeadDays,
    amcLeadDays: s.amcLeadDays,
    pmLeadDays: s.pmLeadDays,
    hardBlockPolicy: s.hardBlockPolicy,
    machines: machines.length,
    nextId: nextEquipmentId(s.equipmentIdPattern, machines.map((m) => m.id)),
    history: hist.map((h) => ({ id: h.id, action: h.action, detail: h.detail, reason: h.reason, by: h.byName, at: iso(h.at) })),
  };
}

// ---- Requests, downtime and preventive tasks -------------------------------------------------------------------------------------------------

const URGENCY_RANK: Record<string, number> = { URGENT: 0, NORMAL: 1, LOW: 2 };

/** What a person limited to their own departments sees of the requests: their departments' and the ones they raised. undefined: all. */
function onlyMine(me: { id: string; grants: CurrentUser["grants"] }): SQL | undefined {
  const depts = requestDepts(me);
  return depts ? or(inArray(mntRequests.deptCode, depts.length ? depts : ["-"]), eq(mntRequests.raisedBy, me.id)) : undefined;
}

/** Requests with their machine and department, newest problem first within the limit. */
async function requestRows(where: SQL | undefined, limit: number): Promise<RequestRow[]> {
  const rows = await db
    .select({ r: mntRequests, code: mntEquipment.equipmentId, machineName: mntEquipment.name, deptName: departments.name })
    .from(mntRequests)
    .innerJoin(mntEquipment, eq(mntEquipment.id, mntRequests.equipmentId))
    .innerJoin(departments, eq(departments.code, mntRequests.deptCode))
    .where(where)
    .orderBy(desc(mntRequests.noticedAt), desc(mntRequests.createdAt))
    .limit(limit);
  return rows.map(({ r, code, machineName, deptName }) => ({
    id: r.id,
    requestNo: r.requestNo,
    machineId: r.equipmentId,
    equipmentId: code,
    machineName,
    deptCode: r.deptCode,
    deptName,
    kind: r.kind,
    urgency: r.urgency,
    status: r.status,
    problem: r.problem,
    noticedAt: iso(r.noticedAt),
    machineDown: r.machineDown,
    raisedByName: r.raisedByName,
    assignedToName: r.assignedToName,
    fixedAt: r.fixedAt ? iso(r.fixedAt) : null,
  }));
}

/** A machine's maintenance periods, the ones going on or planned first. */
async function downtimeRows(equipmentId: string, now: Date = new Date()): Promise<DowntimeRow[]> {
  const rows = await db
    .select({ d: mntDowntime, requestNo: mntRequests.requestNo })
    .from(mntDowntime)
    .leftJoin(mntRequests, eq(mntRequests.id, mntDowntime.requestId))
    .where(eq(mntDowntime.equipmentId, equipmentId))
    .orderBy(desc(mntDowntime.startsAt))
    .limit(50);
  return rows.map(({ d, requestNo }) => {
    const started = d.startsAt <= now;
    return {
      id: d.id,
      startsAt: iso(d.startsAt),
      endsAt: d.endsAt ? iso(d.endsAt) : null,
      reason: d.reason,
      requestId: d.requestId,
      requestNo,
      by: d.createdByName,
      endedBy: d.endedByName,
      active: started && (!d.endsAt || d.endsAt > now),
      planned: !started,
    };
  });
}

async function pmRows(equipmentId: string): Promise<PmRow[]> {
  const [tasks, open] = await Promise.all([
    db.select().from(mntPmSchedules).where(eq(mntPmSchedules.equipmentId, equipmentId)).orderBy(asc(mntPmSchedules.nextDueOn), asc(mntPmSchedules.title)),
    db.select({ id: mntRequests.id, pm: mntRequests.pmScheduleId }).from(mntRequests).where(and(eq(mntRequests.equipmentId, equipmentId), inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"]), sql`${mntRequests.pmScheduleId} is not null`)),
  ]);
  const openBy = new Map(open.map((o) => [o.pm, o.id]));
  return tasks.map((t) => ({ id: t.id, title: t.title, everyN: t.everyN, unit: t.unit, nextDueOn: t.nextDueOn, lastDoneOn: t.lastDoneOn, isActive: t.isActive, openRequestId: openBy.get(t.id) ?? null }));
}

/** The people a request can be given to: the Purchase / Store / Maintenance department (its head, assistant managers and members). */
async function maintenancePeople(): Promise<PersonOption[]> {
  const dir = await loadDirectory(db);
  const ids = [...new Set([...(dir.heads.get(PSM_DEPT) ?? []), ...(dir.assistants.get(PSM_DEPT) ?? []), ...(dir.members.get(PSM_DEPT) ?? [])])];
  if (!ids.length) return [];
  const rows = await db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers).where(inArray(appUsers.id, ids)).orderBy(asc(appUsers.fullName));
  return rows;
}

const CLOSED_SHOWN = 300;

/**
 * Every request: the open ones first (urgent first, oldest first), then the closed ones, newest first. A head of department, an Assistant
 * Manager and the Execution Team see their own departments' requests (and the ones they raised); Admin, the AGM, the MD, Purchase, Store and
 * Manager see all (Pratik's answer 4). Raising one is limited to the person's own departments.
 */
export async function getRequestList(machine?: string | null): Promise<RequestListView> {
  const me = await need("maintenance.view");
  const [open, closed, closedTotal, depts] = await Promise.all([
    requestRows(and(inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"]), onlyMine(me)), 1000),
    requestRows(and(inArray(mntRequests.status, ["DONE", "CANCELLED"]), onlyMine(me)), CLOSED_SHOWN),
    db.select({ n: sql<number>`count(*)::int` }).from(mntRequests).where(and(inArray(mntRequests.status, ["DONE", "CANCELLED"]), onlyMine(me))),
    deptOptions(),
  ]);
  const rows = [...open, ...closed].sort((a, b) => {
    const oa = isOpenRequest(a.status);
    if (oa !== isOpenRequest(b.status)) return oa ? -1 : 1;
    if (oa) return (URGENCY_RANK[a.urgency] ?? 1) - (URGENCY_RANK[b.urgency] ?? 1) || a.noticedAt.localeCompare(b.noticedAt);
    return b.noticedAt.localeCompare(a.noticedAt);
  });
  let focus: RequestListView["machine"] = null;
  if (isUuid(machine)) {
    const [m] = await db.select({ id: mntEquipment.id, equipmentId: mntEquipment.equipmentId, name: mntEquipment.name }).from(mntEquipment).where(eq(mntEquipment.id, machine));
    focus = m ?? null;
  }
  const n = (st: string) => rows.filter((r) => r.status === st).length;
  return {
    rows,
    depts,
    machine: focus,
    counts: { open: n("OPEN"), inProgress: n("IN_PROGRESS"), done: n("DONE"), cancelled: n("CANCELLED") },
    leftOut: Math.max(0, (closedTotal[0]?.n ?? 0) - closed.length),
    can: { raise: deptsFor(me, "maintenance.request", depts.map((d) => d.code)).length > 0 },
  };
}

/** One request with its machine, the downtime it opened and its History; the people and vendors only for those who may work on it. */
export async function getRequestDetail(id: string): Promise<RequestDetailView> {
  const me = await need("maintenance.view");
  if (!isUuid(id)) notFound();
  const [row] = await db
    .select({ r: mntRequests, m: mntEquipment, deptName: departments.name, pmTitle: mntPmSchedules.title })
    .from(mntRequests)
    .innerJoin(mntEquipment, eq(mntEquipment.id, mntRequests.equipmentId))
    .innerJoin(departments, eq(departments.code, mntEquipment.deptCode))
    .leftJoin(mntPmSchedules, eq(mntPmSchedules.id, mntRequests.pmScheduleId))
    .where(eq(mntRequests.id, id));
  if (!row) notFound();
  const { r, m } = row;
  // A request of another department is "not found" for a person limited to their own departments (unless they raised it).
  if (!mayViewRequest(requestDepts(me), me.id, r)) notFound();
  const manage = can(me, "maintenance.manage");
  const [hist, downtime, people, vendorList] = await Promise.all([
    db.select().from(mntHistory).where(and(eq(mntHistory.entityKind, "request"), eq(mntHistory.entityId, id))).orderBy(desc(mntHistory.at), desc(mntHistory.id)).limit(200),
    downtimeRows(m.id).then((all) => all.filter((d) => d.requestId === id)),
    manage ? maintenancePeople() : Promise.resolve([] as PersonOption[]),
    manage ? vendorOptions() : Promise.resolve([] as VendorOption[]),
  ]);
  const mine = r.raisedBy === me.id && can(me, "maintenance.request", { dept: r.deptCode });
  return {
    request: {
      id: r.id,
      requestNo: r.requestNo,
      kind: r.kind,
      urgency: r.urgency,
      status: r.status,
      problem: r.problem,
      noticedAt: iso(r.noticedAt),
      machineDown: r.machineDown,
      raisedByName: r.raisedByName,
      assignedToId: r.assignedTo,
      assignedToName: r.assignedToName,
      assignedAt: r.assignedAt ? iso(r.assignedAt) : null,
      actionTaken: r.actionTaken,
      partsUsed: r.partsUsed,
      vendorId: r.vendorId,
      vendorName: r.vendorName,
      fixedAt: r.fixedAt ? iso(r.fixedAt) : null,
      closedByName: r.closedByName,
      cancelReason: r.cancelReason,
      createdAt: iso(r.createdAt),
      pmTitle: row.pmTitle,
    },
    machine: { id: m.id, equipmentId: m.equipmentId, name: m.name, deptCode: m.deptCode, deptName: row.deptName, status: m.status },
    downtime,
    history: hist.map((h) => ({ id: h.id, action: h.action, detail: h.detail, reason: h.reason, by: h.byName, at: iso(h.at) })),
    people,
    vendors: vendorList,
    nowLocal: istLocal(new Date()),
    can: { manage, cancel: isOpenRequest(r.status) && (manage || mine) },
  };
}

/** The "raise a request" form: only the machines of the departments this person may raise requests for. */
export async function getNewRequest(preselect?: string | null): Promise<NewRequestView> {
  const me = await need("maintenance.request");
  const depts = await deptOptions();
  const allowed = new Set(deptsFor(me, "maintenance.request", depts.map((d) => d.code)));
  const rows = await db
    .select({ id: mntEquipment.id, equipmentId: mntEquipment.equipmentId, name: mntEquipment.name, deptCode: mntEquipment.deptCode, deptName: departments.name, status: mntEquipment.status })
    .from(mntEquipment)
    .innerJoin(departments, eq(departments.code, mntEquipment.deptCode))
    .where(ne(mntEquipment.status, "RETIRED"))
    .orderBy(asc(mntEquipment.equipmentId));
  const machines = rows.filter((m) => allowed.has(m.deptCode));
  return { machines, preselect: preselect && machines.some((m) => m.id === preselect) ? preselect : null, nowLocal: istLocal(new Date()) };
}

// ---- AMC contracts ----------------------------------------------------------------------------------------------------------------------------

async function amcMachines(amcId: string): Promise<AmcMachine[]> {
  const rows = await db
    .select({ id: mntEquipment.id, equipmentId: mntEquipment.equipmentId, name: mntEquipment.name, deptCode: mntEquipment.deptCode, deptName: departments.name, status: mntEquipment.status })
    .from(mntAmcMachines)
    .innerJoin(mntEquipment, eq(mntEquipment.id, mntAmcMachines.equipmentId))
    .innerJoin(departments, eq(departments.code, mntEquipment.deptCode))
    .where(eq(mntAmcMachines.amcId, amcId))
    .orderBy(asc(mntEquipment.equipmentId));
  return rows;
}

/**
 * The AMC contracts. Anyone who may see Maintenance sees which machines a contract covers and when it ends; the amount, the notes and the
 * files are part of the contract itself and are only for those who may change AMCs (maintenance.amc).
 */
export async function getAmcList(): Promise<AmcListView> {
  const me = await need("maintenance.view");
  const money = can(me, "maintenance.amc");
  const s = await getMntSettings(db);
  const today = todayInIndia();
  const [rows, covered, visits, depts] = await Promise.all([
    db.select({ a: mntAmcs, vendorName: vendors.name }).from(mntAmcs).innerJoin(vendors, eq(vendors.id, mntAmcs.vendorId)),
    db
      .select({ amcId: mntAmcMachines.amcId, deptCode: mntEquipment.deptCode, deptName: departments.name, machineId: mntEquipment.id, machineCode: mntEquipment.equipmentId, machineName: mntEquipment.name, machinePlace: mntEquipment.location })
      .from(mntAmcMachines)
      .innerJoin(mntEquipment, eq(mntEquipment.id, mntAmcMachines.equipmentId))
      .innerJoin(departments, eq(departments.code, mntEquipment.deptCode)),
    db.select({ amcId: mntAmcVisits.amcId, last: sql<string>`max(${mntAmcVisits.visitedOn})` }).from(mntAmcVisits).groupBy(mntAmcVisits.amcId),
    deptOptions(),
  ]);
  const last = new Map(visits.map((v) => [v.amcId, v.last]));
  const list: AmcRow[] = rows
    .map(({ a, vendorName }) => {
      const mine = covered.filter((c) => c.amcId === a.id);
      const deptNames = new Map(mine.map((c) => [c.deptCode, c.deptName]));
      return {
        id: a.id,
        contractNo: a.contractNo,
        vendorId: a.vendorId,
        vendorName,
        startsOn: a.startsOn,
        endsOn: a.endsOn,
        frequency: a.frequency,
        location: a.location,
        st: amcStatus(a, today, s.amcLeadDays),
        machines: mine.length,
        deptCodes: [...deptNames.keys()].sort(),
        deptNames: [...deptNames.values()].sort(),
        places: placesOf(a.location, mine.map((c) => c.machinePlace)),
        machineIds: mine.map((c) => c.machineId),
        lastVisitOn: last.get(a.id) ?? null,
        amount: money ? a.amount : null,
      };
    })
    .sort((x, y) => AMC_ORDER[x.st.state] - AMC_ORDER[y.st.state] || x.endsOn.localeCompare(y.endsOn) || x.vendorName.localeCompare(y.vendorName));
  const n = (state: string) => list.filter((r) => r.st.state === state).length;
  const vendorChoices = [...new Map(list.map((r) => [r.vendorId, r.vendorName])).entries()].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name));
  const machineChoices = [...new Map(covered.map((c) => [c.machineId, `${c.machineCode} ${c.machineName}`])).entries()].map(([id, label]) => ({ id, label })).sort((x, y) => x.label.localeCompare(y.label));
  return { rows: list, depts, vendors: vendorChoices, places: placeChoices(list), machines: machineChoices, leadDays: s.amcLeadDays, today, counts: { endingSoon: n("ENDING_SOON"), active: n("ACTIVE") + n("NOT_STARTED"), ended: n("ENDED"), cancelled: n("CANCELLED") }, can: { manage: money } };
}

/** One contract: the machines it covers (its departments follow), the visits and History. Not found (404) for an unknown id. */
export async function getAmcDetail(id: string): Promise<AmcDetailView> {
  const me = await need("maintenance.view");
  if (!isUuid(id)) notFound();
  const [row] = await db
    .select({ a: mntAmcs, vendorName: vendors.name, phone: vendors.phone, email: vendors.email })
    .from(mntAmcs)
    .innerJoin(vendors, eq(vendors.id, mntAmcs.vendorId))
    .where(eq(mntAmcs.id, id));
  if (!row) notFound();
  const manage = can(me, "maintenance.amc");
  const s = await getMntSettings(db);
  const today = todayInIndia();
  const [machines, visits, hist, others] = await Promise.all([
    amcMachines(id),
    db.select().from(mntAmcVisits).where(eq(mntAmcVisits.amcId, id)).orderBy(desc(mntAmcVisits.visitedOn), desc(mntAmcVisits.createdAt)),
    db.select().from(mntHistory).where(and(eq(mntHistory.entityKind, "amc"), eq(mntHistory.entityId, id))).orderBy(desc(mntHistory.at), desc(mntHistory.id)).limit(200),
    db
      .select({ a: mntAmcs, machines: sql<number>`(select count(*)::int from ${mntAmcMachines} m where m.amc_id = ${mntAmcs.id})` })
      .from(mntAmcs)
      .where(and(eq(mntAmcs.vendorId, row.a.vendorId), ne(mntAmcs.id, id)))
      .orderBy(desc(mntAmcs.startsOn), desc(mntAmcs.createdAt)),
  ]);
  const fileIds = manage ? [row.a.fileId, ...visits.map((v) => v.reportFileId)].filter((x): x is string => !!x) : [];
  const names = new Map((fileIds.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : []).map((f) => [f.id, f.name]));
  const a = row.a;
  return {
    amc: {
      id: a.id,
      contractNo: a.contractNo,
      vendorId: a.vendorId,
      vendorName: row.vendorName,
      vendorPhone: row.phone,
      vendorEmail: row.email,
      startsOn: a.startsOn,
      endsOn: a.endsOn,
      frequency: a.frequency,
      location: a.location,
      amount: manage ? a.amount : null,
      notes: manage ? a.notes : null,
      status: a.status,
      cancelReason: a.cancelReason,
      contract: manage ? fileRef(a.fileId, names) : null,
    },
    st: amcStatus(a, today, s.amcLeadDays),
    machines,
    vendorContracts: others.map(({ a: o, machines: n }) => ({ id: o.id, contractNo: o.contractNo, startsOn: o.startsOn, endsOn: o.endsOn, frequency: o.frequency, location: o.location, machines: n, st: amcStatus(o, today, s.amcLeadDays), amount: manage ? o.amount : null })),
    visits: visits.map((v) => ({ id: v.id, visitedOn: v.visitedOn, done: v.done, report: manage ? fileRef(v.reportFileId, names) : null, by: v.createdByName, at: iso(v.createdAt) })),
    history: hist.map((h) => ({ id: h.id, action: h.action, detail: h.detail, reason: h.reason, by: h.byName, at: iso(h.at) })),
    leadDays: s.amcLeadDays,
    today,
    uploadEnv: blobEnv(),
    can: { manage },
  };
}

/** The contract form (new, or an existing one to change): the vendors and the machines to choose from. */
export async function getAmcForm(id?: string): Promise<AmcFormView> {
  await need("maintenance.amc");
  const [vendorList, machines] = await Promise.all([
    vendorOptions(),
    db
      .select({ id: mntEquipment.id, equipmentId: mntEquipment.equipmentId, name: mntEquipment.name, deptCode: mntEquipment.deptCode, deptName: departments.name, status: mntEquipment.status })
      .from(mntEquipment)
      .innerJoin(departments, eq(departments.code, mntEquipment.deptCode))
      .orderBy(asc(mntEquipment.equipmentId)),
  ]);
  let amc: AmcFormView["amc"] = null;
  if (id) {
    if (!isUuid(id)) notFound();
    const [a] = await db.select().from(mntAmcs).where(eq(mntAmcs.id, id));
    if (!a || a.status === "CANCELLED") notFound();
    const covered = await db.select({ e: mntAmcMachines.equipmentId }).from(mntAmcMachines).where(eq(mntAmcMachines.amcId, id));
    const [f] = a.fileId ? await db.select({ id: files.id, name: files.fileName }).from(files).where(eq(files.id, a.fileId)) : [];
    amc = { id: a.id, contractNo: a.contractNo, vendorId: a.vendorId, startsOn: a.startsOn, endsOn: a.endsOn, frequency: a.frequency, location: a.location, amount: a.amount ?? "", notes: a.notes, contract: f ? { id: f.id, name: f.name } : null, machineIds: covered.map((c) => c.e) };
  }
  const covered = new Set(amc?.machineIds ?? []);
  return {
    vendors: vendorList,
    // A retired machine cannot be added to a contract; one already on it stays so it can be taken off.
    machines: machines.filter((m) => m.status !== "RETIRED" || covered.has(m.id)),
    amc,
    uploadEnv: blobEnv(),
    today: todayInIndia(),
  };
}

// ---- The Maintenance home page ----------------------------------------------------------------------------------------------------------------

/** The cards and short lists of the Maintenance home page: what needs attention first. Built from the same loaders as the lists behind each card. */
export async function getMaintenanceHome(): Promise<HomeView> {
  const me = await need("maintenance.view");
  const s = await getMntSettings(db);
  const today = todayInIndia();
  const [due, reqs, amcs, counts, tasks, depts] = await Promise.all([
    getCalibrationDue(),
    getRequestList(),
    getAmcList(),
    db.select({ status: mntEquipment.status, n: sql<number>`count(*)::int` }).from(mntEquipment).groupBy(mntEquipment.status),
    db
      .select({ id: mntPmSchedules.id, machineId: mntEquipment.id, equipmentId: mntEquipment.equipmentId, title: mntPmSchedules.title, nextDueOn: mntPmSchedules.nextDueOn })
      .from(mntPmSchedules)
      .innerJoin(mntEquipment, eq(mntEquipment.id, mntPmSchedules.equipmentId))
      .where(and(eq(mntPmSchedules.isActive, true), ne(mntEquipment.status, "RETIRED"), sql`${mntPmSchedules.nextDueOn} <= ${addDays(today, s.pmLeadDays)}`))
      .orderBy(asc(mntPmSchedules.nextDueOn), asc(mntPmSchedules.title))
      .limit(6),
    deptOptions(),
  ]);
  const n = (status: string) => counts.find((c) => c.status === status)?.n ?? 0;
  const open = reqs.rows.filter((r) => isOpenRequest(r.status));
  const attention = due.rows.filter((r) => r.cal.state === "OVERDUE" || r.cal.state === "DUE_SOON");
  return {
    cards: {
      overdue: due.counts.overdue,
      dueSoon: due.counts.dueSoon,
      openRequests: open.length,
      urgentRequests: open.filter((r) => r.urgency === "URGENT").length,
      amcsEndingSoon: amcs.counts.endingSoon,
    },
    calibration: attention.slice(0, 6).map((r) => ({ id: r.id, equipmentId: r.equipmentId, name: r.name, deptName: r.deptName, cal: r.cal })),
    requests: open.slice(0, 6),
    amcs: amcs.rows
      .filter((a) => a.st.state === "ENDING_SOON")
      .slice(0, 6)
      .map((a) => ({ id: a.id, vendorName: a.vendorName, endsOn: a.endsOn, st: a.st, machines: a.machines })),
    tasks,
    machines: { total: counts.reduce((t, c) => t + c.n, 0), inService: n("IN_SERVICE"), underMaintenance: n("UNDER_MAINTENANCE"), outOfCalibration: n("OUT_OF_CALIBRATION"), retired: n("RETIRED") },
    leadDays: { calibration: s.calibrationLeadDays, amc: s.amcLeadDays, pm: s.pmLeadDays },
    can: { add: deptsFor(me, "maintenance.equipment", depts.map((d) => d.code)).length > 0, raise: reqs.can.raise },
  };
}
