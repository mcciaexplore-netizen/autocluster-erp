/**
 * Every year total and year filter in Admin is the FINANCIAL year (Pratik's decision of 2 Jan 2027), against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminfy npx vitest run --project db tests/admin-financial-year.db.test.ts
 *
 * - the month the year starts in is Invoicing's own setting (default April) and is READ-ONLY in Admin: Settings > Admin only shows it (no form, no button, no
 *   action, no writer), Admin and Accounts can read it, another department's head is refused, nothing works while Admin is switched off; it changes only what is
 *   shown, never what is stored;
 * - 31 March is in the year that began the April before, 1 April starts the new one, a year that crosses the new year lists its twelve months in order, and
 *   with the month set to January it is the calendar year;
 * - the two screens that show a year (the expenses and the housekeeping and security bills) name it "Financial year 2026-27" style and list its months.
 * Every name is a made-up "Demo ..."; the amounts are invented.
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as adminCommon from "@/db/admin-common";
import { getFyStartMonth } from "@/db/admin-common";
import { addExpense, expenseLinesIn, expenseTotals, monthTotalsOfYear, saveExpenseHead } from "@/db/admin-expense-writer";
import { addVendorBill, billMonthTotalsOfYear, saveBillService, vendorBillLinesIn } from "@/db/admin-vendor-bill-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admExpenses, admVendorBills } from "@/db/schema-admin";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { FinancialYearSetting } from "@/components/admin/financial-year-setting";
import { expensePeriod } from "@/lib/admin/expenses";
import { fyLabel, fyStartYearOf } from "@/lib/admin/financial-year";
import { billTotals } from "@/lib/admin/vendor-bills";
import type { CurrentUser } from "@/lib/auth/current-user";
import { todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const LATE = "2027-04-15";
const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };

let adminRole = "";
let finance = "";
let otherHod = "";
let repairs = "";
let housekeeping = "";
let cleaners = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));
/** What Settings > Invoicing saves: the one column both Invoicing and Admin read. Admin has no way to write it, so the tests set it the way Invoicing does. */
const invoicingSetsMonth = async (m: number) => {
  await db.insert(s.invoiceSettings).values({ id: 1 }).onConflictDoNothing();
  await db.update(s.invoiceSettings).set({ fyStartMonth: m }).where(eq(s.invoiceSettings.id, 1));
};
const addOn = (day: string, amount: string) => addExpense(db, adminRole, { spaceId: null, headId: repairs, spentOn: day, amount, narration: "", fileId: null }, LATE);
let n = 0;
const billFor = (month: string, amount: string) =>
  addVendorBill(db, adminRole, { vendorId: cleaners, serviceId: housekeeping, month, billNo: `FY-${++n}`, billDate: "2027-04-10", amount, narration: "", fileId: null, adviceNo: "" }, LATE);
const nonZero = (rows: { month: string; totalPaise: number }[]) => rows.filter((r) => r.totalPaise).map((r) => [r.month, r.totalPaise]);

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin: the financial year (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminRole = await person(db, "FY Admin Tester");
    finance = await person(db, "FY Finance Tester");
    otherHod = await person(db, "FY Other Head Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, finance, 11);
    await giveLevel(db, otherHod, 4);
    await inDepartment(db, adminRole, d.code);
    await inDepartment(db, otherHod, "ENV");
    await setAdmin(true);
    repairs = (await saveExpenseHead(db, adminRole, { name: "Repairs", isActive: true })).id;
    housekeeping = (await saveBillService(db, adminRole, { name: "Housekeeping", isActive: true })).id;
    cleaners = (await db.insert(s.vendors).values({ name: "Demo FY Cleaners" }).returning())[0].id;
    await db.delete(s.invoiceSettings);
  }, 240_000);

  describe("the setting (read-only in Admin)", () => {
    it("is April when Invoicing has saved none, and is Invoicing's own month, not a second copy: Admin follows a change made there", async () => {
      const { getFinancialYearView } = await import("@/lib/admin-bill-data");
      await as(adminRole);
      expect(await getFyStartMonth(db)).toBe(4);
      expect(await getFinancialYearView()).toEqual({ month: 4 });
      await invoicingSetsMonth(6);
      expect((await db.select().from(s.invoiceSettings).where(eq(s.invoiceSettings.id, 1)))[0].fyStartMonth).toBe(6);
      expect(await getFyStartMonth(db)).toBe(6);
      expect(await getFinancialYearView()).toEqual({ month: 6 });
      await invoicingSetsMonth(4);
      expect(await getFinancialYearView()).toEqual({ month: 4 });
    });

    it("Admin cannot change it: no action, no writer, and the Settings > Admin block has no form, no field and no button", async () => {
      // No server action of the Admin settings changes the financial year, and Admin's common writer only READS it.
      const actions = await import("@/lib/actions/admin-settings");
      expect(Object.keys(actions).filter((k) => /financial|fy/i.test(k))).toEqual([]);
      expect(Object.keys(adminCommon).filter((k) => /fy|financial/i.test(k))).toEqual(["getFyStartMonth"]);
      // The block names the month and says where it is changed.
      const html = renderToStaticMarkup(createElement(FinancialYearSetting, { v: { month: 1 } }));
      expect(html).toContain("Financial year");
      expect(html).toContain("January");
      expect(html).toContain("Settings &gt; Invoicing");
      expect(html).toContain('href="/settings/invoicing"');
      expect(html).toMatch(/cannot be changed from the Admin settings/);
      expect(html).not.toMatch(/<(form|select|input|button|textarea)\b/i);
      // The page saves nothing: showing it (as Admin and as Accounts) leaves the setting exactly as it was.
      const { getFinancialYearView } = await import("@/lib/admin-bill-data");
      await invoicingSetsMonth(10);
      await as(adminRole);
      await getFinancialYearView();
      await as(finance);
      await getFinancialYearView();
      expect(await getFyStartMonth(db)).toBe(10);
      await invoicingSetsMonth(4);
    });

    it("Admin and Accounts can read it; another department's head is refused; nothing is shown while Admin is switched off", async () => {
      const { getFinancialYearView } = await import("@/lib/admin-bill-data");
      await as(adminRole);
      expect(await getFinancialYearView()).toEqual({ month: 4 });
      await as(finance);
      expect(await getFinancialYearView()).toEqual({ month: 4 });
      await as(otherHod);
      await expect(getFinancialYearView()).rejects.toMatchObject(FORBIDDEN);
      await as(adminRole);
      await setAdmin(false);
      try {
        await expect(getFinancialYearView()).rejects.toMatchObject(FORBIDDEN);
      } finally {
        await setAdmin(true);
      }
      expect(await getFyStartMonth(db)).toBe(4);
    });
  });

  describe("the boundary days, a year that crosses, and January", () => {
    it("an expense of 31 March 2027 is in Financial year 2026-27, one of 1 April 2027 starts 2027-28", async () => {
      await db.delete(admExpenses);
      await addOn("2027-03-31", "100");
      await addOn("2027-04-01", "200");
      expect(nonZero(await monthTotalsOfYear(db, 2026))).toEqual([["2027-03-01", 10_000]]);
      expect(nonZero(await monthTotalsOfYear(db, 2027))).toEqual([["2027-04-01", 20_000]]);
      expect(expenseTotals(await expenseLinesIn(db, expensePeriod({ year: "2026" }, LATE))).grandPaise).toBe(10_000);
      expect(expenseTotals(await expenseLinesIn(db, expensePeriod({ year: "2027" }, LATE))).grandPaise).toBe(20_000);
      expect(expensePeriod({ year: "2026" }, LATE)).toMatchObject({ label: "Financial year 2026-27", start: "2026-04-01", end: "2027-04-01" });
    });

    it("a bill covering March 2027 is in Financial year 2026-27, one covering April 2027 in 2027-28", async () => {
      await db.delete(admVendorBills);
      await billFor("2027-03-01", "300");
      await billFor("2027-04-01", "400");
      expect(nonZero(await billMonthTotalsOfYear(db, 2026))).toEqual([["2027-03-01", 30_000]]);
      expect(nonZero(await billMonthTotalsOfYear(db, 2027))).toEqual([["2027-04-01", 40_000]]);
      expect(billTotals(await vendorBillLinesIn(db, expensePeriod({ year: "2026" }, LATE))).grandPaise).toBe(30_000);
      expect(billTotals(await vendorBillLinesIn(db, expensePeriod({ year: "2027" }, LATE))).grandPaise).toBe(40_000);
    });

    it("a year that crosses the new year lists April to March in order, with December 2026 before January 2027", async () => {
      await db.delete(admExpenses);
      await addOn("2026-12-31", "50");
      await addOn("2027-01-01", "70");
      const months = await monthTotalsOfYear(db, 2026);
      expect(months.map((m) => m.month)).toEqual(["2026-04-01", "2026-05-01", "2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01"]);
      expect(nonZero(months)).toEqual([["2026-12-01", 5_000], ["2027-01-01", 7_000]]);
    });

    it("with the setting at January it is the calendar year: 31 March and 1 April are in the same year, 31 December and 1 January are not", async () => {
      await db.delete(admExpenses);
      await addOn("2026-12-31", "10");
      await addOn("2027-01-01", "20");
      await addOn("2027-03-31", "30");
      await addOn("2027-04-01", "40");
      const y2027 = await monthTotalsOfYear(db, 2027, 1);
      expect(y2027.map((m) => m.month)[0]).toBe("2027-01-01");
      expect(y2027.map((m) => m.month)[11]).toBe("2027-12-01");
      expect(nonZero(y2027)).toEqual([["2027-01-01", 2_000], ["2027-03-01", 3_000], ["2027-04-01", 4_000]]);
      expect(nonZero(await monthTotalsOfYear(db, 2026, 1))).toEqual([["2026-12-01", 1_000]]);
      expect(expensePeriod({ year: "2027" }, LATE, 1)).toMatchObject({ label: "Financial year 2027", start: "2027-01-01", end: "2028-01-01" });
    });

    it("changing the month changes only what is shown: every stored expense and bill is the same afterwards", async () => {
      const before = { e: await db.select().from(admExpenses).orderBy(admExpenses.id), b: await db.select().from(admVendorBills).orderBy(admVendorBills.id) };
      await invoicingSetsMonth(10);
      await invoicingSetsMonth(1);
      await invoicingSetsMonth(4);
      expect({ e: await db.select().from(admExpenses).orderBy(admExpenses.id), b: await db.select().from(admVendorBills).orderBy(admVendorBills.id) }).toEqual(before);
      expect(before.e.length).toBeGreaterThan(0);
    });
  });

  describe("the two screens that show a year", () => {
    it("the expenses page names the financial year, offers it, and lists its twelve months from the first month", async () => {
      const { getExpensesPage } = await import("@/lib/admin-expense-data");
      await as(adminRole);
      const today = todayInIndia();
      await invoicingSetsMonth(4);
      const sy = fyStartYearOf(today, 4);
      const page = await getExpensesPage({ year: String(sy) });
      expect(page.period).toMatchObject({ kind: "year", value: String(sy), label: fyLabel(sy, 4), start: `${sy}-04-01`, end: `${sy + 1}-04-01` });
      expect(page.years[0]).toEqual({ value: String(sy), label: fyLabel(sy, 4) });
      expect(page.monthTotals).toHaveLength(12);
      expect(page.monthTotals[0]).toMatchObject({ month: `${sy}-04-01`, label: `April ${sy}` });
      expect(page.monthTotals[11]).toMatchObject({ month: `${sy + 1}-03-01`, label: `March ${sy + 1}` });
      // a year that has not started is not shown: it falls back to the month
      expect((await getExpensesPage({ year: String(sy + 1) })).period.kind).toBe("month");
      // with January the same page is the calendar year
      await invoicingSetsMonth(1);
      const cy = Number(today.slice(0, 4));
      const jan = await getExpensesPage({ year: String(cy) });
      expect(jan.period).toMatchObject({ kind: "year", label: `Financial year ${cy}`, start: `${cy}-01-01`, end: `${cy + 1}-01-01` });
      expect(jan.monthTotals[0].month).toBe(`${cy}-01-01`);
      expect(jan.monthTotals[11].month).toBe(`${cy}-12-01`);
      expect(jan.years[0].label).toBe(`Financial year ${cy}`);
      await invoicingSetsMonth(4);
    });

    it("the housekeeping and security bills page does the same", async () => {
      const { getVendorBillsPage } = await import("@/lib/admin-vendor-bill-data");
      await as(adminRole);
      const today = todayInIndia();
      await invoicingSetsMonth(4);
      const sy = fyStartYearOf(today, 4);
      const page = await getVendorBillsPage({ year: String(sy) });
      expect(page.period).toMatchObject({ kind: "year", value: String(sy), label: fyLabel(sy, 4), start: `${sy}-04-01`, end: `${sy + 1}-04-01` });
      expect(page.years[0]).toEqual({ value: String(sy), label: fyLabel(sy, 4) });
      expect(page.monthTotals.map((m) => m.month)[0]).toBe(`${sy}-04-01`);
      expect(page.monthTotals.map((m) => m.month)[11]).toBe(`${sy + 1}-03-01`);
      await invoicingSetsMonth(1);
      const cy = Number(today.slice(0, 4));
      const jan = await getVendorBillsPage({ year: String(cy) });
      expect(jan.period).toMatchObject({ kind: "year", label: `Financial year ${cy}`, start: `${cy}-01-01` });
      expect(jan.monthTotals.map((m) => m.month)[11]).toBe(`${cy}-12-01`);
      await invoicingSetsMonth(4);
    });

    it("who may see the year pages is unchanged: Accounts reads, another department's head is refused", async () => {
      const { getExpensesPage } = await import("@/lib/admin-expense-data");
      await as(finance);
      expect((await getExpensesPage({ year: String(fyStartYearOf(todayInIndia(), 4)) })).can.manage).toBe(false);
      await as(otherHod);
      await expect(getExpensesPage({})).rejects.toMatchObject(FORBIDDEN);
    });
  });
});
