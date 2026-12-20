/**
 * Calibration dates and states. Dates are plain YYYY-MM-DD texts (India's day), so a plain comparison is right.
 * A machine is due ON its due date and overdue the day after (the same rule Lab work uses for a test date).
 */
import { addDays, daysBetween } from "../tickets";

const pad = (n: number) => String(n).padStart(2, "0");

/** The same day-of-month, `months` later (the last day of a shorter month): 31 Jan + 1 month = 28 Feb (29 in a leap year). */
export function addMonthsIso(iso: string, months: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1;
  const d = Number(iso.slice(8, 10));
  const total = m + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}

/** The date a calibration done on `calibratedOn` is due again: the interval later. */
export const dueAfter = (calibratedOn: string, intervalMonths: number): string => addMonthsIso(calibratedOn, intervalMonths);

/** The next date of a repeating task done on `from`. */
export const nextRepeat = (from: string, n: number, unit: "DAYS" | "MONTHS"): string => (unit === "DAYS" ? addDays(from, n) : addMonthsIso(from, n));

export const isIsoDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export type CalState = "OK" | "DUE_SOON" | "OVERDUE" | "NO_DATE" | "NOT_REQUIRED";

export interface CalStatus {
  state: CalState;
  /** Days until the due date (negative once past), or null. */
  daysLeft: number | null;
  label: string;
}

/** OK, due soon (within `leadDays`), overdue, no date, or not needed (a machine that is not calibrated, or is retired). */
export function calibrationStatus(m: { needsCalibration: boolean; status: string; nextDueOn: string | null }, today: string, leadDays: number): CalStatus {
  if (!m.needsCalibration || m.status === "RETIRED") return { state: "NOT_REQUIRED", daysLeft: null, label: m.status === "RETIRED" ? "Retired" : "No calibration needed" };
  if (!m.nextDueOn) return { state: "NO_DATE", daysLeft: null, label: "No due date" };
  const left = daysBetween(today, m.nextDueOn);
  if (left < 0) return { state: "OVERDUE", daysLeft: left, label: `Overdue by ${-left} ${-left === 1 ? "day" : "days"}` };
  if (left === 0) return { state: "DUE_SOON", daysLeft: 0, label: "Due today" };
  if (left <= leadDays) return { state: "DUE_SOON", daysLeft: left, label: `Due in ${left} ${left === 1 ? "day" : "days"}` };
  return { state: "OK", daysLeft: left, label: `OK, due in ${left} days` };
}

/** Worst first: overdue, due soon, no date, ok, not needed. */
export const CAL_ORDER: Record<CalState, number> = { OVERDUE: 0, DUE_SOON: 1, NO_DATE: 2, OK: 3, NOT_REQUIRED: 4 };
export const CAL_TONE: Record<CalState, "late" | "soon" | "plain" | "ok" | "cancelled"> = { OVERDUE: "late", DUE_SOON: "soon", NO_DATE: "plain", OK: "ok", NOT_REQUIRED: "cancelled" };

/**
 * The due date in force on a test date: the latest calibration (not voided) done on or before that day gives its due date. With no
 * calibration on record at all, the machine's own date (a date typed by hand) is the best there is. With calibrations on record but
 * none yet by that day, nothing: the test was done before the first calibration on record, so no valid date can be shown.
 */
export function dueOnTestDate(cals: { calibratedOn: string; nextDueOn: string; voided: boolean }[], testDate: string, machineDue: string | null): string | null {
  const live = cals.filter((c) => !c.voided);
  if (!live.length) return machineDue;
  const best = live.filter((c) => c.calibratedOn <= testDate).sort((a, b) => (a.calibratedOn < b.calibratedOn ? 1 : a.calibratedOn > b.calibratedOn ? -1 : 0))[0];
  return best?.nextDueOn ?? null;
}

/** What the machine's status should be from its dates and downtime. Retired never changes; planned or running downtime is "under maintenance". */
export function wantedStatus(m: { status: string; needsCalibration: boolean; nextDueOn: string | null }, today: string, downNow: boolean): "IN_SERVICE" | "UNDER_MAINTENANCE" | "OUT_OF_CALIBRATION" | "RETIRED" {
  if (m.status === "RETIRED") return "RETIRED";
  if (downNow) return "UNDER_MAINTENANCE";
  if (m.needsCalibration && m.nextDueOn && m.nextDueOn < today) return "OUT_OF_CALIBRATION";
  return "IN_SERVICE";
}
