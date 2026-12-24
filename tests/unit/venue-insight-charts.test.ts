/** Venue insights charts: what they draw is made from the same figures as the table and cards beside them, so the totals agree. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { outcomeRows, receivedLine, rupees } from "@/lib/venues/insight-charts";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const sources = [
  { made: 9, booked: 5, open: 1, declined: 1, cancelled: 1, lapsed: 1 },
  { made: 4, booked: 2, open: 0, declined: 0, cancelled: 1, lapsed: 1 },
];
const totalOf = (out: string) => /data-chart-total[^>]*>([^<]*)</.exec(out)?.[1];

describe("Venue insights: how bookings ended", () => {
  it("is the table's Made column split into its five ends, website and staff together", () => {
    const rows = outcomeRows(sources);
    expect(rows.map((r) => [r.label, r.value])).toEqual([["Booked", 7], ["Still open", 1], ["Declined", 1], ["Cancelled", 2], ["Lapsed", 2]]);
    expect(rows.reduce((n, r) => n + r.value, 0)).toBe(sources.reduce((n, s) => n + s.made, 0));
  });

  it("is drawn as a donut whose middle says how many bookings were made, with a legend naming every end", () => {
    const out = html(createElement(BreakdownChart, { title: "How bookings ended", unit: "bookings", rows: outcomeRows(sources), kind: "donut" }));
    expect(out).toMatch(/tabular-nums[^>]*>13<\/span>/);
    expect(out).toContain("bookings in all");
    for (const w of ["Booked (54%)", "Still open (8%)", "Declined (8%)", "Cancelled (15%)", "Lapsed (15%)"]) expect(out).toContain(w);
    expect(out).toContain('aria-label="Legend"');
  });

  it("no bookings, no chart", () => {
    expect(html(createElement(BreakdownChart, { title: "How bookings ended", unit: "bookings", rows: outcomeRows([]), kind: "donut" }))).toBe("");
  });
});

describe("Venue insights: money received per month", () => {
  const months = [{ month: "2026-10", receivedPaise: 12_500_000 }, { month: "2026-12", receivedPaise: 7_550_050 }];

  it("has a point for every month of the period, a month with nothing is 0", () => {
    const pts = receivedLine(months, "2026-10-05", "2026-12-20");
    expect(pts).toEqual([{ label: "Oct 26", value: 125000 }, { label: "Nov 26", value: 0 }, { label: "Dec 26", value: 75500.5 }]);
  });

  it("writes above the line the very figure the Received card shows, paise and all", () => {
    const pts = receivedLine(months, "2026-10-05", "2026-12-20");
    const card = rupees(months.reduce((n, m) => n + m.receivedPaise, 0));
    expect(card).toBe("₹2,00,500.50");
    const out = html(createElement(TrendChart, { title: "Money received, per month", unit: "received", fmt: "rupees", points: pts }));
    expect(totalOf(out)).toBe(card);
    expect(out).toContain("received in all");
    expect(out).toContain("Oct 26 ₹1,25,000, Nov 26 ₹0, Dec 26 ₹75,500.50");
    expect(out).toContain('aria-label="Legend"');
  });

  it("is written in rupees, not a hundredth of them (₹1,000 is 100000 paise)", () => {
    expect(rupees(100_000)).toBe("₹1,000");
    expect(rupees(0)).toBe("₹0");
  });

  it("no months, no chart", () => {
    expect(html(createElement(TrendChart, { title: "x", unit: "received", fmt: "rupees", points: [] }))).toBe("");
  });
});
