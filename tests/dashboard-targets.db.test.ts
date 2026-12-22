/**
 * The Management dashboard's targets, budgets and money cards (Module 11, part 2, stages D4 and D5): who may set a figure, the reason and history
 * of every change, Target against revenue, and Purchase spend (what the Payment Desk has paid through the Purchase links, totals only).
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_m11c npx vitest run --project db tests/dashboard-targets.db.test.ts
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setUpDemoUsers } from "@/db/demo-users";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { purPaymentLinks } from "@/db/schema-purchase";
import { createAuth } from "@/lib/auth/better-auth";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ALL_CARDS } from "@/lib/dashboard/cards";
import { runCard } from "@/lib/dashboard/run";
import { dashboardDepartments, visibleCards } from "@/lib/dashboard/scope";
import type { CardBody, CardContext } from "@/lib/dashboard/types";
import { rangeFor } from "@/lib/date-ranges";
import { formatINRShort } from "@/lib/pricing";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { loadModuleDemos } from "@/scripts/demo-modules";
import { clearWipeLeftovers, TEST_DB_URL, testDb } from "./helpers";
import { userFor } from "./maintenance-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
const TODAY = "2026-12-20";
const card = (key: string) => ALL_CARDS.find((c) => c.key === key)!;
const as = async (name: string): Promise<CurrentUser> => {
  const [u] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name));
  current = await userFor(db, u.id);
  return current;
};
const load = async (key: string, name: string, over: Partial<CardContext> = {}): Promise<CardBody> => {
  const me = await as(name);
  const r = await runCard(card(key), { me, range: rangeFor("year", TODAY), today: TODAY, depts: dashboardDepartments(me), fyStartMonth: 4, ...over });
  if (!r.ok) throw new Error(`${key} as ${name}: ${r.message}`);
  return r.body;
};
const num = async (q: ReturnType<typeof sql>) => Number(((await db.execute(q)).rows[0] as { n: number | string }).n);
const stat = (b: CardBody, label: RegExp) => b.stats?.find((x) => label.test(x.label))?.value;
const cmp = (b: CardBody, title: RegExp) => (b.compares ?? []).find((c) => title.test(c.title))!;
const FY = { kind: "BUDGET", deptCode: "ENV", periodKind: "YEAR", periodStart: "2026-04-01", amount: "6,00,000", reason: "Demo budget for the tests" };

afterAll(async () => {
  current = null;
  delete process.env.DEMO_MODE;
  await pool.end();
});

describe.skipIf(skip)("the Management dashboard: targets, budgets, revenue and spend (database)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    process.env.DEMO_MODE = "true";
    // What an earlier Purchase test file leaves behind: only one of the four document numberings chosen (Issue #74). The demo must start from nothing set up.
    await db.execute(sql`INSERT INTO pur_number_series (series, prefix, pattern) VALUES ('PO', 'X', '{prefix}/{seq4}') ON CONFLICT (series) DO NOTHING`);
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx); // settings an earlier test file left set (Issues #73, #74)
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true, inventory: true, planning: true });
    });
    await setUpDemoUsers(db, createAuth(db), { now: new Date("2026-12-20T06:00:00Z") });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await loadModuleDemos(db, TEST_DB_URL, () => {}, { fresh: true });
  }, 400_000);

  describe("the demo data as the loader leaves it (scripts/demo-dashboard.ts)", () => {
    // The tests after this one start from no figures and no payment links, as they were written; the demo's own are cleared when this one is done.
    afterAll(async () => {
      await db.execute(sql`delete from dash_figures`);
      await db.execute(sql`delete from dash_history`);
      await db.execute(sql`delete from pur_payment_links`);
    });

    it("has figures to compare with and a paid advice linked to the order, so the cards are not empty on a demo", async () => {
      const rev = await load("revenue", "Vikram Shah");
      const c = cmp(rev, /Revenue against target/);
      expect(c.rows.find((r) => r.label === "ACDRI as a whole")?.target).toBe(6_00_00_000);
      expect(c.rows.find((r) => /Environmental|ENV/i.test(r.label))?.target).toBe(1_20_00_000);
      const spend = await load("spend", "Vikram Shah");
      expect(stat(spend, /Purchase spend/)).not.toBe(formatINRShort(0));
      const budgets = cmp(spend, /against the budget/);
      expect(budgets.rows.some((r) => r.target === 12_00_000)).toBe(true);
      expect(budgets.rows.some((r) => r.target === 18_00_000)).toBe(true);
    });
  });

  describe("setting and changing a figure", () => {
    it("starts empty; the Admin role and Finance (Level 11) may set figures, the MD, a head of department and the execution team may not", async () => {
      const { getTargetsPage } = await import("@/lib/dashboard-data");
      const { saveFigureAction, removeFigureAction } = await import("@/lib/actions/dashboard-settings");
      await as("Demo Admin");
      expect(await getTargetsPage()).toMatchObject({ figures: [], history: [] });
      for (const who of ["Board Member", "Sunita Joshi", "Suresh Nair", "Rohan Deshpande"]) {
        await as(who);
        expect(await saveFigureAction(FY), who).toMatchObject({ ok: false });
        expect(await removeFigureAction("00000000-0000-0000-0000-000000000000", "Not allowed here"), who).toMatchObject({ ok: false });
        await expect(getTargetsPage(), who).rejects.toMatchObject(FORBIDDEN);
      }
      await as("Vikram Shah"); // Finance
      expect(await saveFigureAction(FY)).toMatchObject({ ok: true });
      expect(await getTargetsPage()).toMatchObject({ figures: [expect.objectContaining({ deptCode: "ENV", amountPaise: 60_000_000 })] });
      await as("Demo Admin");
      expect(await saveFigureAction({ ...FY, amount: "7,00,000", reason: "Raised after review" })).toMatchObject({ ok: true });
      expect(await saveFigureAction({ ...FY, amount: "7,00,000", reason: "Raised after review" })).toMatchObject({ ok: true, data: { message: "That figure is already set." } });
    });

    it("keeps every change with who, what it was, what it is now and why; a removal is kept too", async () => {
      const { getTargetsPage } = await import("@/lib/dashboard-data");
      const { removeFigureAction } = await import("@/lib/actions/dashboard-settings");
      await as("Demo Admin");
      const p = await getTargetsPage();
      expect(p.history.map((h) => h.action)).toEqual(["changed", "set"]);
      expect(p.history[0]).toMatchObject({ byName: "Demo Admin", reason: "Raised after review" });
      expect(p.history[0].detail).toMatch(/Budget, .*, 2026-27: from ₹6,00,000 to ₹7,00,000/);
      expect(p.history[1]).toMatchObject({ byName: "Vikram Shah" });
      const id = p.figures[0].id;
      expect(await removeFigureAction(id, "abc")).toMatchObject({ ok: false }); // a reason is at least 5 letters
      expect(await removeFigureAction(id, "Wrong department")).toMatchObject({ ok: true });
      const after = await getTargetsPage();
      expect(after.figures).toEqual([]);
      expect(after.history[0]).toMatchObject({ action: "removed", reason: "Wrong department" });
      expect(after.history[0].detail).toMatch(/removed \(it was ₹7,00,000\)/);
      expect(await removeFigureAction(id, "Wrong department")).toMatchObject({ ok: false }); // already gone
    });

    it("refuses what is not a figure: kind, period, amount, reason, department", async () => {
      const { saveFigureAction } = await import("@/lib/actions/dashboard-settings");
      await as("Demo Admin");
      const bad: [string, object][] = [
        ["kind", { kind: "SALARY" }],
        ["period kind", { periodKind: "WEEK" }],
        ["period date", { periodStart: "2026-02-30" }],
        ["a month that does not start on the 1st", { periodKind: "MONTH", periodStart: "2026-12-15" }],
        ["a year that does not start in the financial-year month", { periodStart: "2026-01-01" }],
        ["amount zero", { amount: "0" }],
        ["amount negative", { amount: "-5" }],
        ["three decimals", { amount: "1.234" }],
        ["words", { amount: "a lot" }],
        ["above 1,000 crore", { amount: "10000000001" }],
        ["short reason", { reason: "ok" }],
        ["no reason", { reason: "   " }],
        ["unknown department", { deptCode: "ZZZ" }],
      ];
      for (const [what, over] of bad) expect(await saveFigureAction({ ...FY, ...over }), what).toMatchObject({ ok: false });
      expect(await saveFigureAction({ ...FY, junk: 1, amount: [1] })).toMatchObject({ ok: false });
      const n = await num(sql`select count(*) as n from dash_figures`);
      expect(n).toBe(0);
    });

    it("a month and a year of the same kind and department are two figures; ACDRI as a whole is its own", async () => {
      const { saveFigureAction } = await import("@/lib/actions/dashboard-settings");
      await as("Demo Admin");
      expect((await saveFigureAction({ ...FY, kind: "REVENUE_TARGET", deptCode: null, amount: "12,00,00,000" })).ok).toBe(true);
      expect((await saveFigureAction({ ...FY, kind: "REVENUE_TARGET", deptCode: null, periodKind: "MONTH", periodStart: "2026-12-01", amount: "3,00,00,000" })).ok).toBe(true);
      expect((await saveFigureAction({ ...FY, kind: "REVENUE_TARGET", deptCode: "ENV", amount: "1,20,00,000" })).ok).toBe(true);
      expect(await num(sql`select count(*) as n from dash_figures`)).toBe(3);
    });

    it("switched off, the screen and both actions are refused", async () => {
      const { saveFigureAction } = await import("@/lib/actions/dashboard-settings");
      const { getTargetsPage } = await import("@/lib/dashboard-data");
      await db.update(s.settings).set({ disabledModules: ["dashboard"] }).where(eq(s.settings.id, 1));
      try {
        await as("Demo Admin");
        expect(await saveFigureAction({ ...FY, amount: "9,00,000" })).toMatchObject({ ok: false });
        await expect(getTargetsPage()).rejects.toMatchObject(FORBIDDEN);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
    });
  });

  describe("Target against revenue", () => {
    const raw = (depts = "") =>
      num(
        sql.raw(`select coalesce(sum(case kind when 'TAX' then taxable_total when 'DEBIT' then taxable_total when 'CREDIT' then -taxable_total else 0 end), 0)*100 as n from invoice_docs where status = 'RAISED' and doc_date between '2026-04-01' and '2027-03-31' ${depts}`),
      );

    it("compares revenue with the year's target, for ACDRI and each department, with the spread explained", async () => {
      const b = await load("revenue", "Vikram Shah");
      const c = cmp(b, /Revenue against target/);
      const whole = c.rows.find((r) => r.label === "ACDRI as a whole")!;
      expect(Math.round(whole.actual * 100)).toBe(await raw());
      expect(whole.actual).toBeGreaterThan(0);
      expect(whole.target).toBe(14_00_00_000); // 12 crore for the year, but December has its own 3 crore instead of its share of 1 crore
      const env = c.rows.find((r) => /Environmental|ENV/i.test(r.label));
      expect(env).toBeDefined();
      expect(env?.target).toBe(1_20_00_000);
      expect(Math.round((env?.actual ?? 0) * 100)).toBe(await raw("and dept_code = 'ENV'"));
      expect(b.notes?.join(" ")).toMatch(/before GST/);
      expect(b.notes?.join(" ")).toMatch(/spread evenly/);
    });

    it("a month with its own target uses it; a day has no target and says why; odd dates have none", async () => {
      const dec = await load("revenue", "Vikram Shah", { range: rangeFor("month", "2026-12-19") });
      expect(cmp(dec, /Revenue against target/).rows[0].target).toBe(3_00_00_000);
      const nov = await load("revenue", "Vikram Shah", { range: rangeFor("month", "2026-11-19") });
      expect(cmp(nov, /Revenue against target/).rows[0].target).toBe(1_00_00_000); // (12 crore - the month that has its own) spread: 12 crore / 12
      const day = await load("revenue", "Vikram Shah", { range: rangeFor("day", "2026-12-19") });
      expect(cmp(day, /Revenue against target/).rows.every((r) => r.target === null)).toBe(true);
      expect(day.notes?.join(" ")).toMatch(/Choose a month, quarter, half-year or year/);
    });

    it("the departments' targets are added up when ACDRI as a whole has none; nothing is set: it says so", async () => {
      await db.execute(sql`delete from dash_figures where kind = 'REVENUE_TARGET' and dept_code is null`);
      const b = await load("revenue", "Vikram Shah");
      const whole = cmp(b, /Revenue against target/).rows.find((r) => r.label === "ACDRI as a whole")!;
      expect(whole.target).toBe(1_20_00_000);
      expect(whole.note).toMatch(/departments' targets added up/);
      await db.execute(sql`delete from dash_figures`);
      const none = await load("revenue", "Vikram Shah");
      expect(cmp(none, /Revenue against target/).rows.every((r) => r.target === null)).toBe(true);
      expect(none.notes?.join(" ")).toMatch(/No revenue target is set yet/);
    });

    it("a head of department sees only their departments, never ACDRI as a whole", async () => {
      await db.execute(sql`insert into dash_figures (kind, dept_code, period_kind, period_start, amount_paise, narration) values ('REVENUE_TARGET', 'ENV', 'YEAR', '2026-04-01', 1200000000, 'Demo figure for the tests'), ('REVENUE_TARGET', 'MET', 'YEAR', '2026-04-01', 500000000, 'Demo figure for the tests')`);
      const me = await as("Suresh Nair"); // RPL and ENV
      const b = await load("revenue", "Suresh Nair");
      const labels = cmp(b, /Revenue against target/).rows.map((r) => r.label);
      expect(labels).not.toContain("ACDRI as a whole");
      expect(me.departments).toEqual(expect.arrayContaining(["RPL", "ENV"]));
      expect(labels.length).toBeGreaterThan(0);
      const names = (await db.select({ n: s.departments.name }).from(s.departments).where(sql`code = 'MET'`)).map((d) => d.n);
      expect(labels).not.toContain(names[0]); // MET is not theirs
    });
  });

  describe("Purchase spend and budgets", () => {
    let poId = "";
    let poDept = "";
    let adv1 = { id: "", amount: 0 };
    let adv2 = { id: "", amount: 0 };

    beforeAll(async () => {
      const [po] = (await db.execute(sql`select o.id, o.dept_code, o.total_paise from pur_orders o where exists (select 1 from pur_grns g where g.order_id = o.id) order by o.po_no limit 1`)).rows as { id: string; dept_code: string; total_paise: string }[];
      expect(po, "the demo has an order with a goods receipt").toBeTruthy();
      poId = po.id;
      poDept = po.dept_code;
      await db.execute(sql`update pur_orders set status = 'APPROVED', approved_at = '2026-12-05T05:00:00Z' where id = ${poId}`);
      const [g] = (await db.execute(sql`select id from pur_grns where order_id = ${poId} order by grn_no limit 1`)).rows as { id: string }[];
      const paid = (await db.execute(sql`select id, amount from pa_requests where request_type <> 'REIMBURSEMENT' order by serial_no limit 2`)).rows as { id: string; amount: string }[];
      expect(paid.length, "the demo has payment advices").toBe(2);
      adv1 = { id: paid[0].id, amount: Number(paid[0].amount) };
      adv2 = { id: paid[1].id, amount: Number(paid[1].amount) };
      await db.execute(sql`update pa_requests set payment_done_at = '2026-12-10T05:00:00Z', total_paid = amount, payment_mode = 'CASH' where id in (${adv1.id}, ${adv2.id})`);
      await db.insert(purPaymentLinks).values([{ paymentRequestId: adv1.id, orderId: poId }, { paymentRequestId: adv2.id, grnId: g.id }]);
      // The same advice linked a second time, to the same order's receipt, must still count once.
      await db.insert(purPaymentLinks).values({ paymentRequestId: adv1.id, grnId: g.id });
    });

    it("spend is what was paid on linked advices, once each, in the department of the first link; ordered-not-paid is the rest of the order", async () => {
      const b = await load("spend", "Vikram Shah", { range: rangeFor("month", "2026-12-19") });
      const paidPaise = Math.round((adv1.amount + adv2.amount) * 100);
      expect(stat(b, /Purchase spend/)).toBe(formatINRShort(paidPaise));
      const [po] = (await db.execute(sql`select total_paise from pur_orders where id = ${poId}`)).rows as { total_paise: string }[];
      expect(stat(b, /Ordered, not yet paid/)).toBe(formatINRShort(Math.max(0, Number(po.total_paise) - paidPaise)));
      // A month in which nothing was paid or ordered has none of either.
      const nov = await load("spend", "Vikram Shah", { range: rangeFor("month", "2026-11-19") });
      expect(stat(nov, /Purchase spend/)).toBe(formatINRShort(0));
    });

    it("the budget is set against it, passing it is a warning (not a block), and the card never shows an advice", async () => {
      await db.execute(sql`delete from dash_figures`);
      const dec = rangeFor("month", "2026-12-19");
      const paidPaise = Math.round((adv1.amount + adv2.amount) * 100);
      await db.execute(sql`insert into dash_figures (kind, dept_code, period_kind, period_start, amount_paise, narration) values ('BUDGET', ${poDept}, 'MONTH', '2026-12-01', ${Math.max(1, Math.floor(paidPaise / 2))}, 'Demo budget for the tests'), ('BUDGET', null, 'MONTH', '2026-12-01', ${paidPaise * 10}, 'Demo budget for the tests')`);
      const b = await load("spend", "Board Member", { range: dec }); // the MD sees spend
      const c = cmp(b, /against the budget/);
      const row = c.rows.find((r) => r.target === Math.max(1, Math.floor(paidPaise / 2)) / 100)!;
      expect(row.actual).toBeGreaterThan(row.target!); // over the department's budget: shown, not blocked
      expect(c.rows[0]).toMatchObject({ label: "ACDRI as a whole", target: (paidPaise * 10) / 100 });
      expect(c.goodWhen).toBe("under");
      const json = JSON.stringify(b);
      expect(json).not.toMatch(/serial|payee|vendor|advice no|PA\//i);
      expect(b.notes?.join(" ")).toMatch(/not total spending/);
    });

    it("a NEFT advice counts each part on the day it was paid; an older one without parts counts what was paid on the day it was completed", async () => {
      const { purchaseSpendByDept } = await import("@/db/dashboard-queries");
      const [a1] = (await db.execute(sql`select org_id, amount from pa_requests where id = ${adv1.id}`)).rows as { org_id: string; amount: string }[];
      await db.execute(sql`update pa_requests set payment_mode = 'NEFT', total_paid = amount where id = ${adv1.id}`);
      const part = Math.round(Number(a1.amount) * 100) / 100 / 4;
      await db.execute(sql`insert into pa_payment_entries (org_id, request_id, amount, remarks, paid_at, paid_by) values (${a1.org_id}, ${adv1.id}, ${part}, 'part 1', '2026-11-10T05:00:00Z', 'Demo'), (${a1.org_id}, ${adv1.id}, ${part * 3}, 'part 2', '2026-12-10T05:00:00Z', 'Demo')`);
      await db.execute(sql`update pa_requests set payment_mode = 'NEFT', total_paid = amount / 2 where id = ${adv2.id}`);
      const sum = (m: Map<string | null, number>) => [...m.values()].reduce((n, v) => n + v, 0);
      const nov = sum(await purchaseSpendByDept(db, new Date("2026-10-31T18:30:00Z"), new Date("2026-11-30T18:30:00Z")));
      const dec = sum(await purchaseSpendByDept(db, new Date("2026-11-30T18:30:00Z"), new Date("2026-12-31T18:30:00Z")));
      expect(nov).toBe(Math.round(part * 100));
      expect(dec).toBe(Math.round(part * 3 * 100) + Math.round((adv2.amount / 2) * 100)); // the 3 parts of the first; half of the second (no parts), on the day it was completed
      // Nothing is counted twice across the two months, and nothing is lost.
      expect(nov + dec).toBe(Math.round(part * 4 * 100) + Math.round((adv2.amount / 2) * 100));
    });

    it("only Accounts, the AGM, the MD and Admin have the spend card: not a head of department, Purchase or the execution team", async () => {
      for (const who of ["Vikram Shah", "Board Member", "Sunita Joshi", "Demo Admin"]) {
        const me = await as(who);
        expect(visibleCards(me, ALL_CARDS).map((c) => c.key), who).toContain("spend");
      }
      for (const who of ["Suresh Nair", "Priya Shah", "Arjun Mehta", "Rohan Deshpande", "Neha Kulkarni"]) {
        const me = await as(who);
        expect(visibleCards(me, ALL_CARDS).map((c) => c.key), who).not.toContain("spend");
        const r = await runCard(card("spend"), { me, range: rangeFor("year", TODAY), today: TODAY, depts: null, fyStartMonth: 4 });
        expect(r.ok, who).toBe(false);
      }
    });
  });
});
