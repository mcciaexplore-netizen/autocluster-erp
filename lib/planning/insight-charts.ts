/**
 * What the Planning insights charts draw, made from the same rows as the lists and tables beside them (so a chart can never say
 * something the numbers next to it do not). Pure: no database, no drawing.
 */
import { dayShort, type TrendPoint } from "@/lib/dashboard/chart-data";
import type { BreakdownRow } from "@/lib/dashboard/types";

/** The on-time line: the % of jobs done on time in each week, one point for each week a job was done in. */
export function onTimeLine(weeks: readonly { week: string; pct: number }[]): TrendPoint[] {
  return weeks.map((w) => ({ label: dayShort(w.week), value: Math.round(w.pct) }));
}

/** The work-waiting donut: the hours waiting in each department (hours to book plus booked hours still to come), the same hours as the bars. */
export function waitingRows(waiting: readonly { deptCode: string; name: string; hours: number }[]): BreakdownRow[] {
  return waiting.map((w) => ({ label: `${w.deptCode}: ${w.name}`, value: w.hours }));
}
