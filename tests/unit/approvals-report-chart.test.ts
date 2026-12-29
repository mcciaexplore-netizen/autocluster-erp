/** Approvals > HR Report: the bar of amounts by category is made from the table's own rows, so its figures add up to the amount above the table. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalsChart } from "@/components/approvals/ApprovalsChart";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { amountRows } from "@/lib/approvals/report-charts";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const byCategory = [
  { name: "Advance", amountPaise: 1_250_000 },
  { name: "Reimbursement", amountPaise: 3_000_050 },
  { name: "Leave encashment", amountPaise: 0 },
  { name: "Allowance", amountPaise: 1_250_000 },
];

describe("HR Report: amounts by category", () => {
  it("is rupees for each category that has an amount, the biggest first (ties by name); a category with none is not a bar", () => {
    const rows = amountRows(byCategory);
    expect(rows.map((r) => [r.label, r.value])).toEqual([["Reimbursement", 30000.5], ["Advance", 12500], ["Allowance", 12500]]);
  });

  it("adds up to the amount the page writes above its tables, paise and all", () => {
    const total = byCategory.reduce((n, c) => n + c.amountPaise, 0);
    expect(Math.round(amountRows(byCategory).reduce((n, r) => n + r.value, 0) * 100)).toBe(total);
  });

  it("is drawn as bars with the amounts in rupees, a legend saying what they are, and every category in words for a screen reader", () => {
    const out = html(createElement(ApprovalsChart, null, createElement(BreakdownChart, { title: "Amounts by category", unit: "in amounts", fmt: "rupees", rows: amountRows(byCategory), kind: "bars" })));
    expect(out).toContain("Amounts by category: Reimbursement ₹30,000.50, Advance ₹12,500, Allowance ₹12,500");
    expect(out).toContain('aria-label="Legend"');
    expect(out).toContain(">in amounts<");
    expect(out).toContain("--z-muted");
  });

  it("no category has an amount: nothing to draw", () => {
    expect(amountRows([{ name: "Leave", amountPaise: 0 }])).toEqual([]);
    expect(html(createElement(BreakdownChart, { title: "x", unit: "in amounts", fmt: "rupees", rows: [], kind: "bars" }))).toBe("");
  });
});
