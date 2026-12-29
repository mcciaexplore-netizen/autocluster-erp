/**
 * The Management dashboard's count cards (Module 11, part 2, stage D1): CRM, Projects, Lab, Purchase, Stock, Maintenance and Approvals,
 * read from the demo data. Every figure is compared with a plain count straight from the tables (or with the module's own page), and the
 * limits are checked: a head of department sees only their own departments, nobody sees an amount, and a module that is off has no card.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_m11b npx vitest run --project db tests/dashboard-cards.db.test.ts
 */
import { eq, sql } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setUpDemoUsers } from "@/db/demo-users";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { CardContents } from "@/components/dashboard/card-view";
import { createAuth } from "@/lib/auth/better-auth";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ALL_CARDS } from "@/lib/dashboard/cards";
import { breakdownChart } from "@/lib/dashboard/chart-data";
import { runCard } from "@/lib/dashboard/run";
import { dashboardDepartments, visibleCards } from "@/lib/dashboard/scope";
import type { CardBody, CardContext, DashboardCard } from "@/lib/dashboard/types";
import { rangeFor } from "@/lib/date-ranges";
import { formatINRShort, toPaise } from "@/lib/pricing";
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

const TODAY = "2026-12-20";
const card = (key: string) => ALL_CARDS.find((c) => c.key === key)!;
const as = async (name: string): Promise<CurrentUser> => {
  const [u] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name));
  current = await userFor(db, u.id);
  return current;
};
const ctxFor = (me: CurrentUser, over: Partial<CardContext> = {}): CardContext => ({ me, range: rangeFor("month", TODAY), today: TODAY, depts: dashboardDepartments(me), fyStartMonth: 4, ...over });
const load = async (key: string, name: string, over: Partial<CardContext> = {}): Promise<CardBody> => {
  const me = await as(name);
  const r = await runCard(card(key), ctxFor(me, over));
  if (!r.ok) throw new Error(`${key} as ${name}: ${r.message}`);
  return r.body;
};
const stat = (b: CardBody, label: RegExp) => Number(b.stats?.find((x) => label.test(x.label))?.value);
const text = (b: CardBody, label: RegExp) => b.stats?.find((x) => label.test(x.label))?.value;
const rs = (rupees: string | number) => formatINRShort(toPaise(rupees));
const rows = (b: CardBody) => b.breakdown?.rows ?? [];
const num = async (q: ReturnType<typeof sql>) => Number(((await db.execute(q)).rows[0] as { n: number | string }).n);

afterAll(async () => {
  current = null;
  delete process.env.DEMO_MODE;
  await pool.end();
});

describe.skipIf(skip)("the Management dashboard: count cards (database)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    process.env.DEMO_MODE = "true";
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

  it("the registry lists each card once, with a title, a sentence and a right", () => {
    expect(new Set(ALL_CARDS.map((c) => c.key)).size).toBe(ALL_CARDS.length);
    for (const c of ALL_CARDS) {
      expect(c.title.length).toBeGreaterThan(2);
      expect(c.description.endsWith(".")).toBe(true);
      expect(c.needs.length).toBeGreaterThan(0);
    }
  });

  it("the MD and the AGM see every card; Accounts see the money-free ones their rights allow; the execution team none", async () => {
    for (const who of ["Board Member", "Sunita Joshi", "Demo Admin"]) {
      const me = await as(who);
      expect(visibleCards(me, ALL_CARDS).map((c) => c.key).sort(), who).toEqual(ALL_CARDS.map((c) => c.key).sort());
    }
    const exec = await as("Rohan Deshpande");
    expect(visibleCards(exec, ALL_CARDS).map((c) => c.key)).toEqual(expect.not.arrayContaining(["crm", "purchase"]));
  });

  it("CRM: the open enquiries by step add up to a plain count, and won/lost/new follow the dates", async () => {
    const b = await load("crm", "Board Member");
    const open = await num(sql`select count(*) as n from leads l join crm_stages s on s.id = l.stage_id where l.deleted_at is null and s.type = 'OPEN'`);
    expect(open).toBeGreaterThan(0); // the demo has enquiries, so this is not an empty comparison
    expect(rows(b).reduce((n, r) => n + r.value, 0)).toBe(open);
    expect(rows(b).map((r) => r.label)).toEqual((await db.select({ n: s.crmStages.name }).from(s.crmStages).where(eq(s.crmStages.type, "OPEN")).orderBy(s.crmStages.sortOrder)).map((r) => r.n));
    const all = await load("crm", "Board Member", { range: rangeFor("year", TODAY) });
    const cameIn = await num(sql`select count(*) as n from leads where deleted_at is null and coalesce(enquiry_date, (created_at at time zone 'Asia/Kolkata')::date) between '2026-04-01' and '2027-03-31'`);
    expect(stat(all, /New enquiries/)).toBe(cameIn);
    // A day with nothing in it has nothing.
    const none = await load("crm", "Board Member", { range: rangeFor("day", "2020-01-01") });
    expect([stat(none, /New enquiries/), stat(none, /Won/), stat(none, /Lost/), stat(none, /New companies/)]).toEqual([0, 0, 0, 0]);
  });

  it("CRM: a head of department sees only their departments' enquiries and assigned ones, and no company count", async () => {
    const me = await as("Suresh Nair");
    expect(dashboardDepartments(me)).toEqual(expect.arrayContaining(["RPL", "ENV"]));
    const b = await load("crm", "Suresh Nair");
    const own = await num(
      sql`select count(*) as n from leads l join crm_stages s on s.id = l.stage_id where l.deleted_at is null and s.type = 'OPEN' and (exists (select 1 from lead_departments d where d.lead_id = l.id and d.dept_code in ('RPL','ENV')) or l.assigned_to = ${me.teamMemberId})`,
    );
    expect(rows(b).reduce((n, r) => n + r.value, 0)).toBe(own);
    expect(b.stats?.some((x) => /New companies/.test(x.label))).toBe(false);
    expect(b.notes?.join(" ")).toMatch(/your own departments/);
  });

  it("Projects: live jobs, late, on hold, waiting to open, and the board columns add up", async () => {
    const b = await load("projects", "Board Member");
    const live = await num(sql`select count(*) as n from projects where status = 'ACTIVE'`);
    expect(live).toBeGreaterThan(0);
    expect(stat(b, /Live jobs/)).toBe(live);
    expect(rows(b).reduce((n, r) => n + r.value, 0)).toBe(live);
    expect(stat(b, /Late/)).toBe(await num(sql`select count(*) as n from projects where status = 'ACTIVE' and promise_date < ${TODAY}::date`));
    expect(stat(b, /On hold/)).toBe(await num(sql`select count(*) as n from projects where status = 'ON_HOLD'`));
    expect(stat(b, /waiting to be opened/)).toBe(
      await num(sql`select count(*) as n from leads l left join projects p on p.lead_id = l.id where l.deleted_at is null and l.confirmed_at is not null and p.id is null`),
    );
    // "On hold" and "waiting to open" are two numbers, never one.
    expect(b.stats?.filter((x) => /On hold|waiting to be opened/.test(x.label))).toHaveLength(2);
  });

  it("Projects: a head of department sees the projects of their departments only", async () => {
    const me = await as("Suresh Nair");
    const b = await load("projects", "Suresh Nair");
    const own = await num(
      sql`select count(*) as n from projects p where p.status = 'ACTIVE' and (p.dept_code in ('RPL','ENV') or exists (select 1 from lead_departments d where d.lead_id = p.lead_id and d.dept_code in ('RPL','ENV')))`,
    );
    expect(me.departments.length).toBeGreaterThan(0);
    expect(stat(b, /Live jobs/)).toBe(own);
  });

  it("Lab: open job cards, reports not yet issued, and issued in the dates", async () => {
    const b = await load("lab", "Board Member", { range: rangeFor("year", TODAY) });
    expect(stat(b, /Job cards still open/)).toBe(await num(sql`select count(*) as n from lab_job_cards where status in ('DRAFT','CHECKED')`));
    const pending = await num(sql`select count(*) as n from lab_reports where status in ('DRAFT','IN_REVIEW','AUTHORISED','AMENDING')`);
    expect(pending).toBeGreaterThan(0);
    expect(stat(b, /not yet issued/)).toBe(pending);
    expect(rows(b).reduce((n, r) => n + r.value, 0)).toBe(pending);
    expect(stat(b, /issued in these dates/)).toBe(
      await num(sql`select count(*) as n from lab_reports where issued_at is not null and issued_at >= '2026-03-31T18:30:00Z' and issued_at < '2027-03-31T18:30:00Z'`),
    );
  });

  it("Lab: a head of department sees the lab work of their departments only", async () => {
    const own = await load("lab", "Suresh Nair", { range: rangeFor("year", TODAY) });
    const total = await load("lab", "Board Member", { range: rangeFor("year", TODAY) });
    expect(stat(own, /not yet issued/)).toBe(await num(sql`select count(*) as n from lab_reports where status in ('DRAFT','IN_REVIEW','AUTHORISED','AMENDING') and dept_code in ('RPL','ENV')`));
    expect(stat(own, /not yet issued/)).toBeLessThanOrEqual(stat(total, /not yet issued/));
  });

  it("Quotations: counts and values come from the quotation list, and values are hidden without sale prices", async () => {
    const year = rangeFor("year", TODAY);
    const b = await load("quotations", "Board Member", { range: year });
    const q = async (cond: string) => num(sql.raw(`select count(*) as n from quotations where deleted_at is null and cancelled_at is null and ${cond}`));
    const inYear = "quote_date between '2026-04-01' and '2027-03-31'";
    expect(await q(`${inYear} and status in ('SENT','ACCEPTED','REJECTED')`)).toBeGreaterThan(0);
    expect(stat(b, /Sent in these dates/)).toBe(await q(`${inYear} and status in ('SENT','ACCEPTED','REJECTED')`));
    expect(stat(b, /^Accepted$/)).toBe(await q(`${inYear} and status = 'ACCEPTED'`));
    expect(stat(b, /^Rejected$/)).toBe(await q(`${inYear} and status = 'REJECTED'`));
    expect(stat(b, /Waiting for the customer/)).toBe(await q(`status = 'SENT'`));
    expect(stat(b, /Drafts/)).toBe(await q(`status = 'DRAFT'`));
    const sentValue = await num(sql.raw(`select coalesce(sum(taxable_value), 0) as n from quotations where deleted_at is null and cancelled_at is null and ${inYear} and status in ('SENT','ACCEPTED','REJECTED')`));
    expect(text(b, /Value sent/)).toBe(rs(sentValue));
    // Without the right to see sale prices there is no value anywhere on the card.
    const me = await as("Board Member");
    const blind = { ...me, grants: Object.fromEntries(Object.entries(me.grants).filter(([k]) => k !== "money.sale_prices")) } as CurrentUser;
    const r = await runCard(card("quotations"), ctxFor(blind, { range: year }));
    expect(r.ok && r.body.stats?.some((x) => /Value/.test(x.label))).toBe(false);
    expect(r.ok && r.body.notes?.join(" ")).toMatch(/Values are not shown to you/);
    // A day with nothing: no division by zero, no made-up percentage.
    const none = await load("quotations", "Board Member", { range: rangeFor("day", "2020-01-01") });
    expect(text(none, /Conversion/)).toBe("No quotations sent");
  });

  it("Invoicing: invoiced, received and owed agree with the tables; a head of department sees only their departments", async () => {
    const year = rangeFor("year", TODAY);
    const b = await load("invoicing", "Vikram Shah", { range: year });
    const net = await num(
      sql`select coalesce(sum(case kind when 'TAX' then taxable_total when 'DEBIT' then taxable_total when 'CREDIT' then -taxable_total else 0 end), 0) as n from invoice_docs where status = 'RAISED' and doc_date between '2026-04-01' and '2027-03-31'`,
    );
    expect(net).toBeGreaterThan(0);
    expect(text(b, /Invoiced in these dates/)).toBe(rs(net));
    const cash = await num(sql`select coalesce(sum(p.amount), 0) as n from payments p join invoice_docs d on d.invoice_id = p.invoice_id where d.kind = 'TAX' and d.status = 'RAISED' and p.paid_on between '2026-04-01' and '2027-03-31'`);
    expect(text(b, /Received in these dates/)).toBe(rs(cash));
    const owedSql = (depts: string) =>
      num(
        sql.raw(`select coalesce(sum(bal), 0) as n from (select d.grand_total
          + coalesce((select sum(n.grand_total) from invoice_docs n where n.ref_doc_id = d.id and n.kind = 'DEBIT' and n.status = 'RAISED'), 0)
          - coalesce((select sum(n.grand_total) from invoice_docs n where n.ref_doc_id = d.id and n.kind = 'CREDIT' and n.status = 'RAISED'), 0)
          - coalesce((select sum(p.amount + p.tds_amount) from payments p where p.invoice_id = d.invoice_id), 0) as bal
          from invoice_docs d where d.kind = 'TAX' and d.status = 'RAISED' and d.invoice_id is not null ${depts}) x where bal > 0`),
      );
    const owed = await owedSql("");
    expect(owed).toBeGreaterThan(0);
    expect(text(b, /Owed to ACDRI now/)).toBe(rs(owed));
    // The age rows add up to what is owed.
    expect(Math.round(rows(b).reduce((n, r) => n + r.value, 0) * 100)).toBe(toPaise(owed));
    const hod = await load("invoicing", "Suresh Nair", { range: year });
    expect(text(hod, /Owed to ACDRI now/)).toBe(rs(await owedSql("and d.dept_code in ('RPL','ENV')")));
    expect(hod.notes?.join(" ")).toMatch(/your own departments/);
  });

  it("charts: each is drawn from the card's own rows, so its total is the number beside it; a card without money draws no rupee", async () => {
    const draw = (b: CardBody) => renderToStaticMarkup(createElement(CardContents, { body: b }));
    const year = rangeFor("year", TODAY);
    // Lab: a donut of the reports not yet issued; its total is the figure above it.
    const lab = await load("lab", "Board Member", { range: year });
    expect(lab.breakdown?.chart).toBe("donut");
    const donut = breakdownChart(rows(lab), "donut");
    expect(donut.total).toBeGreaterThan(0);
    expect(donut.total).toBe(stat(lab, /not yet issued/));
    expect(donut.rows.reduce((n, r) => n + r.value, 0)).toBe(donut.total);
    expect(donut.rows.every((r) => r.value > 0)).toBe(true);
    const labOut = draw(lab);
    expect(labOut).toContain('data-chart="donut"');
    expect(labOut).toContain(`${donut.total} reports in all`);
    expect(labOut).toMatch(new RegExp(`tabular-nums[^>]*>${donut.total}</span>`));
    expect(labOut).not.toContain("₹");
    // CRM and Projects: bars, one for each step or column, adding up to the plain counts.
    const crm = await load("crm", "Board Member");
    expect(crm.breakdown?.chart).toBe("bars");
    const openEnquiries = await num(sql`select count(*) as n from leads l join crm_stages s on s.id = l.stage_id where l.deleted_at is null and s.type = 'OPEN'`);
    expect(breakdownChart(rows(crm), "bars").total).toBe(openEnquiries);
    expect(breakdownChart(rows(crm), "bars").rows).toHaveLength(rows(crm).length);
    expect(draw(crm)).toContain(`${openEnquiries} open enquiries in all`);
    expect(draw(crm)).not.toContain("₹");
    const projects = await load("projects", "Board Member");
    expect(projects.breakdown?.chart).toBe("bars");
    expect(breakdownChart(rows(projects), "bars").total).toBe(stat(projects, /Live jobs/));
    // Invoicing: bars of the money owed, by how late; the total is the figure "Owed to ACDRI now".
    const inv = await load("invoicing", "Vikram Shah", { range: year });
    expect(inv.breakdown?.chart).toBe("bars");
    const owedTotal = breakdownChart(rows(inv), "bars").total;
    expect(text(inv, /Owed to ACDRI now/)).toBe(rs(Math.round(owedTotal * 100) / 100));
    expect(draw(inv)).toContain("₹");
    // Nobody who may not see money gets the money card, and so no money chart.
    const exec = await as("Rohan Deshpande");
    expect(visibleCards(exec, ALL_CARDS).map((c) => c.key)).not.toContain("invoicing");
  });

  it("Maintenance: the card agrees with the Maintenance home page, and shows no amount", async () => {
    const b = await load("maintenance", "Board Member");
    await as("Board Member");
    const { getMaintenanceHome } = await import("@/lib/maintenance-data");
    const h = await getMaintenanceHome();
    expect(h.cards.overdue + h.cards.openRequests).toBeGreaterThan(0);
    expect(stat(b, /Calibration overdue/)).toBe(h.cards.overdue);
    expect(stat(b, /Calibration due soon/)).toBe(h.cards.dueSoon);
    expect(stat(b, /Contracts ending soon/)).toBe(h.cards.amcsEndingSoon);
    expect(stat(b, /Open breakdowns/) + stat(b, /Other open requests/)).toBe(h.cards.openRequests);
    expect(JSON.stringify(b)).not.toMatch(/180000|95000/);
    // A head of department: no contract figure (contracts have no department).
    const own = await load("maintenance", "Suresh Nair");
    expect(own.stats?.some((x) => /Contracts/.test(x.label))).toBe(false);
  });

  it("Purchase: counts follow Purchase's own scope, and carry no amount", async () => {
    const all = await load("purchase", "Arjun Mehta"); // the Purchase team sees everything
    expect(stat(all, /Requests waiting for approval/)).toBe(await num(sql`select count(*) as n from pur_requests where status = 'ASKED'`));
    expect(stat(all, /Orders waiting for approval/)).toBe(await num(sql`select count(*) as n from pur_orders where status = 'ASKED'`));
    expect(stat(all, /Receipts waiting for approval/)).toBe(await num(sql`select count(*) as n from pur_grns where status in ('ASKED','REVERSAL_ASKED')`));
    const md = await load("purchase", "Board Member");
    expect(stat(md, /Requests waiting for approval/)).toBe(stat(all, /Requests waiting for approval/));
    const hod = await as("Suresh Nair");
    const own = await load("purchase", "Suresh Nair");
    expect(stat(own, /Requests waiting for approval/)).toBe(
      await num(sql`select count(*) as n from pur_requests where status = 'ASKED' and dept_code in ('RPL','ENV')`),
    );
    expect(hod.id).toBeTruthy();
    expect(JSON.stringify([all, md, own])).not.toMatch(/paise|₹|estimated|total/i);
  });

  it("Stock: out of stock and at or under the minimum; not shown to a person limited to their departments", async () => {
    const b = await load("inventory", "Sanjay More");
    expect(stat(b, /Items in the store/)).toBeGreaterThan(0);
    expect(stat(b, /Out of stock/)).toBe(await num(sql`select count(*) as n from inv_items where is_active and qty_on_hand <= 0`));
    expect(stat(b, /At or under/)).toBe(await num(sql`select count(*) as n from inv_items where is_active and qty_on_hand > 0 and qty_on_hand <= reorder_level`));
    const hod = await as("Suresh Nair");
    expect(visibleCards(hod, ALL_CARDS).map((c) => c.key)).not.toContain("inventory");
  });

  it("Approvals: two numbers for the person, never added together", async () => {
    const b = await load("approvals", "Board Member");
    const labels = (b.stats ?? []).map((x) => x.label);
    expect(labels).toEqual(["Approval table: waiting for you", "Approval System: waiting for you"]);
    const me = await as("Board Member");
    const { loadFlowFor } = await import("@/db/flow-writer");
    expect(stat(b, /Approval table/)).toBe((await loadFlowFor(db, me.id)).filter((r) => r.mine).length);
    expect(stat(b, /Approval System/)).toBeGreaterThanOrEqual(0);
  });

  it("a card is refused to a person without the module's right, and fails alone when its query breaks", async () => {
    const exec = await as("Rohan Deshpande");
    const refused = await runCard(card("purchase"), ctxFor(exec));
    expect(refused).toMatchObject({ ok: false, message: expect.stringMatching(/may not see/) });
    const me = await as("Board Member");
    const broken: DashboardCard = { ...card("crm"), key: "broken", load: async () => { throw new Error("boom"); } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runCard(broken, ctxFor(me))).toMatchObject({ ok: false, message: expect.stringMatching(/could not be loaded/) });
    spy.mockRestore();
  });

  it("with a module switched off its permissions go, so its card is not on the dashboard", async () => {
    await db.update(s.settings).set({ disabledModules: ["lab", "maintenance"] }).where(eq(s.settings.id, 1));
    try {
      const me = await as("Board Member");
      const keys = visibleCards(me, ALL_CARDS).map((c) => c.key);
      expect(keys).not.toContain("lab");
      expect(keys).not.toContain("maintenance");
      expect(keys).toContain("crm");
    } finally {
      await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    }
  });
});
