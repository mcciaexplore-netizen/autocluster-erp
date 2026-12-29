/** Inventory insights: the spend-share donut keeps each department's colour from the month chart, and joins the smallest into one slice. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { breakdownChart, topWithOther } from "@/lib/dashboard/chart-data";
import { SERIES_COLOURS, spendShareRows } from "@/lib/inventory/insight-charts";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const byDept = [
  { key: "PPF", name: "PPF: Demo Plastics", paise: 2_500_000 },
  { key: "RPT", name: "RPT: Demo Prototyping", paise: 7_550_050 },
  { key: "LAB", name: "LAB: Demo Lab", paise: 1_000_000 },
  { key: "INTERNAL", name: "Internal use", paise: 0 },
];

describe("spend share by department", () => {
  it("is rupees for each department that spent something, the biggest first", () => {
    expect(spendShareRows(byDept).map((r) => [r.label, r.value])).toEqual([["RPT: Demo Prototyping", 75500.5], ["PPF: Demo Plastics", 25000], ["LAB: Demo Lab", 10000]]);
  });

  it("gives each department the colour the month chart gives it; one without a colour takes a spare one, never one already used", () => {
    const rows = spendShareRows(byDept);
    expect(rows[0].colour).toBe(SERIES_COLOURS.RPT);
    expect(rows[1].colour).toBe(SERIES_COLOURS.PPF);
    expect([SERIES_COLOURS.RPT, SERIES_COLOURS.PPF]).not.toContain(rows[2].colour);
    expect(new Set(rows.map((r) => r.colour)).size).toBe(3);
    expect(breakdownChart(rows, "donut").rows.map((r) => r.colour)).toEqual(rows.map((r) => r.colour));
  });

  it("adds up to the total, paise and all, and the donut's middle says it", () => {
    const rows = spendShareRows(byDept);
    expect(Math.round(rows.reduce((n, r) => n + r.value, 0) * 100)).toBe(byDept.reduce((n, d) => n + d.paise, 0));
    const out = html(createElement(BreakdownChart, { title: "Material spend, by department", unit: "spent", fmt: "rupees", rows, kind: "donut" }));
    expect(out).toMatch(/tabular-nums[^>]*>₹1,10,500\.50<\/span>/);
    expect(out).toContain("spent in all");
    expect(out).toContain("RPT: Demo Prototyping (68%)");
  });

  it("with many departments the smallest join in one grey slice and the total does not change", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ key: `D${i}`, name: `D${i}: Demo`, paise: (i + 1) * 100_000 }));
    const rows = topWithOther(spendShareRows(many), 7, (n) => `${n} other departments`, "#9aa3b2");
    expect(rows).toHaveLength(8);
    expect(rows.at(-1)).toMatchObject({ label: "3 other departments", colour: "#9aa3b2" });
    expect(Math.round(rows.reduce((n, r) => n + r.value, 0) * 100)).toBe(many.reduce((n, d) => n + d.paise, 0));
  });

  it("no spend, no donut", () => {
    expect(spendShareRows([{ key: "RPT", name: "RPT", paise: 0 }])).toEqual([]);
    expect(html(createElement(BreakdownChart, { title: "x", unit: "spent", fmt: "rupees", rows: [], kind: "donut" }))).toBe("");
  });
});
