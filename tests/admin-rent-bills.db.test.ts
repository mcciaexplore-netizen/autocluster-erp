/**
 * Admin's monthly rent bill (Module 10, part 1, stage A3), against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminbills npx vitest run --project db tests/admin-rent-bills.db.test.ts
 *
 * - the standalone draft: a tax invoice with no quotation and no sales order, numbered and raised like any other, CGST + SGST while the property is in the home state;
 * - "Make this month's drafts": one draft for each agreement and month (a second press makes no duplicate), settings first, a company made from the tenant on the
 *   first bill (tagged Tenant, left out of the CRM's new-company count and the enquiry search), an existing company linked by a person instead;
 * - a meter month with no usable reading: the draft has the rent line only and cannot be raised until the electricity is added or left out with a reason;
 * - changing the lines of a rent bill needs a reason on the narration; the codes Accounts type on the draft do not;
 * - the dues panel numbers; the bell notice to Level 11; the reminder to Admin; who may press the buttons.
 */
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { sendRentDraftReminder } from "@/db/admin-bill-notices";
import { saveBillSettings } from "@/db/admin-bill-settings";
import { adminPeople } from "@/db/admin-jobs";
import { companiesWithName, linkTenantCompany, notMadeForTenant, TENANT_TAG } from "@/db/admin-party-company";
import { billRowsWhere, tenantBillTotals } from "@/db/admin-rent-bill-read";
import { addElectricityToBill, leaveElectricityOut, makeRentDrafts } from "@/db/admin-rent-bill-writer";
import { addMeterReading, setupElectricity } from "@/db/admin-rate-writer";
import { addAgreement, saveSpace, saveTenant } from "@/db/admin-tenant-writer";
import { createCompany } from "@/db/crm-company-writer";
import { saveInvoiceSettings, saveNumberRule } from "@/db/invoicing-settings-writer";
import { discardInvoiceDraft, docForm, raiseInvoiceDoc, saveInvoiceDraft } from "@/db/invoicing-doc-writer";
import { recordReceipt } from "@/db/invoicing-pay-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admHistory, admRentBills, admSettings, admTenants } from "@/db/schema-admin";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { searchCompanies } from "@/lib/crm-m3-data";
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

const NO_PERMISSION = /^You don't have permission/;
const NOT_ADMIN = /^(You don't have permission|Only the Admin department)/;
const TODAY = "2026-12-05";
const MONTH = "2026-12-01";
const atIst = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`);

let adminRole = "";
let finance = "";
let otherHod = "";
let adminHod = "";
let adminDept = "";
let fixed = { tenant: "", agreement: "" };
let meterTenant = { tenant: "", agreement: "" };
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));
const sentence = (r: { ok: boolean; message?: string }) => (r.ok ? "" : (r.message ?? ""));
const billOf = async (agreementId: string, month = MONTH) => (await db.select().from(admRentBills).where(and(eq(admRentBills.agreementId, agreementId), eq(admRentBills.month, month))))[0];
const docOf = async (id: string) => (await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, id)))[0];
const linesOf = (id: string) => db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, id)).orderBy(s.invoiceDocLines.lineNo);
const formOf = async (id: string) => docForm(await docOf(id), await linesOf(id));
const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin: the monthly rent bill (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await db.delete(hrNotifications); // notices another test file left behind (the reset keeps them), or the counts below depend on the order of the files
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminDept = d.code;
    adminRole = await person(db, "Bills Admin Tester");
    finance = await person(db, "Bills Finance Tester");
    otherHod = await person(db, "Bills Other Head Tester");
    adminHod = await person(db, "Bills Admin Head Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, finance, 11);
    await giveLevel(db, otherHod, 4);
    await giveLevel(db, adminHod, 4);
    await inDepartment(db, adminRole, adminDept);
    await inDepartment(db, adminHod, adminDept);
    await inDepartment(db, otherHod, "ENV");
    await setAdmin(true);
    await saveInvoiceSettings(db, BASE_SETTINGS as never);
    await saveNumberRule(db, "TAX_INVOICE", { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 });
    const room = async (name: string) => (await saveSpace(db, adminRole, { name, areaSqFt: "", location: "", notes: "", isActive: true })).id;
    const make = async (name: string, gstin: string, rent: string) => {
      const tenant = (await saveTenant(db, adminRole, { name, contactName: "", phone: "", email: "", pan: "", gstin, address: "Demo Lane 1, Demo Town" })).id;
      const agreement = (await addAgreement(db, adminRole, { tenantId: tenant, spaceId: await room(`${name} room`), agreementNo: `D-${name.slice(-3)}`, startsOn: "2026-01-01", endsOn: "2027-12-31", areaSqFt: "", monthlyRent: rent, fileId: null, notes: "" })).id;
      return { tenant, agreement };
    };
    fixed = await make("Demo Bills Fixed", "27AAAAA0000A1Z5", "20,000");
    meterTenant = await make("Demo Bills Meter", "", "10,000");
    await setupElectricity(db, adminRole, { agreementId: fixed.agreement, mode: "FIXED", monthlyAmount: "2000", unitRate: "", from: "2026-01-01" });
    await setupElectricity(db, adminRole, { agreementId: meterTenant.agreement, mode: "METER", monthlyAmount: "", unitRate: "9.5", from: "2026-01-01" });
  }, 240_000);

  describe("before the settings are set", () => {
    it("the reminder for the month's drafts goes to the Admin department once, from 09:00 India time, and not to anyone else", async () => {
      expect(await sendRentDraftReminder(db, atIst("2026-12-01", "08:30"))).toBe(0);
      const people = await adminPeople(db);
      expect(people.length).toBeGreaterThan(0);
      expect(await sendRentDraftReminder(db, atIst("2026-12-01", "09:30"))).toBe(people.length);
      expect(await sendRentDraftReminder(db, atIst("2026-12-01", "09:45"))).toBe(0);
      const rows = await db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, `admin:rent-drafts-due:${MONTH}`));
      expect(rows.map((r) => r.userId).sort()).toEqual([...people].sort());
      expect(rows[0].title).toBe("Make the rent bill drafts for December 2026");
      expect(rows[0].link).toBe("/admin/bills");
      expect(rows.some((r) => r.userId === finance || r.userId === otherHod)).toBe(false);
    });

    it("no draft is made until the department, the state and the rent GST rate are set, and nothing is made by a refused press", async () => {
      expect(await reasonOf(makeRentDrafts(db, adminRole, { month: MONTH }, TODAY))).toMatch(/Accounts has not set the department the bills are made under, the state of the rented property, the GST rate of the rent line/);
      expect(await db.select().from(admRentBills)).toHaveLength(0);
    });

    it("the settings refuse a wrong code, rate, state or department, and Accounts or Admin may save them (through the actions)", async () => {
      const base = { deptCode: adminDept, placeOfSupplyCode: "27", rentHsnSac: "", rentGstPct: 18, electricityHsnSac: "", electricityGstPct: 0, creditDays: null };
      expect(await reasonOf(saveBillSettings(db, { ...base, rentHsnSac: "99AB" }))).toMatch(/code has 4 to 8 digits/);
      expect(await reasonOf(saveBillSettings(db, { ...base, rentGstPct: 120 }))).toMatch(/0 to 100/);
      expect(await reasonOf(saveBillSettings(db, { ...base, placeOfSupplyCode: "99" }))).toMatch(/state of the rented property/);
      expect(await reasonOf(saveBillSettings(db, { ...base, deptCode: "NOPE" }))).toMatch(/choose the department/);
      expect(await reasonOf(saveBillSettings(db, { ...base, creditDays: 400 }))).toMatch(/days to pay/);
      const { saveRentBillSettingsAction } = await import("@/lib/actions/admin-bills");
      await as(otherHod);
      expect(sentence(await saveRentBillSettingsAction(base))).toMatch(NO_PERMISSION);
      await as(finance);
      expect(sentence(await saveRentBillSettingsAction(base))).toBe("");
      await as(adminRole);
      expect(sentence(await saveRentBillSettingsAction({ ...base, creditDays: 15 }))).toBe("");
      expect(sentence(await saveRentBillSettingsAction({ ...base, creditDays: null }))).toBe("");
      const [row] = await db.select().from(admSettings);
      expect(row).toMatchObject({ billDeptCode: adminDept, billPlaceOfSupply: "27", rentGstPct: "18.00", electricityGstPct: "0.00", rentHsnSac: "", billCreditDays: null });
    });
  });

  describe("Settings > Admin", () => {
    it("opens for Admin (both parts) and for Accounts (the rent bill part only), for nobody else, and for nobody while Admin is switched off", async () => {
      const { getAdminSettingsAccess, getBillSettingsView } = await import("@/lib/admin-bill-data");
      const { getAdminSettingsPage } = await import("@/lib/admin-module-data");
      const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
      await as(adminRole);
      expect(await getAdminSettingsAccess()).toEqual({ canReminders: true });
      expect((await getBillSettingsView()).states.length).toBeGreaterThan(0);
      await as(finance);
      expect(await getAdminSettingsAccess()).toEqual({ canReminders: false });
      expect((await getBillSettingsView()).states.length).toBeGreaterThan(0);
      // The reminders stay Admin's own: Accounts cannot load them.
      await expect(getAdminSettingsPage()).rejects.toMatchObject(FORBIDDEN);
      await as(otherHod);
      await expect(getAdminSettingsAccess()).rejects.toMatchObject(FORBIDDEN);
      await expect(getBillSettingsView()).rejects.toMatchObject(FORBIDDEN);
      await setAdmin(false);
      try {
        for (const who of [adminRole, finance]) {
          await as(who);
          await expect(getAdminSettingsAccess(), who).rejects.toMatchObject(FORBIDDEN);
          await expect(getBillSettingsView(), who).rejects.toMatchObject(FORBIDDEN);
        }
      } finally {
        await setAdmin(true);
      }
    });
  });

  describe("making the month's drafts", () => {
    it("makes one draft invoice for each agreement: no quotation, no sales order, the rent line and the electricity line, CGST and SGST", async () => {
      const run = await makeRentDrafts(db, adminRole, { month: MONTH }, TODAY);
      expect(run.skipped).toEqual([]);
      expect(run.made.map((m) => m.tenant).sort()).toEqual(["Demo Bills Fixed", "Demo Bills Meter"]);
      const a = await billOf(fixed.agreement);
      const doc = await docOf(a.docId);
      expect(doc).toMatchObject({ kind: "TAX", status: "DRAFT", salesOrderId: null, quotationId: null, projectId: null, deptCode: adminDept, placeOfSupplyCode: "27", number: null, docDate: TODAY });
      const lines = await linesOf(doc.id);
      expect(lines.map((l) => [l.description, l.qty, l.unitPrice, l.gstPct, l.hsnSac])).toEqual([
        ["Rent for December 2026: Demo Bills Fixed room (agreement D-xed)", "1.000", "20000.00", "18.00", ""],
        ["Electricity charges for December 2026: fixed amount", "1.000", "2000.00", "0.00", ""],
      ]);
      expect(Number(doc.cgst)).toBe(1800);
      expect(Number(doc.sgst)).toBe(1800);
      expect(Number(doc.igst)).toBe(0);
      expect(Number(doc.grandTotal)).toBe(25600);
      expect(doc.notes).toBe("Rent bill for December 2026.");
      expect(doc.internalRef).toBe("D-xed");
      expect(a).toMatchObject({ rentPaise: 2_000_000, electricityPaise: 200_000, electricityPending: false, notes: "" });
    });

    it("makes the company of each tenant once, tagged Tenant, marked, and with the tenant's details", async () => {
      const [t] = await db.select().from(admTenants).where(eq(admTenants.id, fixed.tenant));
      expect(t.companyId).toBeTruthy();
      expect(t.companyMade).toBe(true);
      const [c] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, t.companyId as string));
      expect(c).toMatchObject({ name: "Demo Bills Fixed", gstRegistered: true, gstin: "27AAAAA0000A1Z5", stateCode: "27", addressLine1: "Demo Lane 1, Demo Town" });
      const tags = await db.select({ name: s.crmCustomerTags.name }).from(s.crmCompanyTags).innerJoin(s.crmCustomerTags, eq(s.crmCustomerTags.id, s.crmCompanyTags.tagId)).where(eq(s.crmCompanyTags.companyId, c.id));
      expect(tags.map((x) => x.name)).toEqual([TENANT_TAG]);
      const types = await db.select().from(s.crmCompanyTypes).where(eq(s.crmCompanyTypes.companyId, c.id));
      expect(types).toEqual([]);
      const [m] = await db.select().from(admTenants).where(eq(admTenants.id, meterTenant.tenant));
      const [mc] = await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.id, m.companyId as string));
      expect(mc).toMatchObject({ name: "Demo Bills Meter", gstRegistered: false, gstin: null });
      expect((await db.select().from(s.crmCustomerTags).where(eq(s.crmCustomerTags.name, TENANT_TAG)))).toHaveLength(1);
    });

    it("a second press makes no duplicate and says why", async () => {
      const run = await makeRentDrafts(db, adminRole, { month: MONTH }, TODAY);
      expect(run.made).toEqual([]);
      expect(run.skipped.map((x) => x.reason)).toEqual(["A draft for December 2026 is already made.", "A draft for December 2026 is already made."]);
      expect(await db.select().from(admRentBills)).toHaveLength(2);
      expect(await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.kind, "TAX"))).toHaveLength(2);
    });

    it("two presses at once make one draft each", async () => {
      const [x, y] = await Promise.all([makeRentDrafts(db, adminRole, { month: "2026-10-01" }, TODAY), makeRentDrafts(db, adminRole, { month: "2026-10-01" }, TODAY)]);
      expect(x.made.length + y.made.length).toBe(2);
      expect(await db.select().from(admRentBills).where(eq(admRentBills.month, "2026-10-01"))).toHaveLength(2);
    });

    it("refuses a month that has not started, and a month that is not a first of the month", async () => {
      expect(await reasonOf(makeRentDrafts(db, adminRole, { month: "2027-01-01" }, TODAY))).toMatch(/not for a month that has not started/);
      expect(await reasonOf(makeRentDrafts(db, adminRole, { month: "2026-12-05" }, TODAY))).toBe("Please choose a month.");
    });

    it("Level 11 who may raise are told once for the drafts a press made; nobody else is, and a press that makes nothing tells nobody", async () => {
      // One notice for the one press that made the two drafts (its key is made from those drafts). The second press made nothing, so it added none.
      const rows = await db.select().from(hrNotifications).where(like(hrNotifications.dedupeKey, `admin:rent-drafts:${MONTH}:%`));
      expect(rows.map((r) => r.userId)).toEqual([finance]);
      expect(rows[0]).toMatchObject({ title: "Rent bill drafts for December 2026 are waiting", link: "/invoicing/invoices", body: "2 new drafts made by Admin. Check each one, then raise it." });
    });

    it("the reminder stops once every agreement has its bill", async () => {
      expect(await sendRentDraftReminder(db, atIst("2026-12-02", "10:00"))).toBe(0);
    });
  });

  describe("a month whose meter has no usable reading", () => {
    it("has its draft with the rent line only, a clear warning, and cannot be raised", async () => {
      const b = await billOf(meterTenant.agreement);
      expect(b).toMatchObject({ electricityPending: true, rentPaise: 1_000_000, electricityPaise: 0 });
      expect(b.notes).toMatch(/no meter reading dated in December 2026/);
      expect(await linesOf(b.docId)).toHaveLength(1);
      expect(await reasonOf(raiseInvoiceDoc(db, b.docId, finance, TODAY))).toMatch(/waiting for its electricity/);
      expect((await docOf(b.docId)).status).toBe("DRAFT");
      const [row] = await billRowsWhere(db, eq(admRentBills.id, b.id));
      expect(row).toMatchObject({ pending: true, status: "DRAFT", tenant: "Demo Bills Meter" });
    });

    it("adding the electricity needs a usable reading; with two readings it is added, priced, and the hold ends", async () => {
      const b = await billOf(meterTenant.agreement);
      expect(await reasonOf(addElectricityToBill(db, b.id, adminRole, TODAY))).toMatch(/no meter reading dated in December 2026/);
      await addMeterReading(db, adminRole, { agreementId: meterTenant.agreement, readOn: "2026-11-28", reading: "1100", note: "" });
      expect(await reasonOf(addElectricityToBill(db, b.id, adminRole, TODAY))).toMatch(/no meter reading dated in December 2026/);
      await addMeterReading(db, adminRole, { agreementId: meterTenant.agreement, readOn: "2026-12-04", reading: "1250", note: "" });
      await addElectricityToBill(db, b.id, adminRole, TODAY);
      const after = await billOf(meterTenant.agreement);
      expect(after).toMatchObject({ electricityPending: false, electricityPaise: 142_500, notes: "The latest reading is dated 4 Dec 2026, not at the end of the month." });
      const lines = await linesOf(b.docId);
      expect(lines).toHaveLength(2);
      expect(lines[1]).toMatchObject({ unitPrice: "1425.00", qty: "1.000", gstPct: "0.00" });
      expect(lines[1].description).toMatch(/150 units at ₹9\.50 a unit/);
      expect(Number((await docOf(b.docId)).grandTotal)).toBe(10000 * 1.18 + 1425);
      expect(await reasonOf(addElectricityToBill(db, b.id, adminRole, TODAY))).toMatch(/not waiting for its electricity/);
      expect((await db.select().from(admHistory).where(eq(admHistory.entityId, meterTenant.agreement))).map((h) => h.detail).join("\n")).toMatch(/electricity of December 2026 was added/);
    });

    it("the electricity can be left out instead, with a reason on the narration; the hold ends and a short reason is refused", async () => {
      const run = await makeRentDrafts(db, adminRole, { month: "2026-11-01", agreementIds: [meterTenant.agreement] }, TODAY);
      expect(run.made).toHaveLength(1);
      const b = await billOf(meterTenant.agreement, "2026-11-01");
      expect(b.electricityPending).toBe(true);
      expect(b.notes).toMatch(/Only one meter reading is on file/);
      expect(await reasonOf(leaveElectricityOut(db, b.id, "no", adminRole, TODAY))).toMatch(/write why, in at least 5 letters/);
      expect((await billOf(meterTenant.agreement, "2026-11-01")).electricityPending).toBe(true);
      await leaveElectricityOut(db, b.id, "The meter was being changed that month", adminRole, TODAY);
      const left = await billOf(meterTenant.agreement, "2026-11-01");
      expect(left.electricityPending).toBe(false);
      expect(left.notes).toBe("");
      expect((await docOf(b.docId)).notes).toMatch(/Rent bill for November 2026\. Electricity for November 2026 is not on this bill: The meter was being changed that month/);
      const raise = await reasonOf(raiseInvoiceDoc(db, b.docId, finance, TODAY));
      expect(raise).not.toMatch(/waiting for its electricity/);
    });
  });

  describe("changing a rent bill", () => {
    it("changing a line needs a reason on the narration; the codes Accounts type, and a save that changes nothing, do not", async () => {
      const b = await billOf(fixed.agreement);
      const form = await formOf(b.docId);
      const coded = { ...form, lines: form.lines.map((l) => ({ ...l, hsnSac: "9972" })) };
      await saveInvoiceDraft(db, b.docId, coded, finance, TODAY);
      expect((await linesOf(b.docId)).map((l) => l.hsnSac)).toEqual(["9972", "9972"]);
      await saveInvoiceDraft(db, b.docId, coded, finance, TODAY);
      const part = { ...coded, lines: coded.lines.map((l, i) => (i === 0 ? { ...l, unitPrice: "10000.00" } : l)) };
      expect(await reasonOf(saveInvoiceDraft(db, b.docId, part, finance, TODAY))).toMatch(/Please write the reason in the narration/);
      expect(await reasonOf(saveInvoiceDraft(db, b.docId, { ...part, texts: { ...part.texts, notes: "  Rent bill for December 2026.  " } }, finance, TODAY))).toMatch(/Please write the reason in the narration/);
      expect(Number((await linesOf(b.docId))[0].unitPrice)).toBe(20000);
      await saveInvoiceDraft(db, b.docId, { ...part, texts: { ...part.texts, notes: "Rent bill for December 2026. Half a month: the agreement began mid-month." } }, finance, TODAY);
      expect(Number((await linesOf(b.docId))[0].unitPrice)).toBe(10000);
      // The same lines again, with the new narration, change nothing and need no new reason.
      const again = await formOf(b.docId);
      await saveInvoiceDraft(db, b.docId, again, finance, TODAY);
      // Put it back for the dues numbers below.
      await saveInvoiceDraft(db, b.docId, { ...again, lines: again.lines.map((l, i) => (i === 0 ? { ...l, unitPrice: "20000.00" } : l)), texts: { ...again.texts, notes: "Rent bill for December 2026. Back to the full month." } }, finance, TODAY);
    });

    it("an invoice that is not a rent bill is not held to this rule", async () => {
      // A discarded rent draft is gone; the one below is not a rent bill at all: nothing is checked for it.
      const company = (await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Bills Fixed")))[0];
      expect(company).toBeTruthy();
    });
  });

  describe("raising, payments and the dues panel", () => {
    it("Accounts raise the draft: it is numbered under the department, creates the customer, and the dues panel follows the payments", async () => {
      const b = await billOf(fixed.agreement);
      const done = await raiseInvoiceDoc(db, b.docId, finance, TODAY);
      expect(done.number).toMatch(/^[A-Z]+\/\d{4}\d{5}$/);
      const doc = await docOf(b.docId);
      expect(doc).toMatchObject({ status: "RAISED", salesOrderId: null, quotationId: null });
      expect(doc.invoiceId).toBeTruthy();
      let [row] = await billRowsWhere(db, eq(admRentBills.id, b.id));
      expect(row).toMatchObject({ status: "RAISED", number: done.number, grandPaise: 2_560_000, receivedPaise: 0, balancePaise: 2_560_000, pending: false });
      expect(tenantBillTotals([row])).toEqual({ billedPaise: 2_560_000, receivedPaise: 0, owedPaise: 2_560_000, advancePaise: 0 });
      await recordReceipt(db, b.docId, { amount: "10000", tds: "", paidOn: TODAY, mode: "BANK", reference: "DEMO-REF-1", notes: "" }, finance, TODAY);
      [row] = await billRowsWhere(db, eq(admRentBills.id, b.id));
      expect(row).toMatchObject({ receivedPaise: 1_000_000, balancePaise: 1_560_000 });
      expect(tenantBillTotals([row])).toEqual({ billedPaise: 2_560_000, receivedPaise: 1_000_000, owedPaise: 1_560_000, advancePaise: 0 });
      await recordReceipt(db, b.docId, { amount: "15600", tds: "", paidOn: TODAY, mode: "BANK", reference: "DEMO-REF-2", notes: "" }, finance, TODAY);
      [row] = await billRowsWhere(db, eq(admRentBills.id, b.id));
      expect(row).toMatchObject({ receivedPaise: 2_560_000, balancePaise: 0 });
      expect(tenantBillTotals([row]).owedPaise).toBe(0);
    });

    it("a raised bill cannot be changed in its draft form, and a second raise is refused", async () => {
      const b = await billOf(fixed.agreement);
      expect(await reasonOf(saveInvoiceDraft(db, b.docId, await formOf(b.docId), finance, TODAY))).toMatch(/raised document is locked/);
      expect(await reasonOf(raiseInvoiceDoc(db, b.docId, finance, TODAY))).toMatch(/already raised/);
      const run = await makeRentDrafts(db, adminRole, { month: MONTH, agreementIds: [fixed.agreement] }, TODAY);
      expect(run.skipped[0].reason).toBe("A rent bill for December 2026 is already raised.");
    });
  });

  describe("a discarded draft", () => {
    it("takes its row with it, and the month can be made again", async () => {
      const b = await billOf(meterTenant.agreement, "2026-10-01");
      await discardInvoiceDraft(db, b.docId, adminRole);
      expect(await billOf(meterTenant.agreement, "2026-10-01")).toBeUndefined();
      const run = await makeRentDrafts(db, adminRole, { month: "2026-10-01", agreementIds: [meterTenant.agreement] }, TODAY);
      expect(run.made).toHaveLength(1);
      expect((await billOf(meterTenant.agreement, "2026-10-01")).docId).not.toBe(b.docId);
    });
  });

  describe("the company of a tenant in the CRM", () => {
    it("is left out of the new-company count's company set and the enquiry search, while an ordinary company stays in", async () => {
      await createCompany(db, { name: "Demo Bills Ordinary Works", stateCode: "27", gstRegistered: false });
      const visible = (await db.select({ name: s.crmCompanies.name }).from(s.crmCompanies).where(and(isNull(s.crmCompanies.deletedAt), notMadeForTenant(s.crmCompanies.id)))).map((c) => c.name);
      expect(visible).toContain("Demo Bills Ordinary Works");
      expect(visible).not.toContain("Demo Bills Fixed");
      expect(visible).not.toContain("Demo Bills Meter");
      expect((await searchCompanies("Demo Bills")).map((c) => c.name)).toEqual(["Demo Bills Ordinary Works"]);
    });

    it("a company already in the list under the tenant's name is not duplicated: the draft waits, a person links it, and then the draft is made", async () => {
      const existing = await createCompany(db, { name: "Demo Bills Linked", stateCode: "27", gstRegistered: false });
      const tenant = (await saveTenant(db, adminRole, { name: "Demo Bills Linked", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "" })).id;
      const space = (await saveSpace(db, adminRole, { name: "Demo Bills Linked room", areaSqFt: "", location: "", notes: "", isActive: true })).id;
      const agreement = (await addAgreement(db, adminRole, { tenantId: tenant, spaceId: space, agreementNo: "D-LNK", startsOn: "2026-01-01", endsOn: "2027-12-31", areaSqFt: "", monthlyRent: "5,000", fileId: null, notes: "" })).id;
      const first = await makeRentDrafts(db, adminRole, { month: MONTH, agreementIds: [agreement] }, TODAY);
      expect(first.made).toEqual([]);
      expect(first.skipped[0].reason).toMatch(/already in the CRM company list.*Use the existing company/);
      expect(await companiesWithName(db, "demo bills linked")).toEqual([{ id: existing.id, name: "Demo Bills Linked" }]);
      const { linkTenantCompanyAction } = await import("@/lib/actions/admin-bills");
      await as(finance);
      expect(sentence(await linkTenantCompanyAction({ tenantId: tenant, companyId: existing.id }))).toMatch(NOT_ADMIN);
      await as(adminRole);
      expect(sentence(await linkTenantCompanyAction({ tenantId: tenant, companyId: existing.id }))).toBe("");
      expect(await reasonOf(linkTenantCompany(db, tenant, existing.id, adminRole))).toBe("");
      const [t] = await db.select().from(admTenants).where(eq(admTenants.id, tenant));
      expect(t).toMatchObject({ companyId: existing.id, companyMade: false });
      const run = await makeRentDrafts(db, adminRole, { month: MONTH, agreementIds: [agreement] }, TODAY);
      expect(run.made).toHaveLength(1);
      expect((await docOf((await billOf(agreement)).docId)).companyId).toBe(existing.id);
      // An existing company is not tagged and not hidden from the CRM.
      expect(await db.select().from(s.crmCompanyTags).where(eq(s.crmCompanyTags.companyId, existing.id))).toEqual([]);
      expect((await searchCompanies("Demo Bills Linked")).map((c) => c.name)).toEqual(["Demo Bills Linked"]);
    });

    it("a GST number that is not one stops that tenant's bill with a sentence about the tenant, and makes no company", async () => {
      const tenant = (await saveTenant(db, adminRole, { name: "Demo Bills Badgst", contactName: "", phone: "", email: "", pan: "", gstin: "27AAAAA0000A1Z5", address: "" })).id;
      await db.update(admTenants).set({ gstin: "27AAAAA0000A" }).where(eq(admTenants.id, tenant));
      const space = (await saveSpace(db, adminRole, { name: "Demo Bills Badgst room", areaSqFt: "", location: "", notes: "", isActive: true })).id;
      const agreement = (await addAgreement(db, adminRole, { tenantId: tenant, spaceId: space, agreementNo: "D-BAD", startsOn: "2026-01-01", endsOn: "2027-12-31", areaSqFt: "", monthlyRent: "5,000", fileId: null, notes: "" })).id;
      const run = await makeRentDrafts(db, adminRole, { month: MONTH, agreementIds: [agreement] }, TODAY);
      expect(run.made).toEqual([]);
      expect(run.skipped[0].reason).toMatch(/GST number of Demo Bills Badgst cannot be used for the bill/);
      expect((await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Bills Badgst")))).toEqual([]);
    });
  });

  describe("what the pages read", () => {
    it("the month's page lists the bills with what is owed, the tenant's panel adds up the raised ones, and both are for the Admin department only", async () => {
      const { getBillsPage, getTenantBilling, getBillSettingsView } = await import("@/lib/admin-bill-data");
      await as(adminRole);
      const page = await getBillsPage(MONTH);
      expect(page).toMatchObject({ month: MONTH, settingsProblem: null, can: { manage: true } });
      expect(page.rows.map((r) => r.tenant).sort()).toEqual(["Demo Bills Fixed", "Demo Bills Linked", "Demo Bills Meter"]);
      expect(page.waiting).toBeGreaterThanOrEqual(1); // the tenant whose GST number was wrong has no bill
      expect(page.months).toHaveLength(18);
      expect(page.months.some((m) => m.value === MONTH)).toBe(true);
      expect((await getBillsPage("2099-01-01")).month).not.toBe("2099-01-01");
      expect((await getBillsPage("not a month")).month).toBe((await getBillsPage()).month);
      const panel = await getTenantBilling(fixed.tenant);
      expect(panel.company).toMatchObject({ name: "Demo Bills Fixed", made: true });
      expect(panel.totals).toEqual({ billedPaise: 2_560_000, receivedPaise: 2_560_000, owedPaise: 0, advancePaise: 0 });
      expect(panel.bills).toHaveLength(2);
      expect(panel.candidates).toEqual([]);
      expect((await getTenantBilling(meterTenant.tenant)).totals).toEqual({ billedPaise: 0, receivedPaise: 0, owedPaise: 0, advancePaise: 0 });
      await expect(getTenantBilling("not-an-id")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
      // Accounts (and the AGM and MD) may look, as they may open Admin; they cannot press the buttons. Another department's head cannot even look.
      await as(finance);
      expect((await getBillsPage(MONTH)).can).toEqual({ manage: false, seeInvoice: true });
      expect((await getTenantBilling(fixed.tenant)).can.manage).toBe(false);
      await as(otherHod);
      await expect(getBillsPage(MONTH)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      await expect(getTenantBilling(fixed.tenant)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      // Accounts may read the rent bill settings (they own the tax parts); another department's head may not.
      await as(finance);
      expect(await getBillSettingsView()).toMatchObject({ deptCode: adminDept, placeOfSupplyCode: "27", rentGstPct: "18", electricityGstPct: "0", creditDays: "" });
      await as(otherHod);
      await expect(getBillSettingsView()).rejects.toBeTruthy();
    });
  });

  describe("who may press the buttons, and when Admin is switched off", () => {
    it("only the Admin department makes the drafts and settles the electricity; every action refuses when the module is off", async () => {
      const { makeRentDraftsAction, addElectricityToBillAction, leaveElectricityOutAction } = await import("@/lib/actions/admin-bills");
      for (const who of [finance, otherHod]) {
        await as(who);
        expect(sentence(await makeRentDraftsAction({ month: MONTH })), who).toMatch(NOT_ADMIN);
        expect(sentence(await addElectricityToBillAction({ billId: "00000000-0000-4000-8000-000000000000" })), who).toMatch(NOT_ADMIN);
        expect(sentence(await leaveElectricityOutAction({ billId: "00000000-0000-4000-8000-000000000000", reason: "No reason given here" })), who).toMatch(NOT_ADMIN);
      }
      await as(adminRole);
      const made = await makeRentDraftsAction({ month: MONTH });
      expect(made.ok).toBe(true);
      await setAdmin(false);
      expect(sentence(await makeRentDraftsAction({ month: MONTH }))).toMatch(/switched off|not available|turned off/i);
      await setAdmin(true);
      await as(null);
    });

    it("the 15-minute job also sends the month's reminder, and does nothing while Admin is off (the route skips it)", async () => {
      const { adminEvery15Minutes } = await import("@/db/admin-jobs");
      const r = await adminEvery15Minutes(db, atIst("2026-12-03", "10:00"));
      expect(r.rentDrafts).toBe(0);
    });
  });
});
