/**
 * Admin's register of housekeeping and security bills (Module 10, part 1, stage A5) against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminvb npx vitest run --project db tests/admin-vendor-bills.db.test.ts
 *
 * - the services: new names only, never deleted, switched off instead;
 * - a bill: a vendor from Purchase's list (an active one), a service, the month it covers (not a month to come), a bill number, a date (not in the future), an
 *   amount above zero, an optional bill file and an optional Payment Desk number whose status the register READS and never writes;
 * - warnings that do not stop the save: the same vendor, service and month twice, the same bill number twice for a vendor, a vendor not approved or not listed
 *   for the service in Purchase;
 * - a revision is the same bill changed with a reason; nothing changed saves nothing; the old values stay in History;
 * - who may see (Admin, Accounts, the AGM), who may enter (Admin only), and nothing while Admin is switched off.
 * Every name is a made-up "Demo ..."; the amounts are invented.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { addVendorBill, billMonthTotalsOfYear, reviseVendorBill, saveBillService, vendorBillLinesIn, vendorBillRowsIn } from "@/db/admin-vendor-bill-writer";
import { ensureFoundation } from "@/db/org-writer";
import { createOrganization } from "@/db/payadv/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admBillServices, admHistory, admVendorBills } from "@/db/schema-admin";
import * as pa from "@/db/schema-payadv";
import { purVendorProfiles, purVendorServices } from "@/db/schema-purchase";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { billTotals } from "@/lib/admin/vendor-bills";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";
import { inArray } from "drizzle-orm";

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
let housekeeping = "";
let security = "";
let cleaners = "";
let guards = "";
let idle = "";
let adviceId = "";
let adviceNo = "";
let orgA = "";
let authA = "";
const requestRow = (orgId: string, authId: string, serialNo: string): typeof pa.paRequests.$inferInsert => ({ orgId, requestType: "PAYMENT_ADVICE", serialNo, financialYear: "2026-27", status: "SUBMITTED", formDate: "2026-12-01", payeeName: "Demo Cleaners", payeeAddress: "Demo Lane", billNo: "B1", billDate: "2026-12-01", amount: "12500.00", natureOfExpenditure: "Housekeeping", paymentMode: "NEFT", submittedByName: "Demo Person", submittedByEmail: "person@bills.example", submittedByDepartment: "Admin", recommendingAuthorityId: authId, submittedAt: new Date("2026-12-01T10:00:00Z") });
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
let n = 0;
const input = (over: Partial<Parameters<typeof addVendorBill>[2]> = {}) => ({ vendorId: cleaners, serviceId: housekeeping, month: "2026-11-01", billNo: `HK-${++n}`, billDate: "2026-12-01", amount: "12,500", narration: "", fileId: null as string | null, adviceNo: "", ...over });
const historyOf = (id: string) => db.select().from(admHistory).where(eq(admHistory.entityId, id)).orderBy(admHistory.id);

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin: the housekeeping and security bills register (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminRole = await person(db, "Bills Admin Tester");
    finance = await person(db, "Bills Finance Tester");
    agm = await person(db, "Bills AGM Tester");
    otherHod = await person(db, "Bills Other Head Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, finance, 11);
    await giveLevel(db, agm, 12);
    await giveLevel(db, otherHod, 4);
    await inDepartment(db, adminRole, d.code);
    await inDepartment(db, otherHod, "ENV");
    await setAdmin(true);
    housekeeping = (await saveBillService(db, adminRole, { name: "Housekeeping", isActive: true })).id;
    security = (await saveBillService(db, adminRole, { name: "Security", isActive: true })).id;
    // Purchase's vendor list: an approved vendor listed for housekeeping, an approved one listed for security, and a vendor that is not registered at all
    const [v1, v2, v3] = await db.insert(s.vendors).values([{ name: "Demo Cleaners" }, { name: "Demo Guards" }, { name: "Demo Idle Vendor" }]).returning();
    cleaners = v1.id;
    guards = v2.id;
    idle = v3.id;
    await db.insert(purVendorProfiles).values([{ vendorId: cleaners, status: "APPROVED" }, { vendorId: guards, status: "APPROVED" }]);
    await db.insert(purVendorServices).values([{ vendorId: cleaners, label: "Housekeeping and cleaning" }, { vendorId: guards, label: "Security guards" }]);
    // a Payment Desk request (made by Payment Desk, only read here)
    const org = await createOrganization(db, { name: "Org Bills Test", code: "BLT" });
    const [auth] = await db.insert(pa.paAuthorities).values({ orgId: org.id, name: "Demo Authority", email: "authority@bills.example" }).returning();
    adviceNo = "BLT/0001";
    orgA = org.id;
    authA = auth.id;
    const [req] = await db.insert(pa.paRequests).values(requestRow(orgA, authA, adviceNo)).returning();
    adviceId = req.id;
  }, 240_000);

  describe("the services", () => {
    it("a new name only, capitals ignored; blank refused; renamed and switched off, never deleted", async () => {
      expect(await reasonOf(saveBillService(db, adminRole, { name: " security ", isActive: true }))).toMatch(/already a service with this name/);
      expect(await reasonOf(saveBillService(db, adminRole, { name: "  ", isActive: true }))).toMatch(/give the service a name/);
      const extra = await saveBillService(db, adminRole, { name: "Demo Pest control", isActive: true });
      await saveBillService(db, adminRole, { id: extra.id, name: "Demo Pest control", isActive: false });
      expect((await db.select().from(admBillServices).where(eq(admBillServices.id, extra.id)))[0]).toMatchObject({ isActive: false });
      expect(await reasonOf(addVendorBill(db, adminRole, input({ serviceId: extra.id }), TODAY))).toMatch(/no longer in use/);
      expect((await historyOf(extra.id)).map((h) => h.action)).toEqual(["added", "changed"]);
    });
  });

  describe("adding a bill", () => {
    it("keeps the vendor, service, month covered, number, date, amount and narration, and says nothing when all is in order", async () => {
      const r = await addVendorBill(db, adminRole, input({ billNo: "HK-ORDER", amount: "12,500.50", narration: "Demo November cleaning" }), TODAY);
      expect(r.warnings).toEqual([]);
      const [b] = await db.select().from(admVendorBills).where(eq(admVendorBills.id, r.id));
      expect(b).toMatchObject({ vendorId: cleaners, serviceId: housekeeping, month: "2026-11-01", billNo: "HK-ORDER", billDate: "2026-12-01", amountPaise: 1_250_050, narration: "Demo November cleaning", fileId: null, paymentRequestId: null, createdBy: adminRole });
      const h = await historyOf(r.id);
      expect(h).toHaveLength(1);
      expect(h[0]).toMatchObject({ entityKind: "vendor_bill", action: "added", byUserId: adminRole });
      expect(h[0].detail).toMatch(/HK-ORDER of Demo Cleaners for Housekeeping, covering 2026-11, .*12,500\.50/);
    });

    it("refuses what cannot be saved, with a sentence", async () => {
      expect(await reasonOf(addVendorBill(db, adminRole, input({ vendorId: "" }), TODAY))).toMatch(/choose the vendor/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ serviceId: "" }), TODAY))).toMatch(/choose the service/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ month: "2026-11-15" }), TODAY))).toMatch(/choose the month/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ month: "2027-01-01" }), TODAY))).toMatch(/has not started/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ billNo: "  " }), TODAY))).toMatch(/enter the bill number/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ billNo: "x".repeat(61) }), TODAY))).toMatch(/under 60/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ billDate: "2026-12-21" }), TODAY))).toMatch(/cannot be in the future/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ billDate: "x" }), TODAY))).toMatch(/choose the date/);
      for (const amount of ["", "0", "-1", "abc", "1.234"]) expect(await reasonOf(addVendorBill(db, adminRole, input({ amount }), TODAY)), amount).toMatch(/above zero/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ amount: "10,00,00,001" }), TODAY))).toMatch(/too large/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ vendorId: "00000000-0000-4000-8000-000000000000" }), TODAY))).toMatch(/vendor could not be found/);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ serviceId: "00000000-0000-4000-8000-000000000000" }), TODAY))).toMatch(/service could not be found/);
      await db.update(s.vendors).set({ isActive: false }).where(eq(s.vendors.id, idle));
      expect(await reasonOf(addVendorBill(db, adminRole, input({ vendorId: idle }), TODAY))).toMatch(/no longer active/);
      await db.update(s.vendors).set({ isActive: true }).where(eq(s.vendors.id, idle));
    });

    it("the bill file must be a file uploaded with the drag-and-drop box", async () => {
      const [other] = await db.insert(s.files).values({ kind: "BILL", blobPath: "local/vb-x", fileName: "x.pdf", size: 1, mime: "application/pdf" }).returning({ id: s.files.id });
      const [crm] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/vb-y", fileName: "y.pdf", size: 1, mime: "application/pdf" }).returning({ id: s.files.id });
      expect(await reasonOf(addVendorBill(db, adminRole, input({ fileId: other.id }), TODAY))).toMatch(/bill could not be found/);
      const ok = await addVendorBill(db, adminRole, input({ fileId: crm.id }), TODAY);
      expect((await db.select().from(admVendorBills).where(eq(admVendorBills.id, ok.id)))[0].fileId).toBe(crm.id);
    });

    it("warns, and still saves: the same vendor, service and month twice; the same bill number for a vendor; a vendor not approved or not listed for the service", async () => {
      const first = await addVendorBill(db, adminRole, input({ billNo: "DUP-1", month: "2026-10-01" }), TODAY);
      expect(first.warnings).toEqual([]);
      const second = await addVendorBill(db, adminRole, input({ billNo: "DUP-2", month: "2026-10-01" }), TODAY);
      expect(second.warnings).toHaveLength(1);
      expect(second.warnings[0]).toMatch(/already has a bill for Housekeeping in 2026-10 \(bill number DUP-1\)/);
      const sameNo = await addVendorBill(db, adminRole, input({ billNo: "dup-1", month: "2026-09-01" }), TODAY);
      expect(sameNo.warnings.join(" ")).toMatch(/Bill number dup-1 was already entered for this vendor/);
      expect(await db.select().from(admVendorBills).where(eq(admVendorBills.billNo, "DUP-2"))).toHaveLength(1);
      // a vendor Purchase lists for security, billed for housekeeping
      const notListed = await addVendorBill(db, adminRole, input({ vendorId: guards, serviceId: housekeeping, billNo: "G-1" }), TODAY);
      expect(notListed.warnings).toEqual(["This vendor is not listed for Housekeeping in Purchase."]);
      // a vendor with no registration at all
      const idleBill = await addVendorBill(db, adminRole, input({ vendorId: idle, serviceId: security, billNo: "I-1" }), TODAY);
      expect(idleBill.warnings).toEqual(["This vendor is not an approved vendor in Purchase yet.", "This vendor is not listed for Security in Purchase."]);
    });
  });

  describe("the Payment Desk link", () => {
    it("is found by its number and only READ: the register shows its status and changes nothing there", async () => {
      expect(await reasonOf(addVendorBill(db, adminRole, input({ adviceNo: "NOPE/9" }), TODAY))).toMatch(/No Payment Desk request has the number NOPE\/9/);
      const before = (await db.select().from(pa.paRequests).where(eq(pa.paRequests.id, adviceId)))[0];
      const r = await addVendorBill(db, adminRole, input({ billNo: "LINK-1", month: "2026-08-01", adviceNo: ` ${adviceNo.toLowerCase()} ` }), TODAY);
      expect((await db.select().from(admVendorBills).where(eq(admVendorBills.id, r.id)))[0].paymentRequestId).toBe(adviceId);
      const rows = await vendorBillRowsIn(db, { start: "2026-08-01", end: "2026-09-01" });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ adviceNo, adviceState: "Waiting for approval" });
      // Payment Desk approves and pays it: the register follows, without anyone typing anything here
      await db.update(pa.paRequests).set({ status: "APPROVED", paymentDoneAt: new Date("2026-12-15T09:00:00Z") }).where(eq(pa.paRequests.id, adviceId));
      expect((await vendorBillRowsIn(db, { start: "2026-08-01", end: "2026-09-01" }))[0].adviceState).toBe("Paid on 15 Dec 2026");
      await db.update(pa.paRequests).set({ status: before.status, paymentDoneAt: null }).where(eq(pa.paRequests.id, adviceId));
      // the request itself was never written by the register
      expect((await db.select().from(pa.paRequests).where(eq(pa.paRequests.id, adviceId)))[0]).toMatchObject({ status: before.status, totalPaid: before.totalPaid, amount: before.amount });
    });

    it("the same number on requests of two organisations is not guessed: the person is told to ask Payment Desk", async () => {
      const org2 = await createOrganization(db, { name: "Org Bills Two", code: "BL2" });
      const [auth2] = await db.insert(pa.paAuthorities).values({ orgId: org2.id, name: "Demo Authority Two", email: "authority2@bills.example" }).returning();
      await db.insert(pa.paRequests).values([requestRow(orgA, authA, "SAME/0001"), requestRow(org2.id, auth2.id, "SAME/0001")]);
      expect(await reasonOf(addVendorBill(db, adminRole, input({ adviceNo: "SAME/0001" }), TODAY))).toMatch(/More than one Payment Desk request has the number SAME\/0001/);
    });

    it("a revision can add, change and remove the link", async () => {
      const r = await addVendorBill(db, adminRole, input({ billNo: "LINK-2", month: "2026-05-01" }), TODAY);
      await reviseVendorBill(db, adminRole, r.id, input({ billNo: "LINK-2", month: "2026-05-01", adviceNo }), "Sent to Payment Desk today", TODAY);
      expect((await db.select().from(admVendorBills).where(eq(admVendorBills.id, r.id)))[0].paymentRequestId).toBe(adviceId);
      await reviseVendorBill(db, adminRole, r.id, input({ billNo: "LINK-2", month: "2026-05-01", adviceNo: "" }), "Linked to the wrong request", TODAY);
      expect((await db.select().from(admVendorBills).where(eq(admVendorBills.id, r.id)))[0].paymentRequestId).toBeNull();
      const h = await historyOf(r.id);
      expect(h[1].detail).toBe(`Revised the bill: linked to Payment Desk request ${adviceNo}.`);
      expect(h[2].detail).toBe(`Revised the bill: link to Payment Desk request ${adviceNo} removed.`);
    });
  });

  describe("revising a bill", () => {
    it("needs a reason; nothing changed saves nothing; what changed, the old values and the reason stay in History", async () => {
      const r = await addVendorBill(db, adminRole, input({ billNo: "REV-1", amount: "1000", month: "2026-07-01" }), TODAY);
      expect(await reasonOf(reviseVendorBill(db, adminRole, r.id, input({ billNo: "REV-1", amount: "1200", month: "2026-07-01" }), "", TODAY))).toMatch(/why|letters/i);
      expect((await reviseVendorBill(db, adminRole, r.id, input({ billNo: "REV-1", amount: "1000", month: "2026-07-01" }), "Looked again, same", TODAY)).changed).toBe(false);
      expect(await historyOf(r.id)).toHaveLength(1);
      const out = await reviseVendorBill(db, adminRole, r.id, input({ billNo: "REV-1A", amount: "1200", month: "2026-07-01", serviceId: security, vendorId: guards }), "The vendor sent a corrected bill", TODAY);
      expect(out.changed).toBe(true);
      const [row] = await db.select().from(admVendorBills).where(eq(admVendorBills.id, r.id));
      expect(row).toMatchObject({ billNo: "REV-1A", amountPaise: 120_000, vendorId: guards, serviceId: security });
      const h = await historyOf(r.id);
      expect(h).toHaveLength(2);
      expect(h[1]).toMatchObject({ action: "revised", reason: "The vendor sent a corrected bill", byUserId: adminRole });
      expect(h[1].detail).toMatch(/vendor Demo Cleaners to Demo Guards/);
      expect(h[1].detail).toMatch(/service Housekeeping to Security/);
      expect(h[1].detail).toMatch(/bill number REV-1 to REV-1A/);
      expect(h[1].detail).toMatch(/amount ₹1,000\.00 to ₹1,200\.00/);
      // it is the same bill: one row, not a second
      expect(await db.select().from(admVendorBills).where(inArray(admVendorBills.billNo, ["REV-1", "REV-1A"]))).toHaveLength(1);
      expect(await reasonOf(reviseVendorBill(db, adminRole, "00000000-0000-4000-8000-000000000000", input(), "Looking for it", TODAY))).toMatch(/could not be found/);
    });

    it("a bill keeps its own service when that service was switched off since, and cannot be moved to one that is off", async () => {
      const old = await saveBillService(db, adminRole, { name: "Demo Old service", isActive: true });
      const r = await addVendorBill(db, adminRole, input({ billNo: "OLD-1", serviceId: old.id, month: "2026-06-01", vendorId: cleaners }), TODAY);
      await saveBillService(db, adminRole, { id: old.id, name: "Demo Old service", isActive: false });
      expect((await reviseVendorBill(db, adminRole, r.id, input({ billNo: "OLD-1", serviceId: old.id, month: "2026-06-01", amount: "13,000" }), "Amount corrected", TODAY)).changed).toBe(true);
      expect(await reasonOf(reviseVendorBill(db, adminRole, r.id, input({ billNo: "OLD-1", serviceId: housekeeping, month: "2026-06-01", amount: "13,000" }), "Moved to housekeeping", TODAY))).toBe("");
      expect(await reasonOf(reviseVendorBill(db, adminRole, r.id, input({ billNo: "OLD-1", serviceId: old.id, month: "2026-06-01", amount: "13,000" }), "Moved back to the old one", TODAY))).toMatch(/no longer in use/);
    });
  });

  describe("the totals", () => {
    it("a month counts the bills that COVER it, a year its twelve months, per service and vendor", async () => {
      await db.delete(admVendorBills);
      const add = (vendorId: string, serviceId: string, month: string, amount: string) => addVendorBill(db, adminRole, input({ vendorId, serviceId, month, amount, billNo: `T-${++n}` }), "2027-03-31");
      await add(cleaners, housekeeping, "2026-10-01", "100");
      await add(cleaners, housekeeping, "2026-11-01", "200");
      await add(guards, security, "2026-11-01", "300");
      await add(guards, security, "2026-12-01", "400");
      await add(cleaners, housekeeping, "2027-01-01", "500");
      const nov = billTotals(await vendorBillLinesIn(db, { start: "2026-11-01", end: "2026-12-01" }));
      expect(nov.grandPaise).toBe(50_000);
      expect(nov.byService.map((x) => [x.name, x.totalPaise])).toEqual([["Housekeeping", 20_000], ["Security", 30_000]]);
      // a year is the FINANCIAL year, April 2026 to March 2027: the bill covering January 2027 is in it
      const year = billTotals(await vendorBillLinesIn(db, { start: "2026-04-01", end: "2027-04-01" }));
      expect(year.grandPaise).toBe(150_000);
      expect((await billMonthTotalsOfYear(db, 2026)).filter((m) => m.totalPaise).map((m) => [m.month, m.totalPaise])).toEqual([["2026-10-01", 10_000], ["2026-11-01", 50_000], ["2026-12-01", 40_000], ["2027-01-01", 50_000]]);
      expect((await billMonthTotalsOfYear(db, 2026)).map((m) => m.month)[0]).toBe("2026-04-01");
      // with the month set to January it is the calendar year
      expect((await billMonthTotalsOfYear(db, 2026, 1)).reduce((n, m) => n + m.totalPaise, 0)).toBe(100_000);
    });
  });

  describe("who may see and who may enter", () => {
    it("the page is read by Admin, Accounts and the AGM (buttons for Admin only); another department's head cannot open it; the list of services is for admin.settings only", async () => {
      const { getVendorBillsPage, getBillServicesView } = await import("@/lib/admin-vendor-bill-data");
      await db.delete(admVendorBills);
      await as(adminRole);
      await addVendorBill(db, adminRole, input({ month: "2026-12-01", amount: "800" }), TODAY);
      const page = await getVendorBillsPage({ month: "2026-12-01" });
      expect(page).toMatchObject({ can: { manage: true }, period: { kind: "month", value: "2026-12-01" } });
      expect(page.rows).toHaveLength(1);
      expect(page.totals.grandPaise).toBe(80_000);
      expect(page.vendors.map((v) => v.name)).toEqual(expect.arrayContaining(["Demo Cleaners", "Demo Guards"]));
      expect(page.vendors.find((v) => v.name === "Demo Cleaners")).toMatchObject({ approved: true, services: ["Housekeeping and cleaning"] });
      expect((await getVendorBillsPage({ year: "2026" })).monthTotals).toHaveLength(12);
      for (const who of [finance, agm]) {
        await as(who);
        expect((await getVendorBillsPage({ month: "2026-12-01" })).can.manage, who).toBe(false);
      }
      await as(otherHod);
      await expect(getVendorBillsPage({})).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      await expect(getBillServicesView()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      await as(finance);
      await expect(getBillServicesView()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      await as(adminRole);
      expect((await getBillServicesView()).services.find((x) => x.name === "Housekeeping")?.uses).toBeGreaterThanOrEqual(1);
    });

    it("the actions: Admin may add, revise and keep services; Accounts, the AGM and another head are refused; nothing works while Admin is switched off", async () => {
      const { addVendorBillAction, reviseVendorBillAction, saveBillServiceAction } = await import("@/lib/actions/admin-vendor-bills");
      const body = { vendorId: cleaners, serviceId: housekeeping, month: "2026-12-01", billNo: "ACT-1", billDate: "2026-12-01", amount: "900", narration: "", fileId: null, adviceNo: "" };
      await as(adminRole);
      const added = await addVendorBillAction(body);
      expect(added.ok).toBe(true);
      const id = added.ok ? added.data.id : "";
      expect((await reviseVendorBillAction(id, { ...body, amount: "950" }, "The bill says a little more")).ok).toBe(true);
      expect(sentence(await reviseVendorBillAction(id, { ...body, amount: "960" }, "x"))).toMatch(/why|letters/i);
      expect((await saveBillServiceAction({ name: "Demo Action service", isActive: true })).ok).toBe(true);
      for (const who of [finance, agm, otherHod]) {
        await as(who);
        expect(sentence(await addVendorBillAction(body)), who).toMatch(NOT_ADMIN);
        expect(sentence(await reviseVendorBillAction(id, body, "Trying without the right")), who).toMatch(NOT_ADMIN);
        expect(sentence(await saveBillServiceAction({ name: "Demo Not Allowed", isActive: true })), who).toMatch(NOT_ADMIN);
      }
      await as(null);
      expect((await addVendorBillAction(body)).ok).toBe(false);
      await as(adminRole);
      await setAdmin(false);
      try {
        expect(sentence(await addVendorBillAction(body))).toMatch(/switched off/i);
        expect(sentence(await reviseVendorBillAction(id, body, "Admin is off right now"))).toMatch(/switched off/i);
        expect(sentence(await saveBillServiceAction({ name: "Demo Off service", isActive: true }))).toMatch(/switched off/i);
        const { getVendorBillsPage, getBillServicesView } = await import("@/lib/admin-vendor-bill-data");
        await expect(getVendorBillsPage({})).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
        await expect(getBillServicesView()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      } finally {
        await setAdmin(true);
      }
      expect((await db.select().from(admBillServices).where(eq(admBillServices.name, "Demo Off service"))).length).toBe(0);
    });
  });
});
