import { describe, expect, it } from "vitest";
import { APPROVAL_LEVELS_TAB, buildExecutiveSummaryMetrics, calculateIntervalMetrics, formatDuration, requestsPerMonth, stageChartRows, type IntervalRow } from "./executive";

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

describe("the executive dashboard's charts", () => {
  const cards = [
    { tab: "waiting_authority", label: "Waiting on Authority" },
    { tab: "awaiting_finance", label: "Awaiting Finance Review" },
    { tab: "finance_processing", label: "In Finance Processing" },
    { tab: "sent_back", label: "Sent Back" },
  ];
  const metrics = buildExecutiveSummaryMetrics([
    { tab: "waiting_authority", count: 2, sum: 20 },
    { tab: "awaiting_finance", count: 3, sum: 30 },
    { tab: "received_in_process", count: 1, sum: 10 },
    { tab: "payment_done", count: 5, sum: 50 },
    { tab: "sent_back", count: 6, sum: 60 },
  ]);

  it("the stage bars are the numbers on the cards, in the cards' order, and a stage with nothing is a bar of 0", () => {
    expect(stageChartRows(cards, metrics).map((r) => [r.label, r.value])).toEqual([["Waiting on Authority", 2], ["Awaiting Finance Review", 3], ["In Finance Processing", 6], ["Sent Back", 6]]);
    expect(stageChartRows([{ tab: "nothing_here", label: "Empty stage" }], metrics)).toEqual([{ label: "Empty stage", value: 0 }]);
  });

  it("the month line has a point for each of the last 12 months in India's calendar, this month last; a month with none is 0", () => {
    const now = new Date("2026-12-24T10:00:00Z");
    const pts = requestsPerMonth([{ submittedAt: new Date("2026-12-01T01:00:00Z") }, { submittedAt: new Date("2026-12-23T08:00:00Z") }, { submittedAt: new Date("2026-10-15T08:00:00Z") }], now);
    expect(pts).toHaveLength(12);
    expect(pts[0].label).toBe("Jan 26");
    expect(pts.at(-1)).toEqual({ label: "Dec 26", value: 2 });
    expect(pts.find((p) => p.label === "Nov 26")?.value).toBe(0);
    expect(pts.find((p) => p.label === "Oct 26")?.value).toBe(1);
  });

  it("a request submitted late on the 31st (UTC) is counted in the next month when it is already the 1st in India", () => {
    const now = new Date("2026-12-24T10:00:00Z");
    const pts = requestsPerMonth([{ submittedAt: new Date("2026-11-30T19:00:00Z") }], now);
    expect(pts.find((p) => p.label === "Dec 26")?.value).toBe(1);
    expect(pts.find((p) => p.label === "Nov 26")?.value).toBe(0);
  });

  it("requests older than 12 months are not on the line, so its total is what was submitted in these months", () => {
    const now = new Date("2026-12-24T10:00:00Z");
    const rows = [{ submittedAt: new Date("2025-11-10T08:00:00Z") }, { submittedAt: new Date("2025-12-10T08:00:00Z") }, { submittedAt: new Date("2026-01-10T08:00:00Z") }, { submittedAt: new Date("2026-06-10T08:00:00Z") }];
    expect(requestsPerMonth(rows, now).reduce((n, p) => n + p.value, 0)).toBe(2);
  });
});
