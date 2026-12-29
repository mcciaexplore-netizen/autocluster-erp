/**
 * What the Venue insights charts draw, made from the same figures as the table and the cards beside them (so a chart can never
 * say something the numbers next to it do not). Pure: no database, no drawing.
 */
import {
  monthSeries,
  monthsBetween,
  type TrendPoint,
} from "@/lib/dashboard/chart-data";
import type { BreakdownRow } from "@/lib/dashboard/types";
import { formatINRShort } from "@/lib/pricing";

/** Paise written as rupees: 100000 paise is ₹1,000. (The insights page used to divide by 100 twice, so ₹1,000 showed as ₹10.) */
export const rupees = (paise: number) => formatINRShort(Math.round(paise));

export interface OutcomeCounts {
  made: number;
  booked: number;
  open: number;
  declined: number;
  cancelled: number;
  lapsed: number;
}

/** How the bookings made in the period ended, website and staff together: the "Made" column of the table, split into its five parts. */
export function outcomeRows(sources: readonly OutcomeCounts[]): BreakdownRow[] {
  const sum = (k: keyof OutcomeCounts) => sources.reduce((n, s) => n + s[k], 0);
  return [
    { label: "Booked", value: sum("booked"), tone: "good" },
    { label: "Still open", value: sum("open") },
    { label: "Declined", value: sum("declined"), tone: "late" },
    { label: "Cancelled", value: sum("cancelled"), tone: "warn" },
    { label: "Lapsed", value: sum("lapsed") },
  ];
}

/** Money received for each month of the period, in rupees (months with nothing are 0, so the line is not broken). */
export function receivedLine(
  months: readonly { month: string; receivedPaise: number }[],
  from: string,
  to: string,
): TrendPoint[] {
  return monthSeries(
    new Map(months.map((m) => [m.month, m.receivedPaise / 100])),
    monthsBetween(from, to),
  );
}
