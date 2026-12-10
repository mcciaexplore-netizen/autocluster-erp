/**
 * The overview panels under the Finance dashboard's pipeline summary (port of the computations at the top of the original
 * app/admin/page.tsx): submissions per week for the last 13 weeks, the breakdown by payment type, the top five vendors, the
 * average time the authority took to recommend, and the financial year's totals.
 *
 * Pure: no database, no clock (`now` is passed in). Money is added in integer paise, never as floats.
 */
import { addCalendarDays, calendarDayOfWeek, calendarDaysBetween, todayInIst } from "@/lib/payadv/date-time";
import { financialYearFor } from "@/lib/payadv/serial";
import { toPaise } from "@/lib/pricing";

export interface AnalyticsRow {
  submittedAt: Date;
  authorityApprovedAt: Date | null;
  payeeName: string;
  amount: string;
  totalPaid: string;
  paymentMode: string;
  paymentDoneAt: Date | null;
}

export interface FinanceAnalytics {
  financialYear: string;
  weeks: { start: string; count: number }[];
  maxWeeklyCount: number;
  modes: { key: "NEFT" | "CASH"; label: string; count: number; amount: number }[];
  topVendors: { name: string; count: number; amount: number }[];
  averageApprovalHours: number | null;
  approvalCount: number;
  totalSubmitted: number;
  totalPaid: number;
  stillPending: number;
  submissionCount: number;
}

const rupees = (paise: number) => paise / 100;

/** Computes every panel from the financial year's rows. */
export function buildFinanceAnalytics(rows: readonly AnalyticsRow[], now: Date): FinanceAnalytics {
  const today = todayInIst(now);
  const weekStart = addCalendarDays(today, -calendarDayOfWeek(today) - 12 * 7);
  const weeks = Array.from({ length: 13 }, (_, index) => ({ start: addCalendarDays(weekStart, index * 7), count: 0 }));
  const modes = { NEFT: { count: 0, paise: 0 }, CASH: { count: 0, paise: 0 } };
  const vendors = new Map<string, { count: number; paise: number }>();
  let approvalMs = 0;
  let approvalCount = 0;
  let submittedPaise = 0;
  let paidPaise = 0;

  for (const row of rows) {
    const amount = toPaise(row.amount);
    submittedPaise += amount;
    paidPaise += row.paymentMode === "CASH" ? (row.paymentDoneAt ? amount : 0) : Math.min(toPaise(row.totalPaid), amount);

    const mode = row.paymentMode === "CASH" ? modes.CASH : modes.NEFT;
    mode.count += 1;
    mode.paise += amount;

    const vendor = vendors.get(row.payeeName) ?? { count: 0, paise: 0 };
    vendor.count += 1;
    vendor.paise += amount;
    vendors.set(row.payeeName, vendor);

    if (row.authorityApprovedAt) {
      approvalMs += Math.max(0, row.authorityApprovedAt.getTime() - row.submittedAt.getTime());
      approvalCount += 1;
    }

    const weekIndex = Math.floor(calendarDaysBetween(weekStart, todayInIst(row.submittedAt)) / 7);
    if (weekIndex >= 0 && weekIndex < weeks.length) weeks[weekIndex].count += 1;
  }

  return {
    financialYear: financialYearFor(now),
    weeks,
    maxWeeklyCount: Math.max(1, ...weeks.map((week) => week.count)),
    modes: [
      { key: "NEFT", label: "NEFT", count: modes.NEFT.count, amount: rupees(modes.NEFT.paise) },
      { key: "CASH", label: "Cash", count: modes.CASH.count, amount: rupees(modes.CASH.paise) },
    ],
    topVendors: [...vendors.entries()]
      .sort(([nameA, a], [nameB, b]) => b.paise - a.paise || nameA.localeCompare(nameB))
      .slice(0, 5)
      .map(([name, value]) => ({ name, count: value.count, amount: rupees(value.paise) })),
    averageApprovalHours: approvalCount ? approvalMs / approvalCount / 3_600_000 : null,
    approvalCount,
    totalSubmitted: rupees(submittedPaise),
    totalPaid: rupees(paidPaise),
    stillPending: rupees(Math.max(0, submittedPaise - paidPaise)),
    submissionCount: rows.length,
  };
}

/** "3.5 hrs" under two days, otherwise "2.1 days"; "-" when nobody was recommended yet. */
export function formatApprovalTime(hours: number | null): string {
  if (hours === null) return "-";
  return hours < 48 ? `${hours.toFixed(1)} hrs` : `${(hours / 24).toFixed(1)} days`;
}
