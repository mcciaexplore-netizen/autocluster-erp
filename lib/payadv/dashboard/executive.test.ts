import { describe, expect, it } from "vitest";
import { APPROVAL_LEVELS_TAB, buildExecutiveSummaryMetrics, calculateIntervalMetrics, formatDuration, type IntervalRow } from "./executive";

const at = (hours: number) => new Date(Date.UTC(2026, 8, 1, hours));
const row = (overrides: Partial<IntervalRow> = {}): IntervalRow => ({
  id: "one",
  reference: "ORG/2026-27/0001",
  status: "SUBMITTED",
  submittedAt: at(0),
  authorityApprovedAt: null,
  financeReceivedAt: null,
  paymentDoneAt: null,
  firstPaymentAt: null,
  ...overrides,
});

describe("executive interval metrics (port of dg-dashboard)", () => {
  it("builds four cards and exactly sums the five Finance-processing stages", () => {
    const metrics = buildExecutiveSummaryMetrics([
      { tab: "waiting_authority", count: 2, sum: 20 },
      { tab: "awaiting_finance", count: 3, sum: 30 },
      { tab: "received_in_process", count: 1, sum: 10 },
      { tab: "verified_ready_payment", count: 2, sum: 20 },
      { tab: "partial_payment_done", count: 3, sum: 30 },
      { tab: "fully_payment_settled", count: 4, sum: 40 },
      { tab: "payment_done", count: 5, sum: 50 },
      { tab: "sent_back", count: 6, sum: 60 },
    ]);
    expect(metrics).toHaveLength(4);
    expect(metrics.map((m) => m.tab)).toEqual(["waiting_authority", "awaiting_finance", "finance_processing", "sent_back"]);
    expect(metrics[2]).toEqual({ tab: "finance_processing", count: 15, sum: 150 });
  });

  it("adds one card for requests waiting on an extra approval level, summing every level", () => {
    const metrics = buildExecutiveSummaryMetrics(
      [
        { tab: "waiting_authority", count: 1, sum: 5 },
        { tab: "approval_1", count: 2, sum: 20 },
        { tab: "approval_2", count: 1, sum: 7 },
      ],
      true,
    );
    expect(metrics).toHaveLength(5);
    expect(metrics[1]).toEqual({ tab: APPROVAL_LEVELS_TAB, count: 3, sum: 27 });
  });

  it("averages only completed intervals and reports pending work separately", () => {
    const metrics = calculateIntervalMetrics(
      [row({ id: "completed", authorityApprovedAt: at(4), financeReceivedAt: at(6), firstPaymentAt: at(10) }), row({ id: "pending", reference: "ORG/2026-27/0002", submittedAt: at(2) })],
      at(12),
    );
    expect(metrics[0]).toMatchObject({ completedCount: 1, averageHours: 4, stuckCount: 1 });
    expect(metrics[0].longestPending).toMatchObject({ reference: "ORG/2026-27/0002", hours: 10 });
    expect(metrics[1]).toMatchObject({ completedCount: 1, averageHours: 2, stuckCount: 0 });
    expect(metrics[2]).toMatchObject({ completedCount: 1, averageHours: 4, stuckCount: 0 });
  });

  it("uses the first NEFT payment or Cash payment-done timestamp as processing completion", () => {
    const metrics = calculateIntervalMetrics([row({ id: "partial", financeReceivedAt: at(2), firstPaymentAt: at(5) }), row({ id: "cash", financeReceivedAt: at(3), paymentDoneAt: at(9) })], at(12));
    expect(metrics[2]).toMatchObject({ completedCount: 2, averageHours: 4.5 });
  });

  it("does not count sent-back rows as currently stuck", () => {
    const [authority] = calculateIntervalMetrics([row({ status: "SENT_BACK" })], at(12));
    expect(authority.stuckCount).toBe(0);
  });

  it("formats short durations as hours and longer ones as days", () => {
    expect(formatDuration(null)).toBe("-");
    expect(formatDuration(12)).toBe("12.0 hrs");
    expect(formatDuration(60)).toBe("2.5 days");
  });
});
