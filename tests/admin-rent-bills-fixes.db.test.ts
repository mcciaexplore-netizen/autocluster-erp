/**
 * Admin's monthly rent bill, the fixes after the retest of stage A3 (Issue #165), against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminfixes npx vitest run --project db tests/admin-rent-bills-fixes.db.test.ts
 *
 * - electricity: with two readings in a month the month's units run from the last reading of the month before to the last reading of the month, the months
 *   chain on the same reading, a tenant's first month takes the first reading on file as the opening (and says so), a raised bill never changes, and a draft
 *   that is not raised can be refreshed from the readings now on file;
 * - a GST number added to the tenant later: a company made from the tenant follows it, an existing company that was linked is never written to (the tenant
 *   page warns), a draft takes the company's number when it is refreshed or raised, a raised invoice never changes;
 * - an Ended tenant is billed for every month it ran, up to and including its end month, and for no month after;
 * - a tenant's company that was deleted is made again by the next bill.
 * Every name is a made-up "Demo ..."; the numbers are invented.
 */
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { agreementsWithoutBill, noticeRentDraftsWaiting, raisersAtAccounts } from "@/db/admin-bill-notices";
import { saveBillSettings } from "@/db/admin-bill-settings";
import { ensureTenantCompany, linkTenantCompany, TENANT_TAG } from "@/db/admin-party-company";
import { addMeterReading, setupElectricity } from "@/db/admin-rate-writer";
import { billRowsWhere } from "@/db/admin-rent-bill-read";
import { makeRentDrafts, refreshRentBill } from "@/db/admin-rent-bill-writer";
import { addAgreement, endAgreement, saveSpace, saveTenant, setTenantStatus, type TenantInput } from "@/db/admin-tenant-writer";
import { createCompany, deleteCompany } from "@/db/crm-company-writer";
import { discardInvoiceDraft, docForm, raiseInvoiceDoc, saveInvoiceDraft } from "@/db/invoicing-doc-writer";
import { raiseNote, saveNoteDraft, startNoteDraft } from "@/db/invoicing-note-writer";
import { saveInvoiceSettings, saveNumberRule } from "@/db/invoicing-settings-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { admHistory, admRentBills, admTenants } from "@/db/schema-admin";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { gstWarningOf } from "@/lib/admin-bill-data";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { BASE_SETTINGS } from "./invoicing-fixtures";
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

const TODAY = "2026-12-05";
const GST_A = "27AAAAA0000A1Z5";
const GST_B = "27AAAAA0000A2Z4";
const GST_OTHER_STATE = "29AAAAA0000A1Z5";
const NOT_ADMIN = /^(You don't have permission|Only the Admin department)/;

let adminRole = "";
let finance = "";
let otherHod = "";
let adminDept = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));
const sentence = (r: { ok: boolean; message?: string }) => (r.ok ? "" : (r.message ?? ""));
const billOf = async (agreementId: string, month: string) => (await db.select().from(admRentBills).where(and(eq(admRentBills.agreementId, agreementId), eq(admRentBills.month, month))))[0];
const docOf = async (id: string) => (await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, id)))[0];
const linesOf = (id: string) => db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, id)).orderBy(s.invoiceDocLines.lineNo);
const formOf = async (id: string) => docForm(await docOf(id), await linesOf(id));
const tenantRow = async (id: string) => (await db.select().from(admTenants).where(eq(admTenants.id, id)))[0];
const companyOf = async (tenantId: string) => (await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, (await tenantRow(tenantId)).companyId as string)))[0];
const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};
const tenantInput = (t: typeof admTenants.$inferSelect, over: Partial<TenantInput> = {}): TenantInput => ({ id: t.id, name: t.name, contactName: t.contactName, phone: t.phone, email: t.email, pan: t.pan, gstin: t.gstin, address: t.address, ...over });

/** A tenant with a space and an agreement; the electricity is set up when `meter` or `fixed` is given. */
async function make(name: string, o: { gstin?: string; rent?: string; starts?: string; ends?: string; meter?: string; fixed?: string } = {}) {
  const tenant = (await saveTenant(db, adminRole, { name, contactName: "", phone: "", email: "", pan: "", gstin: o.gstin ?? "", address: "Demo Lane 1, Demo Town" })).id;
  const space = (await saveSpace(db, adminRole, { name: `${name} room`, areaSqFt: "", location: "", notes: "", isActive: true })).id;
  const agreement = (await addAgreement(db, adminRole, { tenantId: tenant, spaceId: space, agreementNo: `F-${name.slice(-4)}`, startsOn: o.starts ?? "2026-09-01", endsOn: o.ends ?? "2027-12-31", areaSqFt: "", monthlyRent: o.rent ?? "10,000", fileId: null, notes: "" })).id;
  if (o.meter) await setupElectricity(db, adminRole, { agreementId: agreement, mode: "METER", monthlyAmount: "", unitRate: o.meter, from: o.starts ?? "2026-09-01" });
  if (o.fixed) await setupElectricity(db, adminRole, { agreementId: agreement, mode: "FIXED", monthlyAmount: o.fixed, unitRate: "", from: o.starts ?? "2026-09-01" });
  return { tenant, agreement };
}
const read = (agreementId: string, readOn: string, reading: string) => addMeterReading(db, adminRole, { agreementId, readOn, reading, note: "" });
const draftsFor = (agreementId: string, month: string) => makeRentDrafts(db, adminRole, { month, agreementIds: [agreementId] }, TODAY);

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin rent bills: the fixes after the A3 retest (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminDept = d.code;
    adminRole = await person(db, "Fixes Admin Tester");
    finance = await person(db, "Fixes Finance Tester");
    otherHod = await person(db, "Fixes Other Head Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, finance, 11);
    await giveLevel(db, otherHod, 4);
    await inDepartment(db, adminRole, adminDept);
    await inDepartment(db, otherHod, "ENV");
    await setAdmin(true);
    await saveInvoiceSettings(db, BASE_SETTINGS as never);
    await saveNumberRule(db, "TAX_INVOICE", { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 });
    await saveNumberRule(db, "CREDIT_NOTE", { prefix: "", pattern: "CN{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 });
    await saveBillSettings(db, { deptCode: adminDept, placeOfSupplyCode: "27", rentHsnSac: "99900001", rentGstPct: 18, electricityHsnSac: "99900002", electricityGstPct: 0, creditDays: null });
  }, 240_000);

  describe("electricity with several readings", () => {
    it("two readings in a month: the month runs from the last reading of the month before to the last of the month; the months add up to the whole stretch", async () => {
      const a = await make("Demo Fix Meter Chain", { meter: "10" });
      for (const [day, value] of [["2026-09-30", "1000"], ["2026-10-31", "1100"], ["2026-11-10", "1150"], ["2026-11-30", "1260"], ["2026-12-04", "1300"]] as const) await read(a.agreement, day, value);
      for (const month of ["2026-10-01", "2026-11-01", "2026-12-01"]) expect((await draftsFor(a.agreement, month)).made).toHaveLength(1);
      const electricity = async (month: string) => Number((await linesOf((await billOf(a.agreement, month)).docId))[1].unitPrice);
      // October 1100 - 1000, November 1260 - 1100 (not 1260 - 1150), December 1300 - 1260: ten rupees a unit.
      expect([await electricity("2026-10-01"), await electricity("2026-11-01"), await electricity("2026-12-01")]).toEqual([1000, 1600, 400]);
      expect((await billOf(a.agreement, "2026-11-01")).electricityPaise).toBe(160_000);
      const desc = (await linesOf((await billOf(a.agreement, "2026-11-01")).docId))[1].description;
      expect(desc).toMatch(/160 units .* \(meter 1100\.00 on 31 Oct 2026 to 1260\.00 on 30 Nov 2026\)/);
    });

    it("a tenant's first month has no earlier reading: the first reading on file is the opening, and the bill says so", async () => {
      const a = await make("Demo Fix Meter First", { meter: "10", starts: "2026-12-01" });
      await read(a.agreement, "2026-12-01", "500");
      await read(a.agreement, "2026-12-04", "540");
      const run = await draftsFor(a.agreement, "2026-12-01");
      expect(run.made).toHaveLength(1);
      const lines = await linesOf(run.made[0].docId);
      expect(Number(lines[1].unitPrice)).toBe(400);
      expect(lines[1].description).toMatch(/the first reading on file is the opening/);
      expect(run.made[0].warnings.join(" ")).toMatch(/is taken as the opening/);
    });

    it("a draft that is not raised is refreshed from the readings now on file, with a note on the narration; a raised bill never changes", async () => {
      const a = await make("Demo Fix Meter Refresh", { meter: "10", gstin: GST_A });
      await read(a.agreement, "2026-09-30", "1000");
      await read(a.agreement, "2026-10-15", "1040");
      const made = (await draftsFor(a.agreement, "2026-10-01")).made[0];
      expect(Number((await linesOf(made.docId))[1].unitPrice)).toBe(400);
      // The reading at the end of the month is added after the draft was made: the draft is stale until it is refreshed.
      await read(a.agreement, "2026-10-31", "1100");
      expect(Number((await linesOf(made.docId))[1].unitPrice)).toBe(400);
      const bill = await billOf(a.agreement, "2026-10-01");
      const done = await refreshRentBill(db, bill.id, adminRole, TODAY);
      expect(done.changes.join(" ")).toMatch(/electricity of October 2026 was worked out again from the meter readings/);
      expect(Number((await linesOf(made.docId))[1].unitPrice)).toBe(1000);
      expect((await billOf(a.agreement, "2026-10-01")).electricityPaise).toBe(100_000);
      expect((await docOf(made.docId)).notes).toMatch(/Refreshed on 5 Dec 2026: the electricity of October 2026 was worked out again/);
      // Nothing more to change: nothing is written.
      const again = await refreshRentBill(db, bill.id, adminRole, TODAY);
      expect(again.changes).toEqual([]);
      expect(again.kept.join(" ")).toMatch(/already what the meter readings give/);
      // Raised: it never changes, and Refresh says so.
      await raiseInvoiceDoc(db, made.docId, finance, TODAY);
      const before = (await linesOf(made.docId)).map((l) => [l.description, l.unitPrice]);
      await read(a.agreement, "2026-11-30", "1500");
      await draftsFor(a.agreement, "2026-11-01");
      expect((await linesOf(made.docId)).map((l) => [l.description, l.unitPrice])).toEqual(before);
      expect(await reasonOf(refreshRentBill(db, bill.id, adminRole, TODAY))).toMatch(/raised or cancelled.*never changes/);
    });

    it("an electricity line that was left out on purpose is not put back by Refresh", async () => {
      const a = await make("Demo Fix Meter Left Out", { meter: "10" });
      await read(a.agreement, "2026-09-30", "1000");
      const made = (await draftsFor(a.agreement, "2026-10-01")).made[0];
      expect(made.electricityPending).toBe(true);
      const { leaveElectricityOut } = await import("@/db/admin-rent-bill-writer");
      const bill = await billOf(a.agreement, "2026-10-01");
      await leaveElectricityOut(db, bill.id, "The meter was being changed, so no reading (demo).", adminRole, TODAY);
      await read(a.agreement, "2026-10-31", "1100");
      const r = await refreshRentBill(db, bill.id, adminRole, TODAY);
      expect(r.changes).toEqual([]);
      expect(r.kept.join(" ")).toMatch(/left out on purpose/);
      expect(await linesOf(made.docId)).toHaveLength(1);
    });

    it("only Admin may refresh a draft, and not while Admin is switched off", async () => {
      const { refreshRentBillAction } = await import("@/lib/actions/admin-bills");
      const a = await make("Demo Fix Meter Who", { fixed: "1000" });
      const bill = await billOf(a.agreement, "2026-10-01").then(async (b) => b ?? (await draftsFor(a.agreement, "2026-10-01"), await billOf(a.agreement, "2026-10-01")));
      for (const who of [finance, otherHod]) {
        await as(who);
        expect(sentence(await refreshRentBillAction({ billId: bill.id })), who).toMatch(NOT_ADMIN);
      }
      await as(adminRole);
      expect((await refreshRentBillAction({ billId: bill.id })).ok).toBe(true);
      await setAdmin(false);
      try {
        await as(adminRole);
        expect((await refreshRentBillAction({ billId: bill.id })).ok).toBe(false);
      } finally {
        await setAdmin(true);
      }
    });
  });

  describe("a GST number added to the tenant later", () => {
    it("a company made from the tenant follows it; a draft takes it when refreshed or raised; a raised invoice never changes", async () => {
      const a = await make("Demo Fix Gst Made");
      const m1 = (await draftsFor(a.agreement, "2026-10-01")).made[0];
      const m2 = (await draftsFor(a.agreement, "2026-11-01")).made[0];
      const t0 = await tenantRow(a.tenant);
      expect(t0.companyMade).toBe(true);
      expect(await companyOf(a.tenant)).toMatchObject({ gstin: null, gstRegistered: false });
      expect((await formOf(m1.docId)).billTo.gstin).toBe("");

      // The number is added to the tenant: the company made from it follows.
      await saveTenant(db, adminRole, tenantInput(t0, { gstin: GST_A }));
      expect(await companyOf(a.tenant)).toMatchObject({ gstin: GST_A, gstRegistered: true, stateCode: "27" });
      const history = await db.select().from(admHistory).where(and(eq(admHistory.entityId, a.tenant), eq(admHistory.action, "company updated")));
      expect(history).toHaveLength(1);
      // The drafts made before still carry the old (empty) number until they are refreshed or raised.
      expect((await formOf(m1.docId)).billTo.gstin).toBe("");

      // Refresh: the buyer's GST number, registration and state; nothing else on the draft; a note on the narration.
      const r1 = await refreshRentBill(db, (await billOf(a.agreement, "2026-10-01")).id, adminRole, TODAY);
      expect(r1.changes.join(" ")).toMatch(/buyer's GST number, registration and state were taken from the company/);
      const f1 = await formOf(m1.docId);
      expect(f1.billTo).toMatchObject({ gstin: GST_A, gstRegistered: true, stateCode: "27", name: "Demo Fix Gst Made" });
      expect(f1.shipTo.gstin).toBe(GST_A);
      expect(f1.texts.notes).toMatch(/Refreshed on 5 Dec 2026/);

      // Raised straight away, without Refresh: a registered buyer with the new number, not an "unregistered buyer".
      await raiseInvoiceDoc(db, m2.docId, finance, TODAY);
      expect((await formOf(m2.docId)).billTo.gstin).toBe(GST_A);
      expect((await docOf(m2.docId)).unregisteredBuyer).toBe(false);

      // A new draft starts with the current number.
      const m3 = (await draftsFor(a.agreement, "2026-12-01")).made[0];
      expect((await formOf(m3.docId)).billTo.gstin).toBe(GST_A);

      // The number changes again: the raised invoice stays as it was raised; a draft that is not raised follows when refreshed.
      await saveTenant(db, adminRole, tenantInput(await tenantRow(a.tenant), { gstin: GST_B }));
      expect((await formOf(m2.docId)).billTo.gstin).toBe(GST_A);
      await refreshRentBill(db, (await billOf(a.agreement, "2026-12-01")).id, adminRole, TODAY);
      expect((await formOf(m3.docId)).billTo.gstin).toBe(GST_B);

      // Cleared on the tenant: the company made from it is marked not registered, with no number.
      await saveTenant(db, adminRole, tenantInput(await tenantRow(a.tenant), { gstin: "" }));
      expect(await companyOf(a.tenant)).toMatchObject({ gstin: null, gstRegistered: false });
    });

    it("an existing company that was linked is never written to: the numbers are left as they are and the tenant page warns", async () => {
      const { getTenantBilling } = await import("@/lib/admin-bill-data");
      const company = await createCompany(db, { name: "Demo Fix Gst Linked", gstRegistered: true, gstin: GST_OTHER_STATE, stateCode: "29" });
      const a = await make("Demo Fix Gst Linked");
      await linkTenantCompany(db, a.tenant, company.id, adminRole);
      await saveTenant(db, adminRole, tenantInput(await tenantRow(a.tenant), { gstin: GST_A }));
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, company.id)))[0]).toMatchObject({ gstin: GST_OTHER_STATE, gstRegistered: true, stateCode: "29" });
      expect((await tenantRow(a.tenant)).companyMade).toBe(false);
      await as(adminRole);
      const view = await getTenantBilling(a.tenant);
      expect(view.gstWarning).toContain(GST_A);
      expect(view.gstWarning).toContain(GST_OTHER_STATE);
      expect(view.gstWarning).toMatch(/never changed from here/);
      // Bills carry the company's number.
      const made = (await draftsFor(a.agreement, "2026-10-01")).made[0];
      expect((await formOf(made.docId)).billTo.gstin).toBe(GST_OTHER_STATE);
    });

    it("the warning is said only when the tenant has a number and the company has another", () => {
      expect(gstWarningOf("", GST_A, true)).toBeNull();
      expect(gstWarningOf(GST_A, GST_A, false)).toBeNull();
      expect(gstWarningOf(` ${GST_A.toLowerCase()} `, GST_A, false)).toBeNull();
      expect(gstWarningOf(GST_A, "", true)).toMatch(/Save the tenant again to bring the company in line/);
      expect(gstWarningOf(GST_A, GST_B, false)).toMatch(/existing company/);
    });
  });

  describe("an Ended tenant", () => {
    it("is billed for every month it ran, up to and including its end month, and for none after; the waiting count and the reminder include it", async () => {
      const a = await make("Demo Fix Ended", { starts: "2026-08-01", ends: "2027-07-31", fixed: "500" });
      await endAgreement(db, adminRole, a.agreement, "2026-10-15", "Left early (demo)");
      await setTenantStatus(db, adminRole, a.tenant, "ENDED", "Left (demo)");
      expect((await tenantRow(a.tenant)).status).toBe("ENDED");
      // Before any bill: the end month still waits for its bill; the month after does not.
      expect((await agreementsWithoutBill(db, "2026-10-01")).map((x) => x.id)).toContain(a.agreement);
      expect((await agreementsWithoutBill(db, "2026-11-01")).map((x) => x.id)).not.toContain(a.agreement);
      // "Make this month's drafts" for the end month (no list of agreements: the button's own way) includes it.
      const oct = await makeRentDrafts(db, adminRole, { month: "2026-10-01" }, TODAY);
      expect(oct.made.map((m) => m.tenant)).toContain("Demo Fix Ended");
      const made = oct.made.find((m) => m.tenant === "Demo Fix Ended");
      expect(made?.warnings.join(" ")).toMatch(/agreement ends on 15 Oct 2026, so October 2026 is a part month/);
      // An earlier month it ran in can be picked and made too; the month after the end gets nothing, not even a message.
      const aug = await makeRentDrafts(db, adminRole, { month: "2026-08-01" }, TODAY);
      expect(aug.made.map((m) => m.tenant)).toContain("Demo Fix Ended");
      const nov = await makeRentDrafts(db, adminRole, { month: "2026-11-01" }, TODAY);
      expect([...nov.made, ...nov.skipped].map((m) => m.tenant)).not.toContain("Demo Fix Ended");
      expect(await billOf(a.agreement, "2026-11-01")).toBeUndefined();
      expect((await agreementsWithoutBill(db, "2026-10-01")).map((x) => x.id)).not.toContain(a.agreement);
    });
  });

  describe("the four smaller findings", () => {
    it("L1: a tenant with no GST number and no state can be raised: the tax follows the property's state (CGST and SGST), and the company's state is not written", async () => {
      const a = await make("Demo Fix No State", { fixed: "500" });
      const made = (await draftsFor(a.agreement, "2026-10-01")).made[0];
      expect(await companyOf(a.tenant)).toMatchObject({ gstin: null, gstRegistered: false, stateCode: null });
      const raised = await raiseInvoiceDoc(db, made.docId, finance, TODAY);
      expect(raised.number).toBeTruthy();
      const doc = await docOf(made.docId);
      expect(doc).toMatchObject({ status: "RAISED", unregisteredBuyer: true });
      expect(Number(doc.cgst)).toBeGreaterThan(0);
      expect(Number(doc.sgst)).toBe(Number(doc.cgst));
      expect(Number(doc.igst)).toBe(0);
      expect(doc.placeOfSupplyCode).toBe("27");
      // The company is left as it was: no state was written onto it.
      expect(await companyOf(a.tenant)).toMatchObject({ stateCode: null });
      // A credit note against that bill is raised the same way.
      const cn = await startNoteDraft(db, made.docId, "CREDIT", finance, TODAY);
      const form = await formOf(cn.id);
      await saveNoteDraft(db, cn.id, { ...form, texts: { ...form.texts, notes: "Rent reduced for a demo reason." }, lines: form.lines.map((l) => ({ ...l, qty: "0.100" })) }, finance, TODAY);
      expect((await raiseNote(db, cn.id, finance, TODAY)).number).toBeTruthy();
    });

    it("L2: the rent and electricity shown follow the draft's lines when Accounts change it, and the raised invoice", async () => {
      const a = await make("Demo Fix Amounts", { gstin: GST_A, fixed: "500", rent: "10,000" });
      const made = (await draftsFor(a.agreement, "2026-10-01")).made[0];
      const rowOf = async () => (await billRowsWhere(db, eq(admRentBills.agreementId, a.agreement)))[0];
      expect(await rowOf()).toMatchObject({ rentPaise: 1_000_000, electricityPaise: 50_000, otherPaise: 0 });
      // Accounts cut the rent to 5,000 (a part month), with the reason on the narration.
      const form = await formOf(made.docId);
      await saveInvoiceDraft(db, made.docId, { ...form, lines: form.lines.map((l, i) => (i === 0 ? { ...l, unitPrice: "5000.00" } : l)), texts: { ...form.texts, notes: `${form.texts.notes} Half a month, a demo reason.` } }, finance, TODAY);
      const changed = await rowOf();
      expect(changed).toMatchObject({ rentPaise: 500_000, electricityPaise: 50_000, otherPaise: 0 });
      expect(changed.grandPaise).toBe(640_000); // 5,000 + 500 + 18% of the rent
      // Another line on the bill is shown as such, not as rent or electricity.
      const again = await formOf(made.docId);
      await saveInvoiceDraft(db, made.docId, { ...again, lines: [...again.lines, { salesOrderLineId: null, description: "Demo late fee", hsnSac: "99900001", uom: "Nos", qty: "1.000", unitPrice: "100.00", discountPct: "0", gstPct: "18" }], texts: { ...again.texts, notes: `${again.texts.notes} A late fee, a demo reason.` } }, finance, TODAY);
      expect(await rowOf()).toMatchObject({ rentPaise: 500_000, electricityPaise: 50_000, otherPaise: 10_000 });
      // Raised: the invoice's own lines.
      await raiseInvoiceDoc(db, made.docId, finance, TODAY);
      expect(await rowOf()).toMatchObject({ status: "RAISED", rentPaise: 500_000, electricityPaise: 50_000, otherPaise: 10_000 });
    });

    it("L3: every press that makes a new draft tells Accounts, a discarded draft made again tells them again, and `told` counts only notices that went out", async () => {
      const a = await make("Demo Fix Notice", { gstin: GST_A, fixed: "500" });
      const month = "2026-10-01";
      const noticesOf = async () => (await db.select({ id: hrNotifications.id }).from(hrNotifications).where(and(eq(hrNotifications.userId, finance), like(hrNotifications.dedupeKey, `admin:rent-drafts:${month}:%`)))).length;
      const people = await raisersAtAccounts(db);
      expect(people).toContain(finance);
      const before = await noticesOf();
      const first = await draftsFor(a.agreement, month);
      expect(first.made).toHaveLength(1);
      expect(first.told).toBe(people.length);
      expect(await noticesOf()).toBe(before + 1);
      // Discarded, then made again: a new draft, a new notice.
      await discardInvoiceDraft(db, first.made[0].docId, finance);
      const second = await draftsFor(a.agreement, month);
      expect(second.made).toHaveLength(1);
      expect(second.made[0].docId).not.toBe(first.made[0].docId);
      expect(second.told).toBe(people.length);
      expect(await noticesOf()).toBe(before + 2);
      // A press that makes nothing new tells nobody and says nothing.
      const third = await draftsFor(a.agreement, month);
      expect(third.made).toEqual([]);
      expect(third.told).toBe(0);
      expect(await noticesOf()).toBe(before + 2);
      // The same drafts never tell twice: the count is of notices actually stored.
      expect(await noticeRentDraftsWaiting(db, month, [second.made[0].docId])).toBe(0);
      expect(await noticeRentDraftsWaiting(db, month, [])).toBe(0);
      expect(await noticesOf()).toBe(before + 2);
    });
  });

  describe("a tenant's company that was deleted", () => {
    it("a company removed from the database (the tenant's link goes empty, the made flag stays): the next bill makes a company again and does not fail", async () => {
      const a = await make("Demo Fix Gone Hard");
      const first = await db.transaction((tx) => ensureTenantCompany(tx, a.tenant, TENANT_TAG, adminRole));
      expect(await tenantRow(a.tenant)).toMatchObject({ companyId: first.id, companyMade: true });
      await db.delete(s.crmCompanies).where(eq(s.crmCompanies.id, first.id));
      expect(await tenantRow(a.tenant)).toMatchObject({ companyId: null, companyMade: true });
      const run = await draftsFor(a.agreement, "2026-10-01");
      expect(run.skipped).toEqual([]);
      expect(run.made).toHaveLength(1);
      const now = await tenantRow(a.tenant);
      expect(now.companyMade).toBe(true);
      expect(now.companyId).not.toBeNull();
      expect(now.companyId).not.toBe(first.id);
      expect((await docOf(run.made[0].docId)).companyId).toBe(now.companyId);
    });

    it("a company removed in the CRM (it is kept but marked removed): the next bill makes a company again, with the same name, and does not fail", async () => {
      const a = await make("Demo Fix Gone Soft");
      const made1 = (await draftsFor(a.agreement, "2026-10-01")).made[0];
      const first = await companyOf(a.tenant);
      await deleteCompany(db, first.id, "Removed for the test (demo)");
      const run = await draftsFor(a.agreement, "2026-11-01");
      expect(run.skipped).toEqual([]);
      expect(run.made).toHaveLength(1);
      const now = await tenantRow(a.tenant);
      expect(now.companyMade).toBe(true);
      expect(now.companyId).not.toBe(first.id);
      const fresh = (await db.select().from(s.crmCompanies).where(and(eq(s.crmCompanies.id, now.companyId as string), isNull(s.crmCompanies.deletedAt))))[0];
      expect(fresh.name).toBe("Demo Fix Gone Soft");
      expect((await docOf(run.made[0].docId)).companyId).toBe(fresh.id);
      // The first bill stays with the company it was made out to.
      expect((await docOf(made1.docId)).companyId).toBe(first.id);
    });
  });
});
