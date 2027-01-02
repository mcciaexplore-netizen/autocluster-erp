/**
 * Admin's space-wise expenses (Module 10, part 1, stage A4) against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminexp npx vitest run --project db tests/admin-expenses.db.test.ts
 *
 * - the heads: new names only (capitals ignored), never deleted, a head in use can be switched off and the old expenses keep it;
 * - an expense: for a space or the whole building, not dated in the future, an amount above zero, an optional bill that must be a file uploaded with the
 *   drag-and-drop box; changing one needs a reason, nothing changed saves nothing, and what was changed stays in History;
 * - the totals of a month and of a year, per space and per head, where the edge days belong to the right month;
 * - who may see (Admin, Accounts, the AGM) and who may enter (Admin only), and nothing at all while Admin is switched off.
 * Every name is a made-up "Demo ..."; the amounts are invented.
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { addExpense, changeExpense, expenseLinesIn, expenseRowsIn, expenseTotals, monthTotalsOfYear, saveExpenseHead } from "@/db/admin-expense-writer";
import { expensePeriod } from "@/lib/admin/expenses";
import { saveSpace } from "@/db/admin-tenant-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admExpenseHeads, admExpenses, admHistory } from "@/db/schema-admin";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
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

const TODAY = "2026-12-20";
const NOT_ADMIN = /^(You don't have permission|Only the Admin department)/;

let adminRole = "";
let finance = "";
let agm = "";
let otherHod = "";
let shop = "";
let hall = "";
let repairs = "";
let cleaning = "";
let lift = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));
const sentence = (r: { ok: boolean; message?: string }) => (r.ok ? "" : (r.message ?? ""));
const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};
const input = (over: Partial<Parameters<typeof addExpense>[2]> = {}) => ({ spaceId: shop as string | null, headId: repairs, spentOn: "2026-12-10", amount: "1,000", narration: "", fileId: null as string | null, ...over });
const historyOf = (id: string) => db.select().from(admHistory).where(eq(admHistory.entityId, id)).orderBy(admHistory.id);

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin: space-wise expenses (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminRole = await person(db, "Expenses Admin Tester");
    finance = await person(db, "Expenses Finance Tester");
    agm = await person(db, "Expenses AGM Tester");
    otherHod = await person(db, "Expenses Other Head Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, finance, 11);
    await giveLevel(db, agm, 12);
    await giveLevel(db, otherHod, 4);
    await inDepartment(db, adminRole, d.code);
    await inDepartment(db, otherHod, "ENV");
    await setAdmin(true);
    shop = (await saveSpace(db, adminRole, { name: "Demo Expense Shop 1", areaSqFt: "", location: "", notes: "", isActive: true })).id;
    hall = (await saveSpace(db, adminRole, { name: "Demo Expense Hall A", areaSqFt: "", location: "", notes: "", isActive: true })).id;
    repairs = (await saveExpenseHead(db, adminRole, { name: "Repairs", isActive: true })).id;
    cleaning = (await saveExpenseHead(db, adminRole, { name: "Cleaning material", isActive: true })).id;
    lift = (await saveExpenseHead(db, adminRole, { name: "Lift", isActive: true })).id;
  }, 240_000);

  describe("the heads", () => {
    it("a new name only, capitals ignored; blank refused; renamed and switched off, never deleted", async () => {
      expect(await reasonOf(saveExpenseHead(db, adminRole, { name: "  repairs ", isActive: true }))).toMatch(/already a head with this name/);
      expect(await reasonOf(saveExpenseHead(db, adminRole, { name: "   ", isActive: true }))).toMatch(/give the head a name/);
      expect(await reasonOf(saveExpenseHead(db, adminRole, { name: "x".repeat(61), isActive: true }))).toMatch(/under 60/);
      const extra = await saveExpenseHead(db, adminRole, { name: "Demo Garden", isActive: true });
      await saveExpenseHead(db, adminRole, { id: extra.id, name: "Demo Garden care", isActive: true });
      expect(await reasonOf(saveExpenseHead(db, adminRole, { id: extra.id, name: "LIFT", isActive: true }))).toMatch(/already a head/);
      await saveExpenseHead(db, adminRole, { id: extra.id, name: "Demo Garden care", isActive: false });
      expect((await db.select().from(admExpenseHeads).where(eq(admExpenseHeads.id, extra.id)))[0]).toMatchObject({ name: "Demo Garden care", isActive: false });
      expect((await historyOf(extra.id)).map((h) => h.action)).toEqual(["added", "changed", "changed"]);
      // saving it the same again does nothing
      const n = (await historyOf(extra.id)).length;
      await saveExpenseHead(db, adminRole, { id: extra.id, name: "Demo Garden care", isActive: false });
      expect(await historyOf(extra.id)).toHaveLength(n);
    });

    it("a head that was switched off takes no new expense; the old ones keep it", async () => {
      const old = await saveExpenseHead(db, adminRole, { name: "Demo Old head", isActive: true });
      const e = await addExpense(db, adminRole, input({ headId: old.id }), TODAY);
      await saveExpenseHead(db, adminRole, { id: old.id, name: "Demo Old head", isActive: false });
      expect(await reasonOf(addExpense(db, adminRole, input({ headId: old.id }), TODAY))).toMatch(/no longer in use/);
      expect((await db.select().from(admExpenses).where(eq(admExpenses.id, e.id)))[0].headId).toBe(old.id);
      // the row itself can still be changed while it keeps its own head
      expect((await changeExpense(db, adminRole, e.id, input({ headId: old.id, amount: "1,100" }), "Corrected the amount", TODAY)).changed).toBe(true);
      expect(await reasonOf(changeExpense(db, adminRole, e.id, input({ headId: repairs }), "Moved to a head in use", TODAY))).toBe("");
      // it now has the head in use, so going back to the switched-off head is refused
      expect(await reasonOf(changeExpense(db, adminRole, e.id, input({ headId: old.id }), "Back to the old head", TODAY))).toMatch(/no longer in use/);
    });
  });

  describe("adding an expense", () => {
    it("for a space and for the whole building, with the date, the amount and the narration kept", async () => {
      const a = await addExpense(db, adminRole, input({ amount: "1,250.50", narration: "Demo tap washer" }), TODAY);
      const b = await addExpense(db, adminRole, input({ spaceId: null, headId: lift, amount: "9000", spentOn: "2026-12-20" }), TODAY);
      const [ra] = await db.select().from(admExpenses).where(eq(admExpenses.id, a.id));
      expect(ra).toMatchObject({ spaceId: shop, headId: repairs, spentOn: "2026-12-10", amountPaise: 125_050, narration: "Demo tap washer", fileId: null, createdBy: adminRole });
      const [rb] = await db.select().from(admExpenses).where(eq(admExpenses.id, b.id));
      expect(rb).toMatchObject({ spaceId: null, amountPaise: 900_000, spentOn: "2026-12-20" });
      const h = await historyOf(a.id);
      expect(h).toHaveLength(1);
      expect(h[0]).toMatchObject({ entityKind: "expense", action: "added", byUserId: adminRole });
      expect(h[0].detail).toMatch(/1,250\.50 for Demo Expense Shop 1 under Repairs, dated 2026-12-10/);
      expect((await historyOf(b.id))[0].detail).toMatch(/for Whole building under Lift/);
    });

    it("refuses a day in the future, a bad date, a bad or large amount, a missing head, an unknown space or head", async () => {
      expect(await reasonOf(addExpense(db, adminRole, input({ spentOn: "2026-12-21" }), TODAY))).toMatch(/cannot be in the future/);
      expect(await reasonOf(addExpense(db, adminRole, input({ spentOn: "2026-02-31" }), TODAY))).toMatch(/choose the date/);
      expect(await reasonOf(addExpense(db, adminRole, input({ spentOn: "" }), TODAY))).toMatch(/choose the date/);
      for (const amount of ["", "0", "-5", "abc", "12.345", "1e3"]) expect(await reasonOf(addExpense(db, adminRole, input({ amount }), TODAY)), amount).toMatch(/amount as a number above zero/);
      expect(await reasonOf(addExpense(db, adminRole, input({ amount: "10,00,00,001" }), TODAY))).toMatch(/too large/);
      expect(await reasonOf(addExpense(db, adminRole, input({ headId: "" }), TODAY))).toMatch(/choose the head/);
      expect(await reasonOf(addExpense(db, adminRole, input({ headId: "00000000-0000-4000-8000-000000000000" }), TODAY))).toMatch(/head could not be found/);
      expect(await reasonOf(addExpense(db, adminRole, input({ spaceId: "00000000-0000-4000-8000-000000000000" }), TODAY))).toMatch(/space could not be found/);
      expect(await reasonOf(addExpense(db, adminRole, input({ narration: "x".repeat(2001) }), TODAY))).toMatch(/narration/);
      expect(await reasonOf(addExpense(db, adminRole, input({ amount: "10,00,00,000" }), TODAY))).toBe("");
    });

    it("the bill must be a file uploaded with the drag-and-drop box, never another kind of file or a company's NDA or certificate", async () => {
      const [other] = await db.insert(s.files).values({ kind: "BILL", blobPath: "local/exp-bill", fileName: "bill.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      const [crm] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/exp-voucher", fileName: "voucher.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      expect(await reasonOf(addExpense(db, adminRole, input({ fileId: other.id }), TODAY))).toMatch(/bill could not be found/);
      expect(await reasonOf(addExpense(db, adminRole, input({ fileId: "00000000-0000-4000-8000-000000000000" }), TODAY))).toMatch(/bill could not be found/);
      const ok = await addExpense(db, adminRole, input({ fileId: crm.id }), TODAY);
      expect((await db.select().from(admExpenses).where(eq(admExpenses.id, ok.id)))[0].fileId).toBe(crm.id);
    });
  });

  describe("changing an expense", () => {
    it("needs a reason; nothing changed saves nothing; what changed, the old values and the reason stay in History", async () => {
      const e = await addExpense(db, adminRole, input({ amount: "500", narration: "Demo paint" }), TODAY);
      expect(await reasonOf(changeExpense(db, adminRole, e.id, input({ amount: "600" }), "", TODAY))).toMatch(/why|letters/i);
      expect(await reasonOf(changeExpense(db, adminRole, e.id, input({ amount: "600" }), "no", TODAY))).toMatch(/why|letters/i);
      expect((await changeExpense(db, adminRole, e.id, input({ amount: "500", narration: "Demo paint" }), "Looked again, same", TODAY)).changed).toBe(false);
      expect(await historyOf(e.id)).toHaveLength(1);
      expect((await changeExpense(db, adminRole, e.id, input({ amount: "600", spaceId: hall, spentOn: "2026-12-11", narration: "" }), "The invoice shows the hall and a higher amount", TODAY)).changed).toBe(true);
      const [row] = await db.select().from(admExpenses).where(eq(admExpenses.id, e.id));
      expect(row).toMatchObject({ spaceId: hall, amountPaise: 60_000, spentOn: "2026-12-11", narration: "" });
      const h = await historyOf(e.id);
      expect(h).toHaveLength(2);
      expect(h[1]).toMatchObject({ action: "changed", reason: "The invoice shows the hall and a higher amount", byUserId: adminRole });
      expect(h[1].detail).toMatch(/space Demo Expense Shop 1 to Demo Expense Hall A/);
      expect(h[1].detail).toMatch(/date 2026-12-10 to 2026-12-11/);
      expect(h[1].detail).toMatch(/amount ₹500\.00 to ₹600\.00/);
      expect(h[1].detail).toMatch(/narration removed/);
      // the row shown by the page carries its history
      const [shown] = (await expenseRowsIn(db, { start: "2026-12-01", end: "2027-01-01" })).filter((r) => r.id === e.id);
      expect(shown.history.map((x) => x.detail.slice(0, 5))).toEqual(["Expen", "Chang"]);
      expect(shown).toMatchObject({ spaceName: "Demo Expense Hall A", headName: "Repairs", createdByName: "Expenses Admin Tester" });
    });

    it("the same checks as adding: no future date, no zero amount, a head in use, and an unknown expense", async () => {
      const e = await addExpense(db, adminRole, input(), TODAY);
      expect(await reasonOf(changeExpense(db, adminRole, e.id, input({ spentOn: "2026-12-30" }), "Wrong day typed", TODAY))).toMatch(/future/);
      expect(await reasonOf(changeExpense(db, adminRole, e.id, input({ amount: "0" }), "Wrong amount typed", TODAY))).toMatch(/above zero/);
      expect(await reasonOf(changeExpense(db, adminRole, "00000000-0000-4000-8000-000000000000", input(), "Looking for it", TODAY))).toMatch(/could not be found/);
      expect(await reasonOf(changeExpense(db, adminRole, "not-an-id", input(), "Looking for it", TODAY))).toMatch(/could not be found/);
    });
  });

  describe("the totals", () => {
    it("a month counts only its own days (the first and the last belong to it), a year counts its twelve months, and the building is its own line", async () => {
      const hh = await saveExpenseHead(db, adminRole, { name: "Demo Totals head", isActive: true });
      await db.delete(admExpenses); // a clean slate for the arithmetic (the tests above made rows): done in SQL on purpose, the application never deletes
      const add = (spaceId: string | null, spentOn: string, amount: string, headId = hh.id) => addExpense(db, adminRole, input({ spaceId, spentOn, amount, headId }), "2027-03-31");
      await add(shop, "2026-10-31", "100"); // October
      await add(shop, "2026-11-01", "200"); // November, the first day
      await add(shop, "2026-11-30", "300", cleaning); // November, the last day
      await add(hall, "2026-11-15", "400");
      await add(null, "2026-11-20", "1000", lift);
      await add(shop, "2026-12-01", "500"); // December
      await add(shop, "2027-01-01", "700"); // next year
      const nov = await expenseLinesIn(db, { start: "2026-11-01", end: "2026-12-01" });
      const t = expenseTotals(nov);
      expect(t.grandPaise).toBe(190_000);
      expect(t.bySpace.map((x) => [x.name, x.totalPaise])).toEqual([["Demo Expense Hall A", 40_000], ["Demo Expense Shop 1", 50_000], ["Whole building", 100_000]]);
      expect(t.byHead.map((x) => [x.name, x.totalPaise])).toEqual([["Cleaning material", 30_000], ["Demo Totals head", 60_000], ["Lift", 100_000]]);
      expect(expenseTotals(await expenseLinesIn(db, { start: "2026-10-01", end: "2026-11-01" })).grandPaise).toBe(10_000);
      // a year is the FINANCIAL year, 1 April 2026 to 31 March 2027: January 2027 is in it
      const fy = expensePeriod({ year: "2026" }, "2027-03-31");
      const year = expenseTotals(await expenseLinesIn(db, fy));
      expect(year.grandPaise).toBe(10_000 + 190_000 + 50_000 + 70_000);
      const months = await monthTotalsOfYear(db, 2026);
      expect(months).toHaveLength(12);
      expect(months[0].month).toBe("2026-04-01");
      expect(months[11].month).toBe("2027-03-01");
      expect(months.filter((m) => m.totalPaise).map((m) => [m.month, m.totalPaise])).toEqual([["2026-10-01", 10_000], ["2026-11-01", 190_000], ["2026-12-01", 50_000], ["2027-01-01", 70_000]]);
      // with the month set to January it is the calendar year
      expect((await monthTotalsOfYear(db, 2027, 1)).filter((m) => m.totalPaise).map((m) => [m.month, m.totalPaise])).toEqual([["2027-01-01", 70_000]]);
      expect((await monthTotalsOfYear(db, 2026, 1)).reduce((n, m) => n + m.totalPaise, 0)).toBe(10_000 + 190_000 + 50_000);
    });
  });

  describe("who may see and who may enter", () => {
    it("the page is read by Admin, Accounts and the AGM, with the buttons for Admin only; another department's head cannot open it", async () => {
      const { getExpensesPage, getExpenseHeadsView } = await import("@/lib/admin-expense-data");
      await db.delete(admExpenses);
      await as(adminRole);
      await addExpense(db, adminRole, input({ spentOn: "2026-12-05", amount: "250" }), TODAY);
      const month = (await getExpensesPage({ month: "2026-12-01" }));
      expect(month).toMatchObject({ can: { manage: true }, period: { kind: "month", value: "2026-12-01" } });
      expect(month.rows).toHaveLength(1);
      expect(month.rows[0]).toMatchObject({ spaceName: "Demo Expense Shop 1", headName: "Repairs", amountPaise: 25_000 });
      expect(month.totals.grandPaise).toBe(25_000);
      expect(month.heads.length).toBeGreaterThan(3);
      const year = await getExpensesPage({ year: "2026" });
      expect(year).toMatchObject({ period: { kind: "year", value: "2026" }, rows: [] });
      expect(year.monthTotals).toHaveLength(12);
      expect(year.totals.grandPaise).toBe(25_000);
      expect((await getExpensesPage({ month: "2099-01-01" })).period.kind).toBe("month");
      for (const who of [finance, agm]) {
        await as(who);
        expect((await getExpensesPage({ month: "2026-12-01" })).can.manage, who).toBe(false);
      }
      await as(otherHod);
      await expect(getExpensesPage({ month: "2026-12-01" })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      // the list of heads for Settings is for whoever holds admin.settings (the Admin role) and nobody else
      await expect(getExpenseHeadsView()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      await as(finance);
      await expect(getExpenseHeadsView()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      await as(adminRole);
      const heads = await getExpenseHeadsView();
      expect(heads.heads.find((h) => h.name === "Repairs")?.uses).toBeGreaterThanOrEqual(1);
    });

    it("the actions: Admin may add, change and keep heads; Accounts, the AGM and another head are refused; nothing works while Admin is switched off", async () => {
      const { addExpenseAction, changeExpenseAction, saveExpenseHeadAction } = await import("@/lib/actions/admin-expenses");
      const body = { spaceId: shop, headId: repairs, spentOn: "2026-12-06", amount: "125", narration: "", fileId: null };
      await as(adminRole);
      const added = await addExpenseAction(body);
      expect(added.ok).toBe(true);
      const id = added.ok ? added.data.id : "";
      expect((await changeExpenseAction(id, { ...body, amount: "130" }, "The bill says a little more")).ok).toBe(true);
      expect(sentence(await changeExpenseAction(id, { ...body, amount: "140" }, "x"))).toMatch(/why|letters/i);
      expect((await saveExpenseHeadAction({ name: "Demo Action head", isActive: true })).ok).toBe(true);
      for (const who of [finance, agm, otherHod]) {
        await as(who);
        expect(sentence(await addExpenseAction(body)), who).toMatch(NOT_ADMIN);
        expect(sentence(await changeExpenseAction(id, body, "Trying without the right")), who).toMatch(NOT_ADMIN);
        expect(sentence(await saveExpenseHeadAction({ name: "Demo Not Allowed", isActive: true })), who).toMatch(NOT_ADMIN);
      }
      await as(null);
      expect((await addExpenseAction(body)).ok).toBe(false);
      await as(adminRole);
      await setAdmin(false);
      try {
        expect(sentence(await addExpenseAction(body))).toMatch(/switched off/i);
        expect(sentence(await changeExpenseAction(id, body, "Admin is off right now"))).toMatch(/switched off/i);
        expect(sentence(await saveExpenseHeadAction({ name: "Demo Off head", isActive: true }))).toMatch(/switched off/i);
        const { getExpensesPage } = await import("@/lib/admin-expense-data");
        await expect(getExpensesPage({})).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
        const { getExpenseHeadsView } = await import("@/lib/admin-expense-data");
        await expect(getExpenseHeadsView()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      } finally {
        await setAdmin(true);
      }
      expect((await db.select().from(admExpenseHeads).where(eq(admExpenseHeads.name, "Demo Off head"))).length).toBe(0);
    });
  });
});
