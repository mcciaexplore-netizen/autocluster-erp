/**
 * The module demo loaders (issue #49): safe to run again on a database that already holds data, with a dry run.
 *  - applied twice: the second run adds nothing and changes NOT ONE row of any table (a before/after fingerprint of every table);
 *  - a dry run writes nothing (it runs on a read-only session here) and says what it would add;
 *  - it never changes a row it did not make, never overwrites a setting that has a value, never lowers a running number;
 *  - the Quotations demo finds its enquiries by TITLE, not by enquiry number: a database whose enquiries are numbered with another prefix
 *    (what the shared Preview database has) gets its quotations instead of a "skipped".
 * Runs on the local test database only (tests/db-setup.ts); use your own TEST_DATABASE_URL name when other work shares acdri_test.
 */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type DB } from "@/db/client";
import { saveBillSettings } from "@/db/admin-bill-settings";
import { setUpDemoUsers } from "@/db/demo-users";
import { listDues } from "@/db/invoicing-pay-writer";
import { ensureFoundation } from "@/db/org-writer";
import * as s from "@/db/schema";
import * as apr from "@/db/schema-approvals";
import { dashFigures } from "@/db/schema-dashboard";
import * as pa from "@/db/schema-payadv";
import { purPaymentLinks } from "@/db/schema-purchase";
import { createAuth } from "@/lib/auth/better-auth";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { loadApprovalsLists } from "@/scripts/demo-approvals";
import { DEMO_LEAD_LIGHTS, loadCrm3Demo } from "@/scripts/demo-crm3";
import { DemoRun } from "@/scripts/demo-kit";
import { ageing } from "@/lib/invoicing/dues";
import { loadModuleDemos } from "@/scripts/demo-modules";
import { loadPaymentDeskDemo } from "@/scripts/demo-payment-desk";
import { rateKindOf } from "@/lib/quotes/rate-kind";
import { addDays, todayInIndia } from "@/lib/tickets";
import { clearWipeLeftovers, TEST_DB_URL, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
vi.mock("@/db", () => ({ db }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => null }));

/** A second connection that can only read: every connection is made read-only before anything runs on it. */
const roPool = createPool(TEST_DB_URL, 2);
roPool.on("connect", (client) => void client.query("set default_transaction_read_only = on"));
const roDb: DB = createDb(roPool);

/** A fingerprint of every table: its row count and a hash of all its rows. Equal fingerprints mean not one row changed. */
async function fingerprint(d: DB): Promise<Record<string, string>> {
  const tables = (await d.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' order by 1`)).rows;
  const out: Record<string, string> = {};
  for (const { tablename } of tables) {
    const r = await d.execute<{ n: string; h: string }>(sql.raw(`select count(*)::text as n, md5(coalesce(string_agg(x::text, ',' order by x::text), '')) as h from "${tablename}" x`));
    out[tablename] = `${r.rows[0].n}|${r.rows[0].h}`;
  }
  return out;
}
const changedTables = (a: Record<string, string>, b: Record<string, string>) => Object.keys(b).filter((k) => a[k] !== b[k]);
const quiet = () => {};
/** The test database has no hrstudio schema (db/manual/2026-12-hrstudio.sql), so HR Studio is skipped there; nothing else may be. */
const notHrSkips = (lines: string[]) => lines.filter((l) => /skipped/i.test(l) && !/HR Studio/.test(l));
const count = async (table: string) => Number((await db.execute<{ n: string }>(sql.raw(`select count(*)::text as n from "${table}"`))).rows[0].n);

/** Accounts fills in the rent bill settings in real life; the Admin demo makes its two rent bill drafts only when they are filled in (made-up values here). */
async function fillRentBillSettings() {
  const [dept] = await db.select({ code: s.departments.code }).from(s.departments).limit(1);
  await saveBillSettings(db, { deptCode: dept.code, placeOfSupplyCode: "27", rentHsnSac: "99900001", rentGstPct: 18, electricityHsnSac: "99900002", electricityGstPct: 0, creditDays: null });
}

async function coreWithUsers() {
  process.env.DEMO_MODE = "true";
  await db.transaction(async (tx) => {
    await wipe(tx);
    await clearWipeLeftovers(tx); // settings an earlier test file left set (Issues #73, #74)
    await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true, inventory: true, planning: true });
  });
  await setUpDemoUsers(db, createAuth(db), { now: new Date("2026-12-20T06:00:00Z") });
}

afterAll(async () => {
  delete process.env.DEMO_MODE;
  await roPool.end();
  await pool.end();
});

describe.skipIf(skip)("module demo loaders: safe to run again, with a dry run (issue #49)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN; // never upload from tests
    await coreWithUsers();
  }, 300_000);
  let loaded: Record<string, string>;

  it("a dry run on a database without the module demos writes nothing, and says what it would add (the Quotations demo included)", async () => {
    const before = await fingerprint(db);
    const lines: string[] = [];
    const run = await loadModuleDemos(roDb, TEST_DB_URL, (m) => lines.push(m), { dryRun: true });
    expect(await fingerprint(db)).toEqual(before);
    expect(run.counts.added).toBe(0);
    expect(run.counts.wouldAdd).toBeGreaterThan(30);
    // The Quotations demo is planned after the CRM demo's pieces in the same run, so it reads "would add", not "skipped".
    expect(run.stateOf("quotes:quotation:lights")).toBe("would-add");
    expect(lines.some((l) => /WOULD ADD .*quotation for Demo Auto Lights/.test(l))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/Quotations demo skipped/);
  }, 120_000);

  it("a first load on a database just emptied adds everything", async () => {
    await fillRentBillSettings();
    const run = await loadModuleDemos(db, TEST_DB_URL, quiet, { fresh: true });
    expect(run.counts.added).toBeGreaterThan(30);
    expect(await count("quotations")).toBeGreaterThanOrEqual(2);
    expect(await count("projects")).toBeGreaterThanOrEqual(13);
    expect(await count("lab_job_cards")).toBeGreaterThan(0);
    expect(await count("pa_requests")).toBe(6);
    expect(await count("apr_requests")).toBe(6);
    // Purchase (Module 8): requests in every state, three quotations on one PCS, one order partly received, one emergency receipt.
    expect(run.stateOf("purchase:all")).toBeUndefined(); // not skipped
    expect(await count("pur_requests")).toBe(5);
    expect(await count("pur_vendor_profiles")).toBe(7);
    expect(await count("pur_quotes")).toBe(3);
    expect(await count("pur_pcs")).toBe(1);
    expect(await count("pur_orders")).toBe(1);
    expect(await count("pur_grns")).toBe(2);
    const states = (await db.execute<{ status: string }>(sql`select status from pur_requests order by status`)).rows.map((r) => r.status);
    expect(states).toEqual(["APPROVED", "ASKED", "CONVERTED", "DRAFT", "REJECTED"]);
    const [stock] = (await db.execute<{ q: string }>(sql`select qty_on_hand::text as q from inv_items where name = 'Demo Purchase Bolt M8'`)).rows;
    expect(Number(stock.q)).toBe(60); // the receipt of 60 bolts went into Inventory
  }, 300_000);

  it("the Admin demo made its spaces, tenants, agreements, readings, rent bill drafts, expenses, vendor bills and requests, all named Demo, and sent nobody a notice about the requests", async () => {
    // Count only the Admin demo's own rows: the Incubation demo adds incubatees and spaces of its own beside them.
    const n = async (query: string) => Number((await db.execute<{ n: string }>(sql.raw(query))).rows[0].n);
    expect(await n("select count(*)::text as n from adm_spaces where name in ('Demo Office 101', 'Demo Office 102', 'Demo Workshop Bay')")).toBe(3);
    expect(await n("select count(*)::text as n from adm_tenants where name like 'Demo Tenant %'")).toBe(2);
    expect(await n("select count(*)::text as n from adm_agreements where agreement_no like 'DEMO-AGR-%'")).toBe(3);
    expect(await n("select count(*)::text as n from adm_meter_readings r join adm_agreements a on a.id = r.agreement_id where a.agreement_no like 'DEMO-AGR-%'")).toBe(3);
    expect(await n("select count(*)::text as n from adm_rent_bills r join adm_agreements a on a.id = r.agreement_id where a.agreement_no like 'DEMO-AGR-%'")).toBe(2);
    expect(await n("select count(*)::text as n from adm_expense_heads where name in ('Demo Repairs', 'Demo Cleaning material', 'Demo Common electricity')")).toBe(3);
    expect(await n("select count(*)::text as n from adm_expenses where narration like 'Demo expense %'")).toBe(5);
    expect(await n("select count(*)::text as n from adm_bill_services where name in ('Demo Housekeeping', 'Demo Security')")).toBe(2);
    expect(await n("select count(*)::text as n from adm_vendor_bills where bill_no like 'DEMO-%'")).toBe(3);
    expect(await count("adm_request_lists")).toBeGreaterThanOrEqual(7); // the five starting categories and two demo places
    const states = (await db.execute<{ status: string }>(sql`select status from adm_requests where title like 'Demo request:%' order by status`)).rows.map((r) => r.status);
    expect(states).toEqual(["CANCELLED", "DONE", "IN_PROGRESS", "OPEN"]);
    const names = (await db.execute<{ n: string }>(sql`select name as n from adm_spaces union all select name from adm_tenants union all select name from adm_expense_heads union all select name from adm_bill_services order by 1`)).rows.map((r) => r.n);
    expect(names.every((n) => n.startsWith("Demo "))).toBe(true);
    const titles = (await db.execute<{ t: string }>(sql`select title as t from adm_requests`)).rows.map((r) => r.t);
    expect(titles.every((t) => t.startsWith("Demo "))).toBe(true);
    // The requests are inserted straight, so no bell notice went to anyone about them.
    expect(await count("hr_notifications")).toBeGreaterThanOrEqual(0);
    const raisedNotices = (await db.execute<{ n: string }>(sql`select count(*)::text as n from hr_notifications where dedupe_key like 'admin:request-%'`)).rows[0].n;
    expect(Number(raisedNotices)).toBe(0);
  }, 60_000);

  it("the Dashboard demo made its six figures (every reason says they are made up) and linked one paid advice, so Purchase spend shows something", async () => {
    const figs = await db.select().from(dashFigures);
    expect(figs).toHaveLength(6);
    expect(figs.every((f) => f.narration.startsWith("Demo figure"))).toBe(true);
    expect(await count("dash_history")).toBe(6);
    expect(await count("pur_payment_links")).toBe(1);
    const [link] = await db.select().from(purPaymentLinks);
    const [adv] = await db.select({ paid: pa.paRequests.paymentDoneAt }).from(pa.paRequests).where(sql`${pa.paRequests.id} = ${link.paymentRequestId}`);
    expect(adv.paid).not.toBeNull();
  }, 60_000);

  it("the Invoicing demo made its orders, invoices, payments, a credit note and an email, and the dues are aged as planned", async () => {
    expect(await count("sales_orders")).toBe(7);
    expect(await count("invoice_docs")).toBe(10); // 5 tax invoices (one a draft), a proforma, a credit note, a debit note draft, and the Admin demo's two rent bill drafts
    expect((await db.select({ r: s.payments.reference }).from(s.payments)).filter((p) => /^DEMO-U(TR|PI)-/.test(p.r ?? "")).length).toBe(3); // the Orders demo has payments of its own
    expect(await count("invoice_outbox")).toBe(1);
    const dues = await listDues(db);
    expect(dues.map((d) => d.number)).toHaveLength(3); // the paid one and the drafts are not owed
    const a = ageing(dues, todayInIndia());
    expect(a.totals.NOT_DUE).toBeGreaterThan(0); // the invoice dated 5 days ago
    expect(a.totals.D0_30).toBeGreaterThan(0); // the one 15 days late
    expect(a.totals.D61_90).toBeGreaterThan(0); // the one 70 days late
    expect(a.totals.D31_60 + a.totals.OVER_90).toBe(0);
    const [late] = dues.filter((d) => d.dueDate === addDays(todayInIndia(), -15));
    expect(late.creditPaise).toBeGreaterThan(0);
    expect(late.tdsPaise).toBe(50_000);
    const rules = await db.select().from(s.invoiceNumberRules);
    expect(rules.every((r) => !!r.pattern.trim())).toBe(true);
    // Nothing real: every demo email ends in .example.
    const mails = await db.select({ to: s.invoiceOutbox.toEmail }).from(s.invoiceOutbox);
    expect(mails.every((m) => m.to.endsWith(".example"))).toBe(true);
  }, 120_000);

  it("run again (top-up): nothing is added and not one row of any table changes, even beside rows that are not the demo's", async () => {
    // Things a real user made, which the loaders must leave exactly as they are.
    const [co] = await db.insert(s.crmCompanies).values({ name: "Zeta Test Works", addressLine1: "9 Real Road", stateCode: "27", gstin: "27AAAAA0000A1Z5", gstRegistered: true }).returning();
    await db.update(s.settings).set({ quoteIsoLine: "Our own line", quoteWebsite: "" }).where(sql`${s.settings.id} = 1`);
    loaded = await fingerprint(db);
    const lines: string[] = [];
    const run = await loadModuleDemos(db, TEST_DB_URL, (m) => lines.push(m), {});
    const after = await fingerprint(db);
    // The one allowed difference: the empty website setting is filled (an empty setting is filled, a setting with a value never is).
    expect(changedTables(loaded, after)).toEqual(["settings"]);
    const [set] = await db.select().from(s.settings).where(sql`${s.settings.id} = 1`);
    expect(set.quoteWebsite).toBe("www.institute.example");
    expect(set.quoteIsoLine).toBe("Our own line");
    expect(run.counts.added).toBe(1); // the one setting group, nothing else
    expect(notHrSkips(lines)).toEqual([]);
    const [same] = await db.select().from(s.crmCompanies).where(sql`${s.crmCompanies.id} = ${co.id}`);
    expect(same).toEqual(co);
    loaded = after;
    // And once more: now nothing at all changes.
    const again = await loadModuleDemos(db, TEST_DB_URL, quiet, {});
    expect(again.counts.added).toBe(0);
    expect(await fingerprint(db)).toEqual(loaded);
  }, 300_000);

  it("every demo customer carries exactly one price type, MSME or OEM, so a demo quotation can pick its list rate (Issue #113)", async () => {
    const rows = await db
      .select({ company: s.crmCompanies.name, type: s.crmCustomerTypes.name })
      .from(s.crmCompanies)
      .leftJoin(s.crmCompanyTypes, sql`${s.crmCompanyTypes.companyId} = ${s.crmCompanies.id}`)
      .leftJoin(s.crmCustomerTypes, sql`${s.crmCustomerTypes.id} = ${s.crmCompanyTypes.typeId}`)
      .where(sql`${s.crmCompanies.deletedAt} is null and ${s.crmCompanies.name} <> 'Zeta Test Works' and ${s.crmCompanies.name} not like 'Demo Tenant %'`); // Zeta is a customer a person made, not the demo's; the demo tenants are Admin's rent customers, not quotation customers
    const byCompany = new Map<string, string[]>();
    for (const r of rows) byCompany.set(r.company, [...(byCompany.get(r.company) ?? []), ...(r.type ? [r.type] : [])]);
    expect(byCompany.size).toBeGreaterThanOrEqual(10);
    for (const [name, types] of byCompany) expect(rateKindOf(types, name), name).toMatchObject({ problem: "" });
    // Both kinds are there, so the demo shows both rates.
    expect(new Set([...byCompany].map(([n, t]) => rateKindOf(t, n).kind))).toEqual(new Set(["MSME", "OEM"]));
  });

  it("a dry run on the loaded database finds nothing to add and writes nothing", async () => {
    const run = await loadModuleDemos(roDb, TEST_DB_URL, quiet, { dryRun: true });
    expect(run.counts.wouldAdd).toBe(0);
    expect(await fingerprint(db)).toEqual(loaded);
  }, 120_000);

  it("a running number is never lowered: the sample requests come back above the counter", async () => {
    await db.delete(apr.aprApprovalEvents);
    await db.delete(apr.aprRequests);
    await db.execute(sql`update apr_counters set last_value = last_value + 50`);
    const before = new Map((await db.select().from(apr.aprCounters)).map((c) => [c.key, c.lastValue]));
    expect(before.size).toBeGreaterThan(0);
    const run = await loadModuleDemos(db, TEST_DB_URL, quiet, {});
    expect(run.counts.added).toBeGreaterThanOrEqual(6);
    for (const c of await db.select().from(apr.aprCounters)) expect(c.lastValue).toBeGreaterThan(before.get(c.key) ?? 0 - 1); // went up by the numbers used; never down
    const nos = (await db.select({ n: apr.aprRequests.requestNo }).from(apr.aprRequests)).map((r) => r.n).filter(Boolean) as string[];
    expect(new Set(nos).size).toBe(nos.length); // no number used twice
  }, 300_000);
});

describe.skipIf(skip)("the Quotations demo on a database whose enquiries are numbered with another prefix (what the shared Preview database has)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await coreWithUsers();
  }, 300_000);
  it("finds the enquiries by title, not by number, and adds its quotations instead of skipping", async () => {
    // The state the shared database is in: the CRM demo loaded earlier, with a different enquiry-number prefix, and no quotations, projects or
    // lab work yet. (Only the first loaders run here; the Quotations demo is what the second, top-up run adds.)
    const first = new DemoRun(db, quiet, { fresh: true });
    await ensureFoundation(db);
    await loadPaymentDeskDemo(db, quiet, first);
    await loadApprovalsLists(db, quiet, first);
    await loadCrm3Demo(db, quiet, first);
    await db.execute(sql`update leads set lead_no = replace(lead_no, 'DMC/EN', 'ACDRI/EN')`);
    const quotesBefore = await count("quotations");
    const companiesBefore = await count("crm_companies");
    const [lightsLead] = await db.select().from(s.leads).where(sql`${s.leads.title} = ${DEMO_LEAD_LIGHTS}`);

    await fillRentBillSettings();
    const lines: string[] = [];
    const run = await loadModuleDemos(db, TEST_DB_URL, (m) => lines.push(m), {});
    expect(notHrSkips(lines)).toEqual([]);
    expect(run.stateOf("quotes:quotation:lights")).toBe("added");
    expect(run.stateOf("quotes:quotation:western")).toBe("added");
    const invoicingCompanies = (await db.select({ n: s.crmCompanies.name }).from(s.crmCompanies)).filter((c) => c.n === "Demo Invoicing Works Pvt Ltd" || c.n === "Demo Gujarat Fabricators Pvt Ltd" || c.n.startsWith("Demo Tenant ")).length; // the Invoicing demo's own two and the Admin demo's two tenants, added in the same run
    expect((await count("crm_companies")) - invoicingCompanies).toBe(companiesBefore); // no second demo company
    const invoicingQuotes = (await db.select({ no: s.quotations.quoteNo }).from(s.quotations)).filter((q) => q.no.startsWith("DEMO/INV/")).length; // the Invoicing demo's own, added in the same run
    expect((await count("quotations")) - invoicingQuotes).toBe(quotesBefore + 2); // the Auto Lights quotation (revised once) and the Western Drive one
    expect((await db.select().from(s.quotations)).some((q) => q.leadId === lightsLead.id)).toBe(true); // on the enquiry found by its title
    expect(await count("quote_rates")).toBeGreaterThanOrEqual(3);
    // Applied twice: nothing more.
    const again = await loadModuleDemos(db, TEST_DB_URL, quiet, {});
    expect(again.counts.added).toBe(0);
  }, 300_000);
});
