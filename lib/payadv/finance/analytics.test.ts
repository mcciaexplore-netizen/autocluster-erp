import { describe, expect, it } from "vitest";
import { buildFinanceAnalytics, formatApprovalTime, type AnalyticsRow } from "./analytics";

// Wednesday 9 December 2026, noon in India. The 13 weekly buckets start on Sundays: 13 September .. 6 December.
const NOW = new Date("2026-12-09T06:30:00Z");

const row = (over: Partial<AnalyticsRow> = {}): AnalyticsRow => ({
  submittedAt: new Date("2026-12-08T05:00:00Z"),
  authorityApprovedAt: null,
  payeeName: "Acme",
  amount: "1000.00",
  totalPaid: "0.00",
  paymentMode: "NEFT",
  paymentDoneAt: null,
  ...over,
});

describe("buildFinanceAnalytics", () => {
  it("has 13 weekly buckets from the Sunday twelve weeks before this week's Sunday", () => {
    const a = buildFinanceAnalytics([], NOW);
    expect(a.weeks).toHaveLength(13);
    expect(a.weeks[0].start).toBe("2026-09-13");
    expect(a.weeks[12].start).toBe("2026-12-06");
    expect(a.maxWeeklyCount).toBe(1);
    expect(a.financialYear).toBe("2026-27");
    expect(a.submissionCount).toBe(0);
    expect(a.averageApprovalHours).toBeNull();
    expect(a.topVendors).toEqual([]);
  });

  it("counts submissions in their India week and ignores those older than the window", () => {
    const a = buildFinanceAnalytics(
      [
        row(), // 8 Dec: the current week
        row({ submittedAt: new Date("2026-12-06T20:00:00Z") }), // 7 Dec 01:30 IST: still the current week
        row({ submittedAt: new Date("2026-09-14T05:00:00Z") }), // the first bucket
        row({ submittedAt: new Date("2026-09-12T05:00:00Z") }), // the Saturday before: out of the window
        row({ submittedAt: new Date("2026-12-05T20:00:00Z") }), // Sunday 6 Dec 01:30 IST: the current week
      ],
      NOW,
    );
    expect(a.weeks[12].count).toBe(3);
    expect(a.weeks[0].count).toBe(1);
    expect(a.weeks.reduce((sum, week) => sum + week.count, 0)).toBe(4);
    expect(a.maxWeeklyCount).toBe(3);
    // the totals still include every row it was given
    expect(a.submissionCount).toBe(5);
  });

  it("splits NEFT and Cash by count and amount (never floats)", () => {
    const a = buildFinanceAnalytics([row({ amount: "0.10" }), row({ amount: "0.20" }), row({ paymentMode: "CASH", amount: "500.05" })], NOW);
    expect(a.modes).toEqual([
      { key: "NEFT", label: "NEFT", count: 2, amount: 0.3 },
      { key: "CASH", label: "Cash", count: 1, amount: 500.05 },
    ]);
    expect(a.totalSubmitted).toBe(500.35);
  });

  it("ranks the top five vendors by amount, ties by name", () => {
    const rows = [
      ...["V1", "V2", "V3", "V4", "V5", "V6"].map((name, i) => row({ payeeName: name, amount: `${(i + 1) * 100}.00` })),
      row({ payeeName: "V1", amount: "50.00" }),
    ];
    const a = buildFinanceAnalytics(rows, NOW);
    expect(a.topVendors.map((v) => v.name)).toEqual(["V6", "V5", "V4", "V3", "V2"]);
    const tie = buildFinanceAnalytics([row({ payeeName: "B", amount: "10.00" }), row({ payeeName: "A", amount: "10.00" })], NOW);
    expect(tie.topVendors.map((v) => v.name)).toEqual(["A", "B"]);
    expect(buildFinanceAnalytics([row({ payeeName: "V1", amount: "100.00" }), row({ payeeName: "V1", amount: "50.00" })], NOW).topVendors[0]).toEqual({ name: "V1", count: 2, amount: 150 });
  });

  it("averages the time the authority took to recommend, over recommended requests only", () => {
    const a = buildFinanceAnalytics(
      [
        row({ submittedAt: new Date("2026-12-01T00:00:00Z"), authorityApprovedAt: new Date("2026-12-01T02:00:00Z") }),
        row({ submittedAt: new Date("2026-12-01T00:00:00Z"), authorityApprovedAt: new Date("2026-12-01T06:00:00Z") }),
        row(),
      ],
      NOW,
    );
    expect(a.approvalCount).toBe(2);
    expect(a.averageApprovalHours).toBe(4);
  });

  it("paid is a NEFT request's total paid (capped at its amount) and a Cash Voucher's amount once Payment Done", () => {
    const a = buildFinanceAnalytics(
      [
        row({ amount: "1000.00", totalPaid: "400.00" }),
        row({ amount: "1000.00", totalPaid: "1500.00" }), // can never count more than the amount
        row({ paymentMode: "CASH", amount: "300.00", paymentDoneAt: new Date("2026-12-02T00:00:00Z") }),
        row({ paymentMode: "CASH", amount: "200.00" }),
      ],
      NOW,
    );
    expect(a.totalSubmitted).toBe(2500);
    expect(a.totalPaid).toBe(1700);
    expect(a.stillPending).toBe(800);
  });
});

describe("formatApprovalTime", () => {
  it("shows hours under two days, days after, and a dash for nothing", () => {
    expect(formatApprovalTime(null)).toBe("-");
    expect(formatApprovalTime(3.54)).toBe("3.5 hrs");
    expect(formatApprovalTime(47.9)).toBe("47.9 hrs");
    expect(formatApprovalTime(48)).toBe("2.0 days");
    expect(formatApprovalTime(51)).toBe("2.1 days");
  });
});
