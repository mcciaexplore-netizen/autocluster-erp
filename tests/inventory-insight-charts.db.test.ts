/**
 * Inventory insights: the donut of material spend by department is made from the same rows as the month chart and the total above it, so its
 * slices add up to that total; the demo data gives it something to draw; money stays behind the existing stock-cost right.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BreakdownChart, showValue } from "@/components/dashboard/card-charts";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { topWithOther } from "@/lib/dashboard/chart-data";
import { spendShareRows } from "@/lib/inventory/insight-charts";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const person = (permissions: string[]): CurrentUser => {
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] });
  return { id: "00000000-0000-4000-8000-0000000000c1", authUserId: "t", sessionId: "t", name: "Test Stores", email: "s@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000c2", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: "Test" }], grants };
};
const isForbidden = (e: unknown) => (e as { digest?: string })?.digest === "NEXT_HTTP_ERROR_FALLBACK;403";

describe.skipIf(skip)("Inventory insights: spend by department (database)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true, inventory: true, planning: true });
    });
  }, 240_000);
  afterAll(() => pool.end());

  it("the donut's slices add up to the total written above the month chart, and the demo data gives it something to draw", async () => {
    current = person(["insights.inventory", "money.stock_costs"]);
    const ins = await import("@/lib/inventory-insights");
    const f = await ins.insightFiltersFromParams({ from: "2020-01-01", to: "2030-12-31" });
    const d = await ins.getInsights(f);
    expect(d.spend.totalPaise).toBeGreaterThan(0);
    expect(d.spend.byDept.length).toBeGreaterThan(0);
    // Every spend row is in exactly one slice: nothing is lost, nothing counted twice.
    expect(d.spend.byDept.reduce((n, x) => n + x.paise, 0)).toBeCloseTo(d.spend.totalPaise, 4);
    const monthsTotal = d.spend.rows.reduce((n, r) => n + d.spend.series.reduce((m, s) => m + Number(r[s.key] ?? 0), 0), 0);
    expect(d.spend.byDept.reduce((n, x) => n + x.paise, 0)).toBeCloseTo(monthsTotal, 4);

    const rows = topWithOther(spendShareRows(d.spend.byDept), 7, (n) => `${n} other departments`, "#9aa3b2");
    expect(Math.round(rows.reduce((n, r) => n + r.value, 0) * 100)).toBe(Math.round(d.spend.totalPaise));
    const out = renderToStaticMarkup(createElement(BreakdownChart, { title: "Material spend, by department", unit: "spent", fmt: "rupees", rows, kind: "donut" }));
    expect(out).toContain(`>${showValue("rupees", d.spend.totalPaise / 100)}</span>`);
    expect(out).toContain('aria-label="Legend"');
    current = null;
  });

  it("stock costs are money: without the right, the insights (and so the donut) are not given", async () => {
    current = person(["insights.inventory"]);
    const ins = await import("@/lib/inventory-insights");
    await expect(ins.getInsights(await ins.insightFiltersFromParams({}))).rejects.toSatisfy(isForbidden);
    current = null;
  });
});
