/**
 * What the Attendance charts draw, made from the same day views as the figures beside them (so a chart can never say something
 * the numbers next to it do not). Pure: no database, no drawing.
 */
import { dayShort, type TrendPoint } from "@/lib/dashboard/chart-data";
import type { BreakdownRow } from "@/lib/dashboard/types";
import type { DayView } from "./calendar";
import { round2 } from "./time";

const GREEN = "#1baf7a";
const TEAL = "#35a7b8";
const BLUE = "#2a78d6";
const RED = "#d64a3a";
const GREY = "#9aa3b2";

/** My summary: how the month's days counted. The same numbers as the Present, WFH, Leave and Absent figures (half days count half). */
export function myDaysRows(t: { present: number; wfh: number; leave: number; absent: number }): BreakdownRow[] {
  return [
    { label: "Present", value: t.present, colour: GREEN },
    { label: "Working from home", value: t.wfh, colour: TEAL },
    { label: "On leave", value: t.leave, colour: BLUE },
    { label: "Absent", value: t.absent, colour: RED },
  ];
}

/** My summary: hours worked on each day of the month so far (a working day with none is 0). Their sum is the Hours figure. */
export function hoursPerDay(views: readonly DayView[]): TrendPoint[] {
  return views
    .filter((v) => v.status !== "upcoming" && v.status !== "untracked" && (v.kind === "working" || (v.record?.hoursWorked ?? 0) > 0))
    .map((v) => ({ label: dayShort(v.day), value: round2(v.record?.hoursWorked ?? 0) }));
}

export interface DayCounts {
  present: number;
  onLeave: number;
  absent: number;
  /** Today only: a working day, nobody has checked in yet, so not absent (yet). */
  notInYet: number;
}
const NONE: DayCounts = { present: 0, onLeave: 0, absent: 0, notInYet: 0 };

/**
 * One day, every person: checked in (present, working from home, or half a day), on leave for the whole day, absent (no check-in on a
 * working day that is over, or a missed check-out). Holidays, weekly offs, days to come and days before go-live are not counted.
 */
export function countDay(views: readonly DayView[]): DayCounts {
  const c = { ...NONE };
  for (const v of views) {
    if (v.missedCheckout || v.status === "absent") c.absent++;
    else if (v.status === "leave") c.onLeave++;
    else if (v.status === "present" || v.status === "wfh" || v.status === "half_day") c.present++;
    else if (v.status === "pending") c.notInYet++;
  }
  return c;
}

/** The daily report's donut: the day's people in the groups above; "Not in yet" is there only when there are some (today). */
export function dayRows(c: DayCounts): BreakdownRow[] {
  return [
    { label: "Present", value: c.present, colour: GREEN },
    { label: "On leave", value: c.onLeave, colour: BLUE },
    { label: "Absent", value: c.absent, colour: RED },
    ...(c.notInYet > 0 ? [{ label: "Not in yet", value: c.notInYet, colour: GREY }] : []),
  ];
}
export const dayTotal = (c: DayCounts) => c.present + c.onLeave + c.absent + c.notInYet;

/** The daily report's line: people present on each counted day, oldest first (a day nobody is counted on, like a holiday, is left out). */
export function presentPerDay(days: readonly { day: string; counts: DayCounts }[]): TrendPoint[] {
  return days.filter((d) => dayTotal(d.counts) > 0).map((d) => ({ label: dayShort(d.day), value: d.counts.present }));
}
