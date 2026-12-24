/** Payment Desk's Executive Dashboard: the charts are drawn from the same numbers as the cards, and an empty desk says so. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExecutiveDashboard } from "@/components/payadv/dashboard/executive-dashboard";
import { monthSeries } from "@/lib/dashboard/chart-data";
import { buildExecutiveSummaryMetrics } from "@/lib/payadv/dashboard/executive";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const metrics = buildExecutiveSummaryMetrics([
  { tab: "waiting_authority", count: 4, sum: 40000 },
  { tab: "awaiting_finance", count: 3, sum: 30000 },
  { tab: "received_in_process", count: 2, sum: 20000 },
  { tab: "sent_back", count: 1, sum: 10000 },
]);
const perMonth = monthSeries(new Map([["2026-11", 5], ["2026-12", 7]]), ["2026-10", "2026-11", "2026-12"]);
const draw = (over: object = {}) => html(createElement(ExecutiveDashboard, { metrics, intervals: [], perMonth, withApprovalLevels: false, ...over }));

describe("Executive Dashboard charts", () => {
  it("the stage bars say each card's number, a screen reader hears all of them, and the legend says what is counted", () => {
    const out = draw();
    expect(out).toContain("Requests by stage: Waiting on Authority 4, Awaiting Finance Review 3, In Finance Processing 2, Sent Back 1");
    expect(out).toContain('data-chart="bars"');
    expect(out).toContain(">requests<");
  });

  it("the month line has the total of its points above it, one point for each month, and a legend", () => {
    const out = draw();
    expect(/data-chart-total[^>]*>([^<]*)</.exec(out)?.[1]).toBe("12");
    expect(out).toContain("Requests per month: Oct 26 0, Nov 26 5, Dec 26 7");
    expect(out).toContain('data-chart="line"');
    expect(out).toContain('aria-label="Legend"');
  });

  it("with nothing in any stage or any month, it says so in words and draws no chart", () => {
    const out = draw({ metrics: buildExecutiveSummaryMetrics([]), perMonth: monthSeries(new Map(), ["2026-12"]) });
    expect(out).toContain("No request is at any stage right now.");
    expect(out).toContain("No requests were submitted in the last 12 months.");
    expect(out).not.toContain("data-chart=");
  });

  it("the cards above the charts are unchanged", () => {
    const out = draw();
    expect(out).toContain("Waiting on Authority");
    expect(out).toContain("Processing Efficiency");
  });
});
