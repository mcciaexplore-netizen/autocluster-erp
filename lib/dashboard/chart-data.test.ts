import { describe, expect, it } from "vitest";
import { ACTUAL_COLOUR, axisLabel, breakdownChart, CHART_COLOURS, compactRupees, compareChart, dayShort, lastMonths, monthSeries, monthsBetween, sharePct, TONE_COLOURS, topWithOther, trendChart } from "./chart-data";

const rows = [
  { label: "Being written", value: 6 },
  { label: "Waiting for review", value: 3 },
  { label: "Authorised", value: 0 },
  { label: "Being amended", value: 1, tone: "warn" as const },
];

describe("breakdownChart: what a breakdown chart draws", () => {
  it("a donut draws the rows that have something in them; its total is the sum of every row, as the list beneath says", () => {
    const d = breakdownChart(rows, "donut");
    expect(d.rows.map((r) => r.label)).toEqual(["Being written", "Waiting for review", "Being amended"]);
    expect(d.total).toBe(10);
    expect(d.rows.reduce((n, r) => n + r.value, 0)).toBe(d.total);
  });

  it("bars draw every row, so a step with nothing in it shows as an empty bar; the total is the same", () => {
    const d = breakdownChart(rows, "bars");
    expect(d.rows.map((r) => [r.label, r.value])).toEqual([["Being written", 6], ["Waiting for review", 3], ["Authorised", 0], ["Being amended", 1]]);
    expect(d.total).toBe(10);
    expect(d.max).toBe(6);
  });

  it("a donut gives each slice its own colour; bars use one colour; a row with a tone keeps its tone in both", () => {
    const donut = breakdownChart(rows, "donut").rows.map((r) => r.colour);
    expect(donut).toEqual([CHART_COLOURS[0], CHART_COLOURS[1], TONE_COLOURS.warn]);
    expect(new Set(breakdownChart(rows.slice(0, 3), "bars").rows.map((r) => r.colour))).toEqual(new Set([CHART_COLOURS[0]]));
    expect(breakdownChart(rows, "bars").rows[3].colour).toBe(TONE_COLOURS.warn);
  });

  it("keeps money amounts as they are (rupees, with paise): nothing is rounded away", () => {
    const d = breakdownChart([{ label: "Over 90 days", value: 125000 }, { label: "Not yet due", value: 75000.5 }], "bars");
    expect(d.total).toBe(200000.5);
    expect(d.rows.map((r) => r.value)).toEqual([125000, 75000.5]);
  });

  it("nothing in the rows is nothing to draw", () => {
    expect(breakdownChart([], "donut")).toEqual({ rows: [], total: 0, max: 0 });
    expect(breakdownChart([{ label: "A", value: 0 }], "donut").rows).toEqual([]);
  });
});

describe("shares and labels", () => {
  it("a share is a whole per cent of the total, and 0 when there is no total", () => {
    expect(sharePct(6, 10)).toBe(60);
    expect(sharePct(1, 3)).toBe(33);
    expect(sharePct(0, 0)).toBe(0);
  });
  it("a long label is cut to fit an axis; a short one is left alone", () => {
    expect(axisLabel("Lab")).toBe("Lab");
    expect(axisLabel("Reports waiting for the reviewer")).toHaveLength(16);
    expect(axisLabel("Reports waiting for the reviewer").endsWith("…")).toBe(true);
  });
});

describe("compareChart: actual against a target or budget", () => {
  it("keeps each row's actual and target, and the largest figure for the scale", () => {
    const d = compareChart({ rows: [{ label: "Lab", actual: 100000, target: 200000 }, { label: "Calibration", actual: 50000, target: null }] });
    expect(d.rows).toEqual([{ label: "Lab", actual: 100000, target: 200000 }, { label: "Calibration", actual: 50000, target: null }]);
    expect(d.hasTarget).toBe(true);
    expect(d.max).toBe(200000);
  });
  it("with no target set anywhere, only the actual figures are drawn", () => {
    const d = compareChart({ rows: [{ label: "Lab", actual: 100000, target: null }] });
    expect(d.hasTarget).toBe(false);
    expect(d.max).toBe(100000);
    expect(ACTUAL_COLOUR).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("lines over time", () => {
  it("trendChart draws every point as given; its total is the sum of all of them (the figure above the line)", () => {
    const d = trendChart([{ label: "Oct 26", value: 4 }, { label: "Nov 26", value: 0 }, { label: "Dec 26", value: 6 }]);
    expect(d.points.map((p) => p.value)).toEqual([4, 0, 6]);
    expect(d.total).toBe(10);
    expect(d.max).toBe(6);
    expect(trendChart([])).toEqual({ points: [], total: 0, max: 0 });
  });

  it("lastMonths counts back across the new year, oldest first", () => {
    expect(lastMonths("2026-12", 3)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(lastMonths("2027-02", 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(lastMonths("2026-12", 1)).toEqual(["2026-12"]);
  });

  it("monthsBetween lists every month from the first date's to the last date's, and keeps the latest when there are too many", () => {
    expect(monthsBetween("2026-10-15", "2026-12-02")).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(monthsBetween("2026-12-01", "2026-12-31")).toEqual(["2026-12"]);
    expect(monthsBetween("2026-11-30", "2027-01-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(monthsBetween("2020-01-01", "2026-12-31", 3)).toEqual(["2026-10", "2026-11", "2026-12"]);
  });

  it("monthSeries gives a month with nothing in it a 0, so the line is not broken, and short labels", () => {
    const pts = monthSeries(new Map([["2026-10", 5], ["2026-12", 7]]), ["2026-10", "2026-11", "2026-12"]);
    expect(pts).toEqual([{ label: "Oct 26", value: 5 }, { label: "Nov 26", value: 0 }, { label: "Dec 26", value: 7 }]);
    expect(dayShort("2026-12-04")).toBe("4 Dec");
  });

  it("compactRupees writes money short in lakh and crore, the Indian way", () => {
    expect([950, 12000, 125000, 3_500_000, 35_000_000].map(compactRupees)).toEqual(["₹950", "₹12K", "₹1.3L", "₹35L", "₹3.5Cr"]);
    expect(compactRupees(0)).toBe("₹0");
  });
});

describe("topWithOther: a donut with a colour for every slice", () => {
  const rows = ["A", "B", "C", "D", "E"].map((label, i) => ({ label, value: [5, 9, 1, 3, 2][i] }));
  it("keeps the biggest rows, biggest first, and adds the rest into one slice: the total does not change", () => {
    const out = topWithOther(rows, 3, (n) => `${n} others`);
    expect(out.map((r) => [r.label, r.value])).toEqual([["B", 9], ["A", 5], ["D", 3], ["2 others", 3]]);
    expect(out.reduce((n, r) => n + r.value, 0)).toBe(rows.reduce((n, r) => n + r.value, 0));
  });
  it("with no more rows than it keeps, nothing is joined", () => {
    expect(topWithOther(rows, 5, (n) => `${n} others`).map((r) => r.label)).toEqual(["B", "A", "D", "E", "C"]);
    expect(topWithOther([], 3, (n) => `${n} others`)).toEqual([]);
  });
});
