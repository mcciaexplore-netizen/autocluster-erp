/**
 * Maintenance requests (Module 9): raising, assigning, completing and cancelling them; the machine's downtime; and preventive schedules
 * that make a request when they fall due. Every change keeps History with who and when. Kept free of Next.js imports.
 */
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { isIsoDate, nextRepeat } from "../lib/maintenance/calibration";
import { LIMIT, cleanText } from "../lib/maintenance/limits";
import { PM_UNITS, REQUEST_KINDS, URGENCIES, type PmUnit, type RequestKind, type Urgency } from "../lib/maintenance/states";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { applyStatus } from "./maintenance-calibration-writer";
import { getMntSettings, mntLog, nameOf, needReason, nextSeq, told, uuidLike } from "./maintenance-common";
import { noticeTo, recipientsFor } from "./maintenance-notices";
import { UserFacingError } from "./quote-writer";
import { appUsers, mntDowntime, mntEquipment, mntPmSchedules, mntRequests, vendors, type MntRequest } from "./schema";

const FUTURE_SLACK_MS = 5 * 60_000;

function requestNumber(prefix: string, n: number): string {
  const p = prefix.replace(/[^A-Za-z0-9]/g, "").slice(0, 10) || "MR";
  return `${p}-${String(n).padStart(4, "0")}`;
}

export interface RaiseInput {
  equipmentId: string;
  kind: RequestKind;
  problem: string;
  urgency: Urgency;
  /** When the problem was noticed (an ISO moment); empty: now. */
  noticedAt: string | null;
  /** The machine cannot be used until it is fixed: its downtime starts at that moment and ends when the request is done. */
  machineDown: boolean;
}

/** Raises a request. Who may raise one for which department is decided by the action (the permission is limited to own departments). */
export async function raiseRequest(db: DB, userId: string | null, input: RaiseInput, opts: { pmScheduleId?: string | null; raisedByName?: string; now?: Date } = {}): Promise<{ id: string; requestNo: string; deptCode: string }> {
  const now = opts.now ?? new Date();
  if (!REQUEST_KINDS.includes(input.kind)) throw new UserFacingError("Please choose what kind of request this is.");
  if (!URGENCIES.includes(input.urgency)) throw new UserFacingError("Please choose how urgent it is.");
  const problem = told(() => cleanText(input.problem, LIMIT.text, "the description"));
  if (problem.length < 5) throw new UserFacingError("Please write what is wrong (at least 5 letters).");
  const noticed = input.noticedAt ? new Date(input.noticedAt) : now;
  if (Number.isNaN(noticed.getTime())) throw new UserFacingError("Please choose the date and time the problem was noticed.");
  if (noticed.getTime() > now.getTime() + FUTURE_SLACK_MS) throw new UserFacingError("The time the problem was noticed cannot be in the future.");
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, input.equipmentId)).for("update");
    if (!m) throw new UserFacingError("This machine could not be found.");
    if (m.status === "RETIRED") throw new UserFacingError("A retired machine cannot have new requests.");
    const s = await getMntSettings(tx);
    const requestNo = requestNumber(s.requestPrefix, await nextSeq(tx, "request"));
    const by = opts.raisedByName ?? (await nameOf(tx, userId));
    const [row] = await tx
      .insert(mntRequests)
      .values({ requestNo, equipmentId: m.id, deptCode: m.deptCode, kind: input.kind, problem, urgency: input.urgency, noticedAt: noticed, machineDown: !!input.machineDown, raisedBy: userId, raisedByName: by, pmScheduleId: opts.pmScheduleId ?? null })
      .returning({ id: mntRequests.id });
    await mntLog(tx, { kind: "request", id: row.id }, "raised", `${by} raised ${requestNo} for machine ${m.equipmentId}, ${m.name}: ${problem.slice(0, 200)}`, userId);
    if (input.machineDown) {
      await tx.insert(mntDowntime).values({ equipmentId: m.id, startsAt: noticed, reason: `${requestNo}: ${problem.slice(0, 200)}`, requestId: row.id, createdBy: userId, createdByName: by });
      await applyStatus(tx, m.id, userId, now);
    }
    const people = (await recipientsFor(tx, m.deptCode)).filter((p) => p !== userId);
    await noticeTo(tx, people, {
      title: `${input.urgency === "URGENT" ? "Urgent: " : ""}${input.kind === "PREVENTIVE" ? "Preventive maintenance due" : "Maintenance request"} ${requestNo}: ${m.equipmentId}`,
      body: problem.slice(0, 200),
      link: `/maintenance/requests/${row.id}`,
      key: `raised:${row.id}`,
    });
    return { id: row.id, requestNo, deptCode: m.deptCode };
  });
}

async function lock(tx: Tx, id: string): Promise<MntRequest> {
  const [r] = await tx.select().from(mntRequests).where(eq(mntRequests.id, id)).for("update");
  if (!r) throw new UserFacingError("This request could not be found.");
  return r;
}
const mustBeOpen = (r: MntRequest) => {
  if (r.status === "DONE" || r.status === "CANCELLED") throw new UserFacingError(`${r.requestNo} is already ${r.status === "DONE" ? "done" : "cancelled"}.`);
};

/** Gives the request to a person (or takes the person off): an open request being worked on is "In progress". */
export async function assignRequest(db: DB, userId: string, id: string, assigneeId: string | null) {
  return db.transaction(async (tx) => {
    const r = await lock(tx, id);
    mustBeOpen(r);
    let name: string | null = null;
    if (assigneeId) {
      if (!uuidLike(assigneeId)) throw new UserFacingError("Please choose the person again.");
      const [u] = await tx.select({ n: appUsers.fullName, off: appUsers.deactivatedAt }).from(appUsers).where(eq(appUsers.id, assigneeId));
      if (!u || u.off) throw new UserFacingError("That person could not be found, or is no longer active.");
      name = u.n;
    }
    await tx.update(mntRequests).set({ assignedTo: assigneeId, assignedToName: name, assignedAt: assigneeId ? new Date() : null, status: assigneeId ? "IN_PROGRESS" : "OPEN", updatedAt: new Date() }).where(eq(mntRequests.id, id));
    await mntLog(tx, { kind: "request", id }, assigneeId ? "assigned" : "unassigned", assigneeId ? `${r.requestNo} was given to ${name}.` : `${r.requestNo} was taken off ${r.assignedToName ?? "the person"}.`, userId);
    if (assigneeId && assigneeId !== userId) await noticeTo(tx, [assigneeId], { title: `Maintenance request ${r.requestNo} was given to you`, body: r.problem.slice(0, 200), link: `/maintenance/requests/${id}`, key: `assigned:${id}:${assigneeId}` });
  });
}

export interface ActionInput {
  actionTaken: string;
  partsUsed: string;
  vendorId: string | null;
  vendorName: string;
}

async function cleanAction(tx: Tx, a: ActionInput) {
  let vendorName = told(() => cleanText(a.vendorName, LIMIT.name, "the vendor's name"));
  let vendorId: string | null = null;
  if (a.vendorId) {
    if (!uuidLike(a.vendorId)) throw new UserFacingError("Please choose the vendor again.");
    const [v] = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.id, a.vendorId));
    if (!v) throw new UserFacingError("That vendor could not be found. Please choose it again.");
    vendorId = v.id;
    vendorName = v.name;
  }
  return { actionTaken: told(() => cleanText(a.actionTaken, LIMIT.text, "the action taken")), partsUsed: told(() => cleanText(a.partsUsed, LIMIT.text, "the parts used")), vendorId, vendorName };
}

/** Writes down the action taken so far, without closing the request. */
export async function saveAction(db: DB, userId: string, id: string, input: ActionInput) {
  return db.transaction(async (tx) => {
    const r = await lock(tx, id);
    mustBeOpen(r);
    const a = await cleanAction(tx, input);
    await tx.update(mntRequests).set({ ...a, updatedAt: new Date() }).where(eq(mntRequests.id, id));
    await mntLog(tx, { kind: "request", id }, "action noted", `The action taken on ${r.requestNo} was written down.`, userId);
  });
}

/** Marks the request done: the action taken and the day and time it was fixed. Ends the machine's downtime that the request opened. */
export async function completeRequest(db: DB, userId: string, id: string, input: ActionInput & { fixedAt: string | null }, now: Date = new Date()) {
  return db.transaction(async (tx) => {
    const r = await lock(tx, id);
    mustBeOpen(r);
    const a = await cleanAction(tx, input);
    if (a.actionTaken.length < 5) throw new UserFacingError("Please write the action taken (at least 5 letters) before marking the request done.");
    const fixed = input.fixedAt ? new Date(input.fixedAt) : now;
    if (Number.isNaN(fixed.getTime())) throw new UserFacingError("Please choose the date and time it was fixed.");
    if (fixed.getTime() > now.getTime() + FUTURE_SLACK_MS) throw new UserFacingError("The time it was fixed cannot be in the future.");
    if (fixed < r.noticedAt) throw new UserFacingError("It cannot have been fixed before the problem was noticed.");
    const by = await nameOf(tx, userId);
    await tx.update(mntRequests).set({ ...a, status: "DONE", fixedAt: fixed, closedByName: by, updatedAt: now }).where(eq(mntRequests.id, id));
    await tx.update(mntDowntime).set({ endsAt: fixed, endedByName: by }).where(and(eq(mntDowntime.requestId, id), isNull(mntDowntime.endsAt)));
    await mntLog(tx, { kind: "request", id }, "done", `${r.requestNo} was marked done by ${by}: ${a.actionTaken.slice(0, 200)}`, userId);
    if (r.pmScheduleId) {
      const [p] = await tx.select().from(mntPmSchedules).where(eq(mntPmSchedules.id, r.pmScheduleId));
      if (p) {
        const doneOn = todayInIndia(fixed);
        await tx.update(mntPmSchedules).set({ lastDoneOn: doneOn, nextDueOn: nextRepeat(doneOn, p.everyN, p.unit as PmUnit), updatedAt: now }).where(eq(mntPmSchedules.id, p.id));
      }
    }
    await applyStatus(tx, r.equipmentId, userId, now);
  });
}

/** Cancels a request (raised by mistake, or no longer needed), with a reason. */
export async function cancelRequest(db: DB, userId: string, id: string, reason: string, now: Date = new Date()) {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const r = await lock(tx, id);
    mustBeOpen(r);
    const by = await nameOf(tx, userId);
    await tx.update(mntRequests).set({ status: "CANCELLED", cancelReason: why, closedByName: by, updatedAt: now }).where(eq(mntRequests.id, id));
    await tx.update(mntDowntime).set({ endsAt: now, endedByName: by }).where(and(eq(mntDowntime.requestId, id), isNull(mntDowntime.endsAt)));
    if (r.pmScheduleId) {
      // A cancelled preventive request is skipped this time: the schedule goes on from today, or the job would raise it again at once.
      const [p] = await tx.select().from(mntPmSchedules).where(eq(mntPmSchedules.id, r.pmScheduleId));
      if (p) await tx.update(mntPmSchedules).set({ nextDueOn: nextRepeat(todayInIndia(now), p.everyN, p.unit as PmUnit), updatedAt: now }).where(eq(mntPmSchedules.id, p.id));
    }
    await mntLog(tx, { kind: "request", id }, "cancelled", `${r.requestNo} was cancelled by ${by}.`, userId, why);
    await applyStatus(tx, r.equipmentId, userId, now);
  });
}

// ---- Downtime -----------------------------------------------------------------------------------------------------------------------------

export interface DowntimeInput {
  equipmentId: string;
  startsAt: string;
  /** Empty: until it is ended by hand. */
  endsAt: string | null;
  reason: string;
}

/** Marks a machine under maintenance for a range (planned, or from now with no end yet). Ranges of one machine do not overlap. */
export async function startDowntime(db: DB, userId: string, input: DowntimeInput, now: Date = new Date()) {
  const reason = needReason(input.reason);
  const starts = new Date(input.startsAt);
  const ends = input.endsAt ? new Date(input.endsAt) : null;
  if (Number.isNaN(starts.getTime()) || (ends && Number.isNaN(ends.getTime()))) throw new UserFacingError("Please choose the start and end date and time.");
  if (ends && ends < starts) throw new UserFacingError("The end cannot be before the start.");
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, input.equipmentId)).for("update");
    if (!m) throw new UserFacingError("This machine could not be found.");
    if (m.status === "RETIRED") throw new UserFacingError("A retired machine cannot be put under maintenance.");
    const clash = await tx
      .select({ id: mntDowntime.id })
      .from(mntDowntime)
      .where(and(eq(mntDowntime.equipmentId, m.id), ends ? sql`${mntDowntime.startsAt} < ${ends}` : sql`true`, sql`(${mntDowntime.endsAt} is null or ${mntDowntime.endsAt} > ${starts})`))
      .limit(1);
    if (clash.length) throw new UserFacingError("This machine is already under maintenance during part of that time. End or change that period first.");
    const by = await nameOf(tx, userId);
    const [row] = await tx.insert(mntDowntime).values({ equipmentId: m.id, startsAt: starts, endsAt: ends, reason, createdBy: userId, createdByName: by }).returning({ id: mntDowntime.id });
    await mntLog(tx, { kind: "equipment", id: m.id }, "downtime", `Machine ${m.equipmentId} is under maintenance from ${starts.toISOString()}${ends ? ` to ${ends.toISOString()}` : " until it is ended"}.`, userId, reason);
    await applyStatus(tx, m.id, userId, now);
    return row;
  });
}

/** Ends a downtime period (now, or at the time given), and the machine is back in service. */
export async function endDowntime(db: DB, userId: string, id: string, endsAt: string | null, now: Date = new Date()) {
  return db.transaction(async (tx) => {
    const [d] = await tx.select().from(mntDowntime).where(eq(mntDowntime.id, id)).for("update");
    if (!d) throw new UserFacingError("This period could not be found.");
    if (d.endsAt && d.endsAt <= now) throw new UserFacingError("This period has already ended.");
    // A period that has not started yet is cancelled by giving it no length (it ends where it starts).
    const planned = d.startsAt > now && !endsAt;
    const end = endsAt ? new Date(endsAt) : planned ? d.startsAt : now;
    if (Number.isNaN(end.getTime())) throw new UserFacingError("Please choose the end date and time.");
    if (end < d.startsAt) throw new UserFacingError("The end cannot be before the start.");
    const by = await nameOf(tx, userId);
    await tx.update(mntDowntime).set({ endsAt: end, endedByName: by }).where(eq(mntDowntime.id, id));
    const [m] = await tx.select({ equipmentId: mntEquipment.equipmentId }).from(mntEquipment).where(eq(mntEquipment.id, d.equipmentId));
    await mntLog(
      tx,
      { kind: "equipment", id: d.equipmentId },
      planned ? "downtime cancelled" : "downtime ended",
      planned ? `Machine ${m?.equipmentId ?? ""}: the maintenance period planned for ${d.startsAt.toISOString()} was cancelled.` : `Machine ${m?.equipmentId ?? ""}: the maintenance period that began ${d.startsAt.toISOString()} ended ${end.toISOString()}.`,
      userId,
    );
    await applyStatus(tx, d.equipmentId, userId, now);
  });
}

// ---- Preventive schedules ----------------------------------------------------------------------------------------------------------------

export interface PmInput {
  id?: string;
  equipmentId: string;
  title: string;
  everyN: number;
  unit: PmUnit;
  nextDueOn: string;
  isActive: boolean;
}

export async function savePmSchedule(db: DB, userId: string, input: PmInput): Promise<{ id: string }> {
  const title = told(() => cleanText(input.title, LIMIT.name, "the task"));
  if (!title) throw new UserFacingError("Please write the task (for example “Grease the guides”).");
  if (!Number.isInteger(input.everyN) || input.everyN < 1 || input.everyN > 999) throw new UserFacingError("“Every” is a whole number from 1 to 999.");
  if (!PM_UNITS.includes(input.unit)) throw new UserFacingError("Please choose days or months.");
  if (!isIsoDate(input.nextDueOn)) throw new UserFacingError("Please choose the date it is next due.");
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(mntEquipment).where(eq(mntEquipment.id, input.equipmentId));
    if (!m) throw new UserFacingError("This machine could not be found.");
    if (m.status === "RETIRED") throw new UserFacingError("A retired machine cannot have a preventive schedule.");
    const v = { title, everyN: input.everyN, unit: input.unit, nextDueOn: input.nextDueOn, isActive: !!input.isActive, updatedAt: new Date() };
    if (input.id) {
      const [cur] = await tx.select({ id: mntPmSchedules.id }).from(mntPmSchedules).where(and(eq(mntPmSchedules.id, input.id), eq(mntPmSchedules.equipmentId, m.id)));
      if (!cur) throw new UserFacingError("This schedule could not be found.");
      await tx.update(mntPmSchedules).set(v).where(eq(mntPmSchedules.id, input.id));
      await mntLog(tx, { kind: "equipment", id: m.id }, "schedule changed", `Preventive task “${title}” of machine ${m.equipmentId}: every ${input.everyN} ${input.unit.toLowerCase()}, next ${input.nextDueOn}${v.isActive ? "" : " (switched off)"}.`, userId);
      return { id: input.id };
    }
    const [row] = await tx.insert(mntPmSchedules).values({ equipmentId: m.id, ...v }).returning({ id: mntPmSchedules.id });
    await mntLog(tx, { kind: "equipment", id: m.id }, "schedule added", `Preventive task “${title}” added to machine ${m.equipmentId}: every ${input.everyN} ${input.unit.toLowerCase()}, next ${input.nextDueOn}.`, userId);
    return row;
  });
}

/** The job's pass: a request for every preventive task that has fallen due and has none open. Returns how many were made. */
export async function createDuePreventiveRequests(db: DB, now: Date = new Date()): Promise<{ created: number }> {
  const today = todayInIndia(now);
  const due = await db
    .select({ id: mntPmSchedules.id, equipmentId: mntPmSchedules.equipmentId, title: mntPmSchedules.title })
    .from(mntPmSchedules)
    .innerJoin(mntEquipment, eq(mntEquipment.id, mntPmSchedules.equipmentId))
    .where(and(eq(mntPmSchedules.isActive, true), lte(mntPmSchedules.nextDueOn, today), sql`${mntEquipment.status} <> 'RETIRED'`))
    .limit(200);
  let created = 0;
  for (const p of due) {
    const open = await db.select({ id: mntRequests.id }).from(mntRequests).where(and(eq(mntRequests.pmScheduleId, p.id), inArray(mntRequests.status, ["OPEN", "IN_PROGRESS"]))).limit(1);
    if (open.length) continue;
    await raiseRequest(db, null, { equipmentId: p.equipmentId, kind: "PREVENTIVE", problem: `Scheduled: ${p.title}`, urgency: "NORMAL", noticedAt: null, machineDown: false }, { pmScheduleId: p.id, raisedByName: "Scheduled maintenance", now });
    created++;
  }
  return { created };
}
