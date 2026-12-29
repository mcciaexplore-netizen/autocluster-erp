/** Planning insights charts: the weekly on-time line and the work-waiting donut are made from the same rows as the tables and bars beside them. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { topWithOther } from "@/lib/dashboard/chart-data";
import { onTimeByWeek, onTimeTable, weekStartOf } from "@/lib/planning/insights-calc";
import { onTimeLine, waitingRows } from "@/lib/planning/insight-charts";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const job = (promised: string, done: string) => ({ jobId: "j", ticketNo: "T", dept: "LAB", promised, done });

describe("weeks", () => {
  it("start on Monday, whatever day a date is", () => {
    expect(["2026-12-21", "2026-12-23", "2026-12-27"].map(weekStartOf)).toEqual(["2026-12-21", "2026-12-21", "2026-12-21"]);
    expect(weekStartOf("2026-12-28")).toBe("2026-12-28");
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28");
  });
});

describe("the on-time line", () => {
  const jobs = [
    job("2026-12-02", "2026-12-01"), // week of 30 Nov: on time
    job("2026-12-01", "2026-12-03"), // late
    job("2026-12-10", "2026-12-10"), // week of 7 Dec: on the promised day is on time
    job("2026-12-30", "2026-12-23"),
    job("2026-12-18", "2026-12-24"), // late
    job("2026-12-18", "2026-12-26"), // late
  ];

  it("has a point for each week a job was done in, oldest first, as a % of the jobs done that week", () => {
    const w = onTimeByWeek(jobs);
    expect(w.map((x) => [x.week, x.done, x.onTime])).toEqual([["2026-11-30", 2, 1], ["2026-12-07", 1, 1], ["2026-12-21", 3, 1]]);
    expect(onTimeLine(w).map((p) => [p.label, p.value])).toEqual([["30 Nov", 50], ["7 Dec", 100], ["21 Dec", 33]]);
  });

  it("counts the very jobs the table counts: the weeks add up to the table's overall figure", () => {
    const table = onTimeTable(jobs, ["2026-12"]);
    const w = onTimeByWeek(jobs.filter((j) => j.done.startsWith("2026-12")));
    expect(w.reduce((n, x) => n + x.done, 0)).toBe(table.overall.done);
    expect(w.reduce((n, x) => n + x.onTime, 0)).toBe(table.overall.onTime);
  });

  it("is drawn with its legend and every week in words, and no total (a per cent does not add up)", () => {
    const out = html(createElement(TrendChart, { title: "Jobs done on time, each week", unit: "jobs done on time (%)", fmt: "percent", points: onTimeLine(onTimeByWeek(jobs)) }));
    expect(out).toContain("Jobs done on time, each week: 30 Nov 50%, 7 Dec 100%, 21 Dec 33%");
    expect(out).toContain('aria-label="Legend"');
    expect(out).not.toContain("data-chart-total");
  });

  it("no job done, no weeks, no chart", () => {
    expect(onTimeByWeek([])).toEqual([]);
    expect(html(createElement(TrendChart, { title: "x", unit: "y", fmt: "percent", points: onTimeLine([]) }))).toBe("");
  });
});

describe("the work-waiting donut", () => {
  const waiting = [
    { deptCode: "LAB", name: "Testing Lab", hours: 12.5 },
    { deptCode: "CAL", name: "Calibration", hours: 7.5 },
    { deptCode: "RPT", name: "Rapid Prototyping", hours: 0 },
  ];

  it("is the hours in each department, the same hours as the bars, and its middle is their total", () => {
    const rows = waitingRows(waiting);
    expect(rows.map((r) => [r.label, r.value])).toEqual([["LAB: Testing Lab", 12.5], ["CAL: Calibration", 7.5], ["RPT: Rapid Prototyping", 0]]);
    const out = html(createElement(BreakdownChart, { title: "Hours of work waiting, by department", unit: "waiting", fmt: "hours", rows, kind: "donut" }));
    expect(out).toMatch(/tabular-nums[^>]*>20 h<\/span>/);
    expect(out).toContain("waiting in all");
    expect(out).toContain("LAB: Testing Lab (63%)");
    expect(out).not.toContain("RPT: Rapid Prototyping (");
    expect(out).toContain("LAB: Testing Lab 12.5 h");
  });

  it("with many departments the smallest are joined, and the total stays the same", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ deptCode: `D${i}`, name: `Dept ${i}`, hours: i + 1 }));
    const rows = topWithOther(waitingRows(many), 7, (n) => `${n} other departments`);
    expect(rows).toHaveLength(8);
    expect(rows.at(-1)?.label).toBe("3 other departments");
    expect(rows.reduce((n, r) => n + r.value, 0)).toBe(55);
  });

  it("nothing waiting, no donut", () => {
    expect(html(createElement(BreakdownChart, { title: "x", unit: "waiting", fmt: "hours", rows: waitingRows([{ deptCode: "A", name: "A", hours: 0 }]), kind: "donut" }))).toBe("");
  });
});
