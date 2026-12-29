/** The Management dashboard's charts, drawn on the server: what is around the picture (title, legend, total, words) and how a card carries one. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BreakdownChart, CompareChart } from "@/components/dashboard/card-charts";
import { CardContents } from "@/components/dashboard/card-view";
import type { CardBody, Compare } from "@/lib/dashboard/types";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const rows = [
  { label: "Being written (draft)", value: 6 },
  { label: "Waiting for review", value: 3 },
  { label: "Authorised, not yet sent", value: 0 },
  { label: "Being amended", value: 1 },
];
const breakdown = (over: Partial<NonNullable<CardBody["breakdown"]>> = {}) => ({ title: "Reports not yet issued, by step", unit: "reports", rows, ...over });
const compare: Compare = { title: "Revenue against target", actualLabel: "Revenue", targetLabel: "Target", goodWhen: "over", rows: [{ label: "Lab", actual: 100000, target: 200000 }, { label: "Calibration", actual: 50000, target: null }] };

describe("a donut", () => {
  const out = html(createElement(BreakdownChart, { ...breakdown(), kind: "donut" }));
  it("has the card's own title in words for a screen reader, with every row and its number", () => {
    expect(out).toContain('role="img"');
    expect(out).toContain("Reports not yet issued, by step: Being written (draft) 6, Waiting for review 3, Being amended 1");
  });
  it("writes the total in the middle, and it is the sum of all the rows (zero rows included)", () => {
    expect(out).toMatch(/tabular-nums[^>]*>10<\/span>/);
    expect(out).toContain("reports in all");
  });
  it("has a visible legend naming every slice with its share, and leaves out a slice that is nothing", () => {
    expect(out).toContain('aria-label="Legend"');
    expect(out).toContain("Being written (draft) (60%)");
    expect(out).toContain("Waiting for review (30%)");
    expect(out).toContain("Being amended (10%)");
    expect(out).not.toContain("Authorised, not yet sent (");
  });
  it("draws nothing, and says nothing, when every row is nothing", () => {
    expect(html(createElement(BreakdownChart, { ...breakdown({ rows: [{ label: "A", value: 0 }] }), kind: "donut" }))).toBe("");
  });
});

describe("bars", () => {
  const out = html(createElement(BreakdownChart, { ...breakdown({ unit: "open enquiries", title: "Open enquiries by step" }), kind: "bars" }));
  it("name every step with its number for a screen reader, including a step with nothing", () => {
    expect(out).toContain("Open enquiries by step: Being written (draft) 6, Waiting for review 3, Authorised, not yet sent 0, Being amended 1");
  });
  it("have a visible legend saying what the bars count", () => {
    expect(out).toContain('aria-label="Legend"');
    expect(out).toContain(">open enquiries<");
  });
  it("write money in rupees, the same way as the list beneath", () => {
    const m = html(createElement(BreakdownChart, { title: "Owed now, by how late", unit: "owed", fmt: "rupees", kind: "bars", rows: [{ label: "Over 90 days", value: 125000 }, { label: "Not yet due", value: 75000.5 }] }));
    expect(m).toContain("Over 90 days ₹1,25,000");
    expect(m).toContain("Not yet due ₹75,000.50");
  });
});

describe("actual against target", () => {
  const out = html(createElement(CompareChart, { compare }));
  it("says every row for a screen reader, including a row with no target set", () => {
    expect(out).toContain("Lab, Revenue ₹1,00,000, Target ₹2,00,000");
    expect(out).toContain("Calibration, Revenue ₹50,000, no target set");
  });
  it("has a legend that names both bars", () => {
    expect(out).toContain(">Revenue<");
    expect(out).toContain(">Target<");
  });
  it("with no target anywhere, the legend names only the actual", () => {
    const only = html(createElement(CompareChart, { compare: { ...compare, rows: [{ label: "Lab", actual: 1000, target: null }] } }));
    expect(only).toContain(">Revenue<");
    expect(only).not.toContain(">Target<");
  });
});

describe("a card with a chart", () => {
  it("a breakdown without a chart looks as it did: the list only", () => {
    const out = html(createElement(CardContents, { body: { breakdown: breakdown() } }));
    expect(out).not.toContain("data-chart");
    expect(out).toContain("10 reports in all");
  });

  it("a breakdown with a chart has the chart above the same list, and the list's total is the chart's total", () => {
    const out = html(createElement(CardContents, { body: { breakdown: breakdown({ chart: "donut" }) } }));
    expect(out.indexOf('data-chart="donut"')).toBeGreaterThan(-1);
    expect(out.indexOf('data-chart="donut"')).toBeLessThan(out.indexOf("10 reports in all"));
    expect(out).toContain("Being written (draft)");
    expect(out).toMatch(/tabular-nums[^>]*>10<\/span>/);
  });

  it("every row's link stays on the list beneath the chart", () => {
    const out = html(createElement(CardContents, { body: { breakdown: breakdown({ chart: "bars", rows: [{ label: "Contacted", value: 3, href: "/crm" }] }) } }));
    expect(out).toContain('data-chart="bars"');
    expect(out).toContain('href="/crm"');
  });

  it("a chart is never drawn for nothing: the plain sentence is said instead", () => {
    const out = html(createElement(CardContents, { body: { breakdown: breakdown({ chart: "donut", rows: [{ label: "A", value: 0 }] }), empty: "No lab work yet." } }));
    expect(out).toContain("No lab work yet.");
    expect(out).not.toContain("data-chart");
  });

  it("every comparison has its chart above its list, with the list's words unchanged", () => {
    const out = html(createElement(CardContents, { body: { compares: [compare] } }));
    expect(out).toContain('data-chart="compare"');
    expect(out).toContain("Target not set");
    expect(out.indexOf('data-chart="compare"')).toBeLessThan(out.indexOf("Target not set"));
  });
});
