/**
 * The executive dashboard of an executive Recommending Authority (the original "DG Executive Dashboard"):
 * an organisation-wide pipeline summary and how long each hand-over takes. Port of the original
 * lib/advice/dg-dashboard.ts. Pure: the loader supplies the rows and the clock.
 *
 * Aggregates only: nobody sees a request they could not otherwise see; the page shows counts, amounts and averages.
 * Requests that wait on an extra approval level (an organisation's own addition) are counted on their own card,
 * so the cards still add up to what is in flight.
 */
import { lastMonths, monthSeries, type TrendPoint } from "@/lib/dashboard/chart-data";
import type { BreakdownRow } from "@/lib/dashboard/types";
import { istCalendarParts } from "@/lib/payadv/date-time";

const HOUR_MS = 60 * 60 * 1000;

/** The Finance steps the original's "In Finance Processing" card adds up. */
export const EXECUTIVE_FINANCE_PROCESSING_TABS = [
  "received_in_process",
  "verified_ready_payment",
  "partial_payment_done",
  "fully_payment_settled",
  "payment_done",
] as const;

export type SummaryMetric = { tab: string; count: number; sum: number };

/** Tab key of the card that adds up every request waiting on an extra approval level. */
export const APPROVAL_LEVELS_TAB = "approval_levels";

/**
 * The cards, in order: Waiting on Authority, (Waiting on Approval Levels, only when `withApprovalLevels`),
 * Awaiting Finance Review, In Finance Processing (the sum of the Finance steps), Sent Back.
 * `rows` holds one metric per tab (see PIPELINE_SUMMARY_STAGES, and one per `approval_N`).
 */
export function buildExecutiveSummaryMetrics(rows: SummaryMetric[], withApprovalLevels = false): SummaryMetric[] {
  const metric = (tab: string) => rows.find((row) => row.tab === tab) ?? { tab, count: 0, sum: 0 };
  const total = (tab: string, tabs: readonly SummaryMetric[]): SummaryMetric => tabs.reduce((acc, row) => ({ tab, count: acc.count + row.count, sum: acc.sum + row.sum }), { tab, count: 0, sum: 0 });
  const processing = total("finance_processing", EXECUTIVE_FINANCE_PROCESSING_TABS.map(metric));
  const levels = total(APPROVAL_LEVELS_TAB, rows.filter((row) => /^approval_\d+$/.test(row.tab)));
  return [metric("waiting_authority"), ...(withApprovalLevels ? [levels] : []), metric("awaiting_finance"), processing, metric("sent_back")];
}

/** The bars of "Requests by stage": one for each card, the very number the card shows. */
export function stageChartRows(cards: readonly { tab: string; label: string }[], metrics: readonly SummaryMetric[]): BreakdownRow[] {
  return cards.map((c) => ({ label: c.label, value: metrics.find((m) => m.tab === c.tab)?.count ?? 0 }));
}

const monthKey = (d: Date) => {
  const p = istCalendarParts(d);
  return `${p.year}-${String(p.month).padStart(2, "0")}`;
};

/** Requests submitted in each of the last `months` months (India's calendar, this month last); a month with none is 0. */
export function requestsPerMonth(rows: readonly { submittedAt: Date }[], now: Date, months = 12): TrendPoint[] {
  const wanted = lastMonths(monthKey(now), months);
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(monthKey(r.submittedAt), (counts.get(monthKey(r.submittedAt)) ?? 0) + 1);
  return monthSeries(counts, wanted);
}

export type IntervalRow = {
  id: string;
  reference: string;
  status: string;
  submittedAt: Date;
  authorityApprovedAt: Date | null;
  financeReceivedAt: Date | null;
  paymentDoneAt: Date | null;
  firstPaymentAt: Date | null;
};

export type IntervalMetric = {
  key: "authority" | "intake" | "processing";
  label: string;
  description: string;
  completedCount: number;
  averageHours: number | null;
  stuckCount: number;
  longestPending: { reference: string; hours: number } | null;
};

function metric(
  rows: IntervalRow[],
  now: Date,
  definition: Pick<IntervalMetric, "key" | "label" | "description"> & {
    start: (row: IntervalRow) => Date | null;
    end: (row: IntervalRow) => Date | null;
    isPending: (row: IntervalRow) => boolean;
  },
): IntervalMetric {
  const completed: number[] = [];
  const pending: { reference: string; hours: number }[] = [];
  for (const row of rows) {
    const start = definition.start(row);
    const end = definition.end(row);
    if (start && end && end >= start) completed.push(end.getTime() - start.getTime());
    if (start && !end && definition.isPending(row)) {
      pending.push({ reference: row.reference, hours: Math.max(0, now.getTime() - start.getTime()) / HOUR_MS });
    }
  }
  pending.sort((a, b) => b.hours - a.hours);
  return {
    key: definition.key,
    label: definition.label,
    description: definition.description,
    completedCount: completed.length,
    averageHours: completed.length ? completed.reduce((total, value) => total + value, 0) / completed.length / HOUR_MS : null,
    stuckCount: pending.length,
    longestPending: pending[0] ?? null,
  };
}

/** The three hand-over times of the original: authority response, Finance intake, Finance processing. `now` is the caller's clock. */
export function calculateIntervalMetrics(rows: IntervalRow[], now: Date): IntervalMetric[] {
  return [
    metric(rows, now, {
      key: "authority", label: "Authority Response Time", description: "Submission → recommendation",
      start: (row) => row.submittedAt, end: (row) => row.authorityApprovedAt,
      isPending: (row) => row.status === "SUBMITTED",
    }),
    metric(rows, now, {
      key: "intake", label: "Finance Intake Time", description: "Recommendation → received by Finance",
      start: (row) => row.authorityApprovedAt, end: (row) => row.financeReceivedAt,
      isPending: (row) => row.status === "SUBMITTED",
    }),
    metric(rows, now, {
      key: "processing", label: "Finance Processing Time", description: "Received by Finance → first payment",
      start: (row) => row.financeReceivedAt,
      end: (row) => row.firstPaymentAt ?? row.paymentDoneAt,
      isPending: (row) => row.status === "SUBMITTED",
    }),
  ];
}

export function formatDuration(hours: number | null): string {
  if (hours === null) return "-";
  return hours < 48 ? `${hours.toFixed(1)} hrs` : `${(hours / 24).toFixed(1)} days`;
}
