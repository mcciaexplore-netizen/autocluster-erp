/**
 * Maintenance's scheduled work, run by the 15-minute job (app/api/cron/every-15-minutes) while the module is on:
 *  - every machine's status follows its dates and downtime (a date that passed makes it "Out of calibration"),
 *  - a preventive task that has fallen due makes a request,
 *  - and, from 09:00 India time on, one reminder per machine per day for a calibration that is due soon or overdue, for an AMC that is
 *    ending soon, and for a preventive task coming up. A reminder goes to the machine's department head and assistant managers and to the
 *    Purchase / Store / Maintenance department, into the bell (the same way as the certificate-expiry notice, Issue #25).
 * Kept free of Next.js imports.
 */
import { and, asc, eq, gte, isNotNull, lte, sql } from "drizzle-orm";
import { calibrationStatus } from "../lib/maintenance/calibration";
import { formatDate } from "../lib/format";
import { addDays, todayInIndia } from "../lib/tickets";
import type { DB } from "./client";
import { syncStatuses } from "./maintenance-calibration-writer";
import { getMntSettings } from "./maintenance-common";
import { calibrationRecipientsFor, noticeTo, recipientsFor } from "./maintenance-notices";
import { createDuePreventiveRequests } from "./maintenance-request-writer";
import { mntAmcMachines, mntAmcs, mntEquipment, mntPmSchedules, vendors } from "./schema";

/** Reminders are not sent before this hour in India. */
export const REMINDER_FROM_HOUR_IST = 9;
export const istHour = (now: Date): number => new Date(now.getTime() + 330 * 60_000).getUTCHours();

export interface ReminderResult {
  calibration: number;
  amc: number;
  preventive: number;
}

export async function sendMaintenanceReminders(db: DB, now: Date = new Date()): Promise<ReminderResult> {
  const out: ReminderResult = { calibration: 0, amc: 0, preventive: 0 };
  if (istHour(now) < REMINDER_FROM_HOUR_IST) return out;
  const today = todayInIndia(now);
  const s = await getMntSettings(db);

  const machines = await db
    .select()
    .from(mntEquipment)
    .where(and(sql`${mntEquipment.status} <> 'RETIRED'`, eq(mntEquipment.needsCalibration, true), isNotNull(mntEquipment.nextDueOn), lte(mntEquipment.nextDueOn, addDays(today, s.calibrationLeadDays))))
    .orderBy(asc(mntEquipment.nextDueOn));
  for (const m of machines) {
    const st = calibrationStatus(m, today, s.calibrationLeadDays);
    if (st.state !== "DUE_SOON" && st.state !== "OVERDUE") continue;
    const people = await calibrationRecipientsFor(db, m.deptCode);
    out.calibration += await noticeTo(db, people, {
      title: `${m.equipmentId}: calibration ${st.label.toLowerCase()}`,
      body: `${m.name} (${m.deptCode}) is due for calibration on ${formatDate(m.nextDueOn!)}. ${st.state === "OVERDUE" ? "It is marked out of calibration until the new calibration is recorded." : "Arrange the calibration and record it with its certificate."}`,
      link: `/maintenance/machines/${m.id}`,
      key: `cal:${m.id}:${today}`,
    });
  }

  const amcs = await db
    .select({ id: mntAmcs.id, endsOn: mntAmcs.endsOn, vendor: vendors.name })
    .from(mntAmcs)
    .innerJoin(vendors, eq(vendors.id, mntAmcs.vendorId))
    .where(and(eq(mntAmcs.status, "ACTIVE"), gte(mntAmcs.endsOn, today), lte(mntAmcs.endsOn, addDays(today, s.amcLeadDays))))
    .orderBy(asc(mntAmcs.endsOn));
  for (const a of amcs) {
    const depts = await db
      .selectDistinct({ code: mntEquipment.deptCode })
      .from(mntAmcMachines)
      .innerJoin(mntEquipment, eq(mntEquipment.id, mntAmcMachines.equipmentId))
      .where(eq(mntAmcMachines.amcId, a.id));
    const people = [...new Set((await Promise.all(depts.map((d) => recipientsFor(db, d.code)))).flat().concat(await recipientsFor(db, null)))];
    out.amc += await noticeTo(db, people, { title: `AMC with ${a.vendor} ends on ${formatDate(a.endsOn)}`, body: "Renew the contract or arrange another one before it ends.", link: `/maintenance/amcs/${a.id}`, key: `amc:${a.id}:${today}` });
  }

  const tasks = await db
    .select({ id: mntPmSchedules.id, title: mntPmSchedules.title, nextDueOn: mntPmSchedules.nextDueOn, machineId: mntEquipment.id, code: mntEquipment.equipmentId, dept: mntEquipment.deptCode })
    .from(mntPmSchedules)
    .innerJoin(mntEquipment, eq(mntEquipment.id, mntPmSchedules.equipmentId))
    .where(and(eq(mntPmSchedules.isActive, true), sql`${mntEquipment.status} <> 'RETIRED'`, gte(mntPmSchedules.nextDueOn, today), lte(mntPmSchedules.nextDueOn, addDays(today, s.pmLeadDays))))
    .orderBy(asc(mntPmSchedules.nextDueOn));
  for (const t of tasks) {
    out.preventive += await noticeTo(db, await recipientsFor(db, t.dept), { title: `${t.code}: “${t.title}” is due on ${formatDate(t.nextDueOn)}`, body: "A request is made for it on the day.", link: `/maintenance/machines/${t.machineId}`, key: `pm:${t.id}:${today}` });
  }
  return out;
}

export interface JobResult {
  statusChanged: number;
  preventiveRequests: number;
  reminders: ReminderResult;
}

/** The 15-minute job's Maintenance step. The caller skips it when the module is switched off. */
export async function maintenanceEvery15Minutes(db: DB, now: Date = new Date()): Promise<JobResult> {
  const { changed } = await syncStatuses(db, now);
  const { created } = await createDuePreventiveRequests(db, now);
  return { statusChanged: changed, preventiveRequests: created, reminders: await sendMaintenanceReminders(db, now) };
}

