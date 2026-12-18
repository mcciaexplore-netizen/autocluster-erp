import "server-only";
import type { AprRequestType } from "./types";
import * as store from "./store/request-reads";

/** Read-only summaries for the report screens. Dates are inclusive "YYYY-MM-DD" in Indian time; drafts never count. */

const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const isDay = (d?: string): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
/** The range as the store reads it: the start of the first day and the start of the day after the last (Indian time), either may be missing. */
const inRange = (range: { from?: string; to?: string }): store.ReportPeriod => ({
  from: isDay(range.from) ? istStart(range.from) : undefined,
  toExclusive: isDay(range.to) ? new Date(istStart(range.to).getTime() + 86400000) : undefined,
});

/*
 * The sums and counts of the report queries (the total amount, how many approved / rejected, how many still open: waiting for an approver or
 * sent back and waiting for the person who raised it) are database expressions: they live in the store, quoted there in full.
 */

/* ---------------------------------------------------------------- HR */

export type HrReportRow = { name: string; total: number; approved: number; pending: number; rejected: number; amountPaise: number };
export type HrMonthRow = { month: string; total: number; amountPaise: number };

export async function hrReport(range: { from?: string; to?: string }): Promise<{ byCategory: HrReportRow[]; byMonth: HrMonthRow[]; total: number; amountPaise: number }> {
  // Live requests only: historical tickets imported from an older system are archives, never counted here.
  const period = inRange(range);
  const [byCategory, byMonth] = await Promise.all([
    store.selectHrReportByCategory(period),
    store.selectHrReportByMonth(period),
  ]);
  return { byCategory, byMonth, total: byCategory.reduce((a, r) => a + r.total, 0), amountPaise: byCategory.reduce((a, r) => a + r.amountPaise, 0) };
}

/* ---------------------------------------------------------------- turnaround */

export type TurnaroundRow = {
  id: string;
  requestNo: string | null;
  type: AprRequestType;
  categoryName: string | null;
  approverName: string | null;
  status: "approved" | "rejected";
  hours: number;
};
export type TurnaroundGroup = { name: string; count: number; avgHours: number; minHours: number; maxHours: number };

const group = (rows: TurnaroundRow[], key: (r: TurnaroundRow) => string): TurnaroundGroup[] => {
  const map = new Map<string, number[]>();
  for (const r of rows) map.set(key(r), [...(map.get(key(r)) ?? []), r.hours]);
  return [...map.entries()]
    .map(([name, h]) => ({ name, count: h.length, avgHours: h.reduce((a, b) => a + b, 0) / h.length, minHours: Math.min(...h), maxHours: Math.max(...h) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

/** How long decided requests took from submission to the decision, overall, by approver and by category. */
export async function turnaround(range: { from?: string; to?: string }, types?: AprRequestType[]): Promise<{ rows: TurnaroundRow[]; byApprover: TurnaroundGroup[]; byCategory: TurnaroundGroup[]; avgHours: number | null }> {
  const rows = await store.selectTurnaroundRows(inRange(range), types);
  const clean = rows.map((r) => ({ ...r, status: r.status as "approved" | "rejected", hours: Math.max(0, r.hours) }));
  return {
    rows: clean,
    byApprover: group(clean, (r) => r.approverName ?? "(unknown)"),
    byCategory: group(clean, (r) => r.categoryName ?? "(none)"),
    avgHours: clean.length ? clean.reduce((a, r) => a + r.hours, 0) / clean.length : null,
  };
}

/** "3.2 h" under a day, "1.4 days" above. */
export function formatDuration(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 24) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}
