/**
 * Every year total and year filter in Admin is the FINANCIAL year (Pratik's decision of 2 Jan 2027), against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminfy npx vitest run --project db tests/admin-financial-year.db.test.ts
 *
 * - the month the year starts in is Invoicing's own setting (default April); Admin and Accounts may both save it, everyone else is refused, nothing works while
 *   Admin is switched off; only a whole month from 1 to 12 is taken; it changes only what is shown, never what is stored;
 * - 31 March is in the year that began the April before, 1 April starts the new one, a year that crosses the new year lists its twelve months in order, and
 *   with the month set to January it is the calendar year;
 * - the two screens that show a year (the expenses and the housekeeping and security bills) name it "Financial year 2026-27" style and list its months.
 * Every name is a made-up "Demo ..."; the amounts are invented.
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { getFyStartMonth, saveFyStartMonth } from "@/db/admin-common";
import { addExpense, expenseLinesIn, expenseTotals, monthTotalsOfYear, saveExpenseHead } from "@/db/admin-expense-writer";
import { addVendorBill, billMonthTotalsOfYear, saveBillService, vendorBillLinesIn } from "@/db/admin-vendor-bill-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admExpenses, admVendorBills } from "@/db/schema-admin";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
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

const NO_RIGHT = /^(You don't have permission|Only the Admin department)/;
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
const sentence = (r: { ok: boolean; message?: string }) => (r.ok ? "" : (r.message ?? ""));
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

  describe("the setting", () => {
    it("is April when nothing has been saved, and is Invoicing's own month, not a second copy", async () => {
      expect(await getFyStartMonth(db)).toBe(4);
      expect(await saveFyStartMonth(db, 6)).toEqual({ changed: true });
      expect((await db.select().from(s.invoiceSettings).where(eq(s.invoiceSettings.id, 1)))[0].fyStartMonth).toBe(6);
      expect(await getFyStartMonth(db)).toBe(6);
      expect(await saveFyStartMonth(db, 6)).toEqual({ changed: false });
      expect(await saveFyStartMonth(db, 4)).toEqual({ changed: true });
    });

    it("takes only a whole month from 1 to 12", async () => {
      for (const bad of [0, 13, -1, 4.5, "4", null, undefined, Number.NaN]) {
        await expect(saveFyStartMonth(db, bad), String(bad)).rejects.toThrow(/choose the month the financial year starts in/);
      }
      expect(await getFyStartMonth(db)).toBe(4);
    });

    it("Admin and Accounts may save it; another department's head is refused; nothing works while Admin is switched off", async () => {
      const { saveFinancialYearStartAction } = await import("@/lib/actions/admin-settings");
      const { getFinancialYearView } = await import("@/lib/admin-bill-data");
      await as(adminRole);
      expect((await saveFinancialYearStartAction({ month: 1 })).ok).toBe(true);
      expect(await getFyStartMonth(db)).toBe(1);
      expect(await getFinancialYearView()).toEqual({ month: 1 });
      await as(finance);
      expect((await saveFinancialYearStartAction({ month: 4 })).ok).toBe(true);
      expect(await getFinancialYearView()).toEqual({ month: 4 });
      await as(otherHod);
      expect(sentence(await saveFinancialYearStartAction({ month: 1 }))).toMatch(NO_RIGHT);
      await expect(getFinancialYearView()).rejects.toMatchObject(FORBIDDEN);
      await as(null);
      expect((await saveFinancialYearStartAction({ month: 1 })).ok).toBe(false);
      expect(await getFyStartMonth(db)).toBe(4);
      await as(adminRole);
      for (const bad of [0, 13, 4.5]) expect(sentence(await saveFinancialYearStartAction({ month: bad })), String(bad)).toMatch(/choose the month the financial year starts in/);
      expect((await saveFinancialYearStartAction({ month: "4" })).ok).toBe(false);
      await setAdmin(false);
      try {
        expect(sentence(await saveFinancialYearStartAction({ month: 1 }))).toMatch(/switched off/i);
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
      await saveFyStartMonth(db, 10);
      await saveFyStartMonth(db, 1);
      await saveFyStartMonth(db, 4);
      expect({ e: await db.select().from(admExpenses).orderBy(admExpenses.id), b: await db.select().from(admVendorBills).orderBy(admVendorBills.id) }).toEqual(before);
      expect(before.e.length).toBeGreaterThan(0);
    });
  });

  describe("the two screens that show a year", () => {
    it("the expenses page names the financial year, offers it, and lists its twelve months from the first month", async () => {
      const { getExpensesPage } = await import("@/lib/admin-expense-data");
      await as(adminRole);
      const today = todayInIndia();
      await saveFyStartMonth(db, 4);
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
      await saveFyStartMonth(db, 1);
      const cy = Number(today.slice(0, 4));
      const jan = await getExpensesPage({ year: String(cy) });
      expect(jan.period).toMatchObject({ kind: "year", label: `Financial year ${cy}`, start: `${cy}-01-01`, end: `${cy + 1}-01-01` });
      expect(jan.monthTotals[0].month).toBe(`${cy}-01-01`);
      expect(jan.monthTotals[11].month).toBe(`${cy}-12-01`);
      expect(jan.years[0].label).toBe(`Financial year ${cy}`);
      await saveFyStartMonth(db, 4);
    });

    it("the housekeeping and security bills page does the same", async () => {
      const { getVendorBillsPage } = await import("@/lib/admin-vendor-bill-data");
      await as(adminRole);
      const today = todayInIndia();
      await saveFyStartMonth(db, 4);
      const sy = fyStartYearOf(today, 4);
      const page = await getVendorBillsPage({ year: String(sy) });
      expect(page.period).toMatchObject({ kind: "year", value: String(sy), label: fyLabel(sy, 4), start: `${sy}-04-01`, end: `${sy + 1}-04-01` });
      expect(page.years[0]).toEqual({ value: String(sy), label: fyLabel(sy, 4) });
      expect(page.monthTotals.map((m) => m.month)[0]).toBe(`${sy}-04-01`);
      expect(page.monthTotals.map((m) => m.month)[11]).toBe(`${sy + 1}-03-01`);
      await saveFyStartMonth(db, 1);
      const cy = Number(today.slice(0, 4));
      const jan = await getVendorBillsPage({ year: String(cy) });
      expect(jan.period).toMatchObject({ kind: "year", label: `Financial year ${cy}`, start: `${cy}-01-01` });
      expect(jan.monthTotals.map((m) => m.month)[11]).toBe(`${cy}-12-01`);
      await saveFyStartMonth(db, 4);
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
