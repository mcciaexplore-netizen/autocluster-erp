/** Attendance charts: made from the same day views as the figures beside them, so the totals agree; counts only, and plain words. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AttChart } from "@/components/attendance/AttendanceCharts";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { TrendChart } from "@/components/dashboard/trend-chart";
import type { DayView } from "@/lib/attendance/calendar";
import { countDay, dayRows, dayTotal, hoursPerDay, myDaysRows, presentPerDay } from "@/lib/attendance/charts";
import { tally } from "@/lib/attendance/summary";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const day = (d: string, status: DayView["status"], over: Partial<DayView> = {}, hours: number | null = null): DayView => ({
  day: d,
  kind: "working",
  status,
  wfh: false,
  missedCheckout: false,
  record: hours === null ? null : { checkIn: new Date(), checkOut: new Date(), status: "present", isWfh: false, isExtraWork: false, isLate: false, isEarlyOut: false, hoursWorked: hours },
  ...over,
});

describe("My summary: how your days counted", () => {
  const views = [
    day("2026-12-01", "present", {}, 8.5),
    day("2026-12-02", "present", {}, 9),
    day("2026-12-03", "wfh", { wfh: true }, 7.25),
    day("2026-12-04", "leave", { leave: { half: "none", typeName: "Casual", color: "#000" } }),
    day("2026-12-05", "absent"),
    day("2026-12-06", "weekly_off", { kind: "weekly_off" }),
    // A holiday that was worked: extra work, not a present day, but its hours still count.
    day("2026-12-07", "present", { kind: "holiday", record: { checkIn: new Date(), checkOut: new Date(), status: "present", isWfh: false, isExtraWork: true, isLate: false, isEarlyOut: false, hoursWorked: 3 } }),
    day("2026-12-08", "upcoming"),
  ];
  const t = tally(views);

  it("the donut is exactly the Present, WFH, Leave and Absent figures, in that order", () => {
    expect(myDaysRows(t).map((r) => [r.label, r.value])).toEqual([["Present", t.present], ["Working from home", t.wfh], ["On leave", t.leave], ["Absent", t.absent]]);
    expect([t.present, t.wfh, t.leave, t.absent]).toEqual([2, 1, 1, 1]);
  });

  it("is drawn with the days counted in the middle, a legend naming each part, and half days written as half", () => {
    const half = { present: 10.5, wfh: 2, leave: 1.5, absent: 1 };
    const out = html(createElement(AttChart, null, createElement(BreakdownChart, { title: "How your days counted this month", unit: "days", rows: myDaysRows(half), kind: "donut" })));
    expect(out).toMatch(/tabular-nums[^>]*>15<\/span>/);
    expect(out).toContain("days in all");
    expect(out).toContain("Present (70%)");
    expect(out).toContain("On leave (10%)");
    expect(out).toContain("Absent (7%)");
    expect(out).toContain("--att-card");
  });

  it("the hours line has a point for each working day so far (a day with none is 0), a day off only if it was worked, and none for days to come; it adds up to the Hours figure", () => {
    const pts = hoursPerDay(views);
    expect(pts.map((p) => [p.label, p.value])).toEqual([["1 Dec", 8.5], ["2 Dec", 9], ["3 Dec", 7.25], ["4 Dec", 0], ["5 Dec", 0], ["7 Dec", 3]]);
    expect(pts.reduce((n, p) => n + p.value, 0)).toBe(t.hours);
  });

  it("the line says its total above it: the Hours figure", () => {
    const out = html(createElement(TrendChart, { title: "Hours worked each day", unit: "hours worked", fmt: "hours", points: hoursPerDay(views) }));
    expect(/data-chart-total[^>]*>([^<]*)</.exec(out)?.[1]).toBe("27.8 h");
    expect(out).toContain("hours worked in all");
  });
});

describe("Daily report: how the day counted", () => {
  const views = [
    day("2026-12-03", "present", {}, 8),
    day("2026-12-03", "wfh", { wfh: true }, 8),
    day("2026-12-03", "half_day", {}, 4),
    day("2026-12-03", "present", { missedCheckout: true }, null),
    day("2026-12-03", "absent"),
    day("2026-12-03", "leave", { leave: { half: "none", typeName: "Casual", color: "#000" } }),
    day("2026-12-03", "holiday", { kind: "holiday" }),
    day("2026-12-03", "weekly_off", { kind: "weekly_off" }),
    day("2026-12-03", "untracked"),
  ];

  it("counts a person once: present (checked in, working from home or half a day), on leave, or absent (none, or a missed check-out); a day off or before go-live counts no one", () => {
    expect(countDay(views)).toEqual({ present: 3, onLeave: 1, absent: 2, notInYet: 0 });
    expect(dayTotal(countDay(views))).toBe(6);
  });

  it("today, someone who has not checked in yet is Not in yet, never absent", () => {
    const c = countDay([...views, day("2026-12-03", "pending")]);
    expect(c.notInYet).toBe(1);
    expect(c.absent).toBe(2);
    expect(dayRows(c).map((r) => r.label)).toEqual(["Present", "On leave", "Absent", "Not in yet"]);
    expect(dayRows(countDay(views)).map((r) => r.label)).toEqual(["Present", "On leave", "Absent"]);
  });

  it("the donut's total is the people counted, and counts only: no name is in it", () => {
    const c = countDay(views);
    const out = html(createElement(BreakdownChart, { title: "How the day counted", unit: "people", rows: dayRows(c), kind: "donut" }));
    expect(out).toMatch(/tabular-nums[^>]*>6<\/span>/);
    expect(out).toContain("Present (50%)");
    expect(out).toContain("Absent (33%)");
    expect(out).toContain("How the day counted: Present 3, On leave 1, Absent 2");
  });

  it("the line has the people present on each counted day, oldest first, and leaves out a day nobody is counted on", () => {
    const days = [
      { day: "2026-12-01", counts: { present: 5, onLeave: 1, absent: 0, notInYet: 0 } },
      { day: "2026-12-02", counts: { present: 0, onLeave: 0, absent: 0, notInYet: 0 } },
      { day: "2026-12-03", counts: { present: 4, onLeave: 1, absent: 1, notInYet: 0 } },
    ];
    expect(presentPerDay(days)).toEqual([{ label: "1 Dec", value: 5 }, { label: "3 Dec", value: 4 }]);
    const out = html(createElement(TrendChart, { title: "People present each day", unit: "people present", hideTotal: true, points: presentPerDay(days) }));
    expect(out).not.toContain("data-chart-total");
    expect(out).toContain("People present each day: 1 Dec 5, 3 Dec 4");
    expect(out).toContain('aria-label="Legend"');
  });
});
