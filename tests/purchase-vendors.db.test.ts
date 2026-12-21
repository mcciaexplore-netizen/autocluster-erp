/**
 * Purchase, Vendors (Module 8, part A), against a real database. Run it on its OWN test database (database tests drop and rebuild the
 * one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase npx vitest run --project db tests/purchase-vendors.db.test.ts
 *
 * - registration: saved as a draft, services listed, checks on what is typed, one vendor per name, length limits;
 * - approval through the approval table's row 16 (only Purchase asks; the AGM, then Accounts, approve), and what each answer does;
 * - an approved vendor's services change only through the same approval; details change with History;
 * - inactive with a reason, never deleted; refused while an order is open; only an approved, active vendor can be sent an order;
 * - the link to Inventory's suppliers (same name); every change is in History; the agreement file opens only for Purchase;
 *   permissions and the module switch on every action.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import "@/db/flow-hooks";
import { cancelFlow, decideFlow } from "@/db/flow-writer";
import { saveVendor } from "@/db/project-settings-writer";
import { askServicesChange, askVendorApproval, saveVendorProfile, setVendorActive, vendorOrderProblem } from "@/db/purchase-vendor-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { purOrders, purVendorProfiles, purVendorServices } from "@/db/schema-purchase";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { emptyVendorInput, type VendorInput } from "@/lib/purchase/vendors";
import { testDb } from "./helpers";
import { crmFile, everywhere, historyOf, NEEDS_REASON, setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

let c: PurchaseCast;
beforeEach(() => setActorResolver(async () => c.logReader));
afterEach(() => setActorResolver(async () => null));

const form = (over: Partial<VendorInput> = {}): Partial<VendorInput> => ({ ...emptyVendorInput(), name: "Demo Calibration Works", phone: "90001 01001", email: "sales@demo-calibration.example", ...over });
const SERVICES = [{ label: "Calibration of gauges", categoryId: null }, { label: "Machine repair", categoryId: null }];
const profileOf = async (id: string) => (await db.select().from(purVendorProfiles).where(eq(purVendorProfiles.vendorId, id)))[0];
const serviceLabels = async (id: string) => (await db.select().from(purVendorServices).where(eq(purVendorServices.vendorId, id))).map((x) => x.label).sort();
const requestOf = async (vendorId: string, status = "WAITING") => (await db.select().from(s.flowRequests).where(sql`${s.flowRequests.subjectKind} = 'purchase_vendor' and ${s.flowRequests.subjectId} = ${vendorId} and ${s.flowRequests.status} = ${status}`).orderBy(s.flowRequests.requestedAt))[0];
/** AGM first, then Accounts (row 16). */
const approve = async (vendorId: string) => {
  const r = await requestOf(vendorId);
  await decideFlow(db, r.id, c.agm, "APPROVE", "The vendor is needed for our gauges.");
  await decideFlow(db, r.id, c.accounts, "APPROVE", "Fine from the accounts side.");
};

describe.skipIf(skip)("Purchase: vendors", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
  }, 240_000);
  afterAll(() => pool.end());

  describe("registration", () => {
    it("a new vendor is a draft with its services listed, and shows up as Not registered until a registration is saved for an old one", async () => {
      const { id } = await saveVendorProfile(db, null, form({ contactPerson: "Demo Contact", pan: "abcde1234f", gstin: "27abcde1234f1z5", employees: "25", postAuditScore: "82.5" }), SERVICES, c.purchase);
      const p = await profileOf(id);
      expect(p).toMatchObject({ status: "DRAFT", pan: "ABCDE1234F", gstin: "27ABCDE1234F1Z5", employees: 25, postAuditScore: "82.50", registeredBy: c.purchase });
      expect(await serviceLabels(id)).toEqual(["Calibration of gauges", "Machine repair"]);
      const [v] = await db.select().from(s.vendors).where(eq(s.vendors.id, id));
      expect(v).toMatchObject({ name: "Demo Calibration Works", isActive: true });
      // A vendor Projects already knows has no registration.
      const old = await saveVendor(db, null, { name: "Demo Challan Vendor", phone: "", email: "", address: "", isActive: true });
      expect(await profileOf(old.id)).toBeUndefined();
      const made = await saveVendorProfile(db, old.id, form({ name: "Demo Challan Vendor" }), [{ label: "Job work", categoryId: null }], c.purchase);
      expect(made.id).toBe(old.id);
      expect((await profileOf(old.id)).status).toBe("DRAFT");
    });

    it("checks what is typed in plain words: name, email, PAN, GSTIN, score, date, services", async () => {
      const bad = (over: Partial<VendorInput>, re: RegExp) => expect(saveVendorProfile(db, null, form({ name: "Demo Bad Input", ...over }), SERVICES, c.purchase)).rejects.toThrow(re);
      await bad({ name: " " }, /write the vendor's name/);
      await bad({ email: "not an email" }, /email address/);
      await bad({ pan: "12345" }, /PAN/);
      await bad({ gstin: "SHORT" }, /GSTIN/);
      await bad({ employees: "many" }, /whole number/);
      await bad({ postAuditScore: "-4" }, /score/);
      await bad({ postAuditScore: "5000" }, /score/);
      await bad({ agreementSignedOn: "12 Dec" }, /date the agreement was signed/);
      await expect(saveVendorProfile(db, null, form({ name: "Demo Bad Input" }), [{ label: "x".repeat(300), categoryId: null }], c.purchase)).rejects.toThrow(/under 120 characters/);
      expect(await db.select().from(s.vendors).where(eq(s.vendors.name, "Demo Bad Input"))).toHaveLength(0);
    });

    it("every text has a length limit on the save path itself", async () => {
      await expect(saveVendorProfile(db, null, form({ name: "Demo Long Text", customerDetails: "c".repeat(2001) }), SERVICES, c.purchase)).rejects.toThrow(/under 2,000 characters/);
      await expect(saveVendorProfile(db, null, form({ name: "Demo Long Text", termsPayment: "p".repeat(501) }), SERVICES, c.purchase)).rejects.toThrow(/under 500 characters/);
      await expect(saveVendorProfile(db, null, form({ name: "n".repeat(121) }), SERVICES, c.purchase)).rejects.toThrow(/under 120 characters/);
      await expect(saveVendorProfile(db, null, form({ name: "Demo Long Text" }), Array.from({ length: 41 }, (_, i) => ({ label: `Service ${i}`, categoryId: null })), c.purchase)).rejects.toThrow(/up to 40/);
    });

    it("two vendors cannot share a name (capital letters ignored), and services are not repeated", async () => {
      await expect(saveVendorProfile(db, null, form({ name: "DEMO CALIBRATION WORKS" }), SERVICES, c.purchase)).rejects.toThrow(/already a vendor with this name/);
      const { id } = await saveVendorProfile(db, null, form({ name: "Demo Repeat Services" }), [{ label: "Welding", categoryId: null }, { label: "welding", categoryId: null }, { label: "  ", categoryId: null }], c.purchase);
      expect(await serviceLabels(id)).toEqual(["Welding"]);
    });

    it("the agreement file must be a drag-and-drop upload and never a company's NDA or certificate", async () => {
      const okFile = await crmFile(db, "agreement.pdf");
      const po = (await db.insert(s.files).values({ kind: "PO", blobPath: "local/po.pdf", fileName: "po.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id }))[0].id;
      const nda = await crmFile(db, "customer-nda.pdf");
      const company = await createCompany(db, { name: "Demo NDA Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "123456", gstRegistered: false });
      await db.insert(s.crmNdas).values({ companyId: company.id, kind: "CUSTOMER", status: "ATTACHED", fileId: nda });
      await expect(saveVendorProfile(db, null, form({ name: "Demo Agreement File", agreementFileId: po }), SERVICES, c.purchase)).rejects.toThrow(/could not be found/);
      await expect(saveVendorProfile(db, null, form({ name: "Demo Agreement File", agreementFileId: nda }), SERVICES, c.purchase)).rejects.toThrow(/NDA or certificate/);
      const { id } = await saveVendorProfile(db, null, form({ name: "Demo Agreement File", agreementFileId: okFile, agreementSignedOn: "2026-12-01" }), SERVICES, c.purchase);
      expect(await profileOf(id)).toMatchObject({ agreementFileId: okFile, agreementSignedOn: "2026-12-01" });
    });
  });

  describe("approval (the approval table's row 16)", () => {
    let id = "";
    it("needs a reason, a services list and a way to reach the vendor; only Purchase may ask, as the table says", async () => {
      id = (await saveVendorProfile(db, null, form({ name: "Demo Approval Vendor" }), [], c.purchase)).id;
      await expect(askVendorApproval(db, id, c.purchase, "")).rejects.toThrow(NEEDS_REASON);
      await expect(askVendorApproval(db, id, c.purchase, "New supplier for gauges")).rejects.toThrow(/at least one service/);
      await saveVendorProfile(db, id, form({ name: "Demo Approval Vendor" }), SERVICES, c.purchase);
      await expect(askVendorApproval(db, id, c.hod, "I would like this vendor")).rejects.toThrow(/does not list you/);
      await expect(askVendorApproval(db, id, c.accounts, "I would like this vendor")).rejects.toThrow(/does not list you/);
      const noContact = (await saveVendorProfile(db, null, form({ name: "Demo No Contact Vendor", phone: "", email: "" }), SERVICES, c.purchase)).id;
      await expect(askVendorApproval(db, noContact, c.purchase, "New supplier for gauges")).rejects.toThrow(/phone number or an email/);
    });

    it("asking sends it to the approvers and locks the registration while it waits; it can be withdrawn", async () => {
      await askVendorApproval(db, id, c.purchase, "New supplier for gauges");
      expect((await profileOf(id)).status).toBe("ASKED");
      await expect(askVendorApproval(db, id, c.purchase, "Asking twice")).rejects.toThrow(/already waiting/);
      await expect(saveVendorProfile(db, id, form({ name: "Demo Approval Vendor", phone: "90001 09999" }), SERVICES, c.purchase)).rejects.toThrow(/waiting for approval/);
      const r = await requestOf(id);
      expect(r).toMatchObject({ ruleKey: "vendor_registration", requestedBy: c.purchase, link: `/purchase/vendors/${id}` });
      expect(await db.select().from(hrNotifications).where(eq(hrNotifications.userId, c.agm))).not.toHaveLength(0);
      await cancelFlow(db, r.id, c.purchase, "Asked too early");
      expect((await profileOf(id)).status).toBe("DRAFT");
      await saveVendorProfile(db, id, form({ name: "Demo Approval Vendor", phone: "90001 09999" }), SERVICES, c.purchase);
    });

    it("not approved: the vendor is marked so, can be changed and asked again", async () => {
      await askVendorApproval(db, id, c.purchase, "New supplier for gauges");
      await decideFlow(db, (await requestOf(id)).id, c.agm, "REJECT", "We already have a supplier for this.");
      expect((await profileOf(id)).status).toBe("REJECTED");
      await saveVendorProfile(db, id, form({ name: "Demo Approval Vendor", phone: "90001 09999", termsPayment: "30 days" }), SERVICES, c.purchase);
      await askVendorApproval(db, id, c.purchase, "Terms are better now");
      expect((await profileOf(id)).status).toBe("ASKED");
    });

    it("approved by the AGM and then Accounts: the vendor is approved, with who approved and when; Inventory's supplier of the same name is linked", async () => {
      const same = (await db.insert(s.invSuppliers).values({ name: "  demo approval VENDOR " }).returning({ id: s.invSuppliers.id }))[0].id;
      const other = (await db.insert(s.invSuppliers).values({ name: "Demo Other Supplier" }).returning({ id: s.invSuppliers.id }))[0].id;
      const r = await requestOf(id);
      await decideFlow(db, r.id, c.agm, "APPROVE", "Needed for the gauges.");
      expect((await profileOf(id)).status).toBe("ASKED"); // one approval is not enough
      await decideFlow(db, r.id, c.accounts, "APPROVE", "Fine from the accounts side.");
      const p = await profileOf(id);
      expect(p).toMatchObject({ status: "APPROVED", approvedByName: "Amit Accounts-Purchase" });
      expect(p.approvedAt).toBeTruthy();
      expect((await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.id, same)))[0].vendorId).toBe(id);
      expect((await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.id, other)))[0].vendorId).toBeNull();
    });

    it("the registration has to be approved by the two people the table names, and nobody approves their own request", async () => {
      const mine = (await saveVendorProfile(db, null, form({ name: "Demo Own Request" }), SERVICES, c.purchase)).id;
      await askVendorApproval(db, mine, c.purchase, "New supplier for gauges");
      const r = await requestOf(mine);
      await expect(decideFlow(db, r.id, c.purchase, "APPROVE", "I approve my own request")).rejects.toThrow();
      await expect(decideFlow(db, r.id, c.hod, "APPROVE", "I am only a HOD")).rejects.toThrow();
      expect((await profileOf(mine)).status).toBe("ASKED");
    });
  });

  describe("an approved vendor", () => {
    let id = "";
    beforeAll(async () => {
      setActorResolver(async () => c.logReader); // so its first steps are in History too
      id = (await saveVendorProfile(db, null, form({ name: "Demo Approved Vendor" }), SERVICES, c.purchase)).id;
      await askVendorApproval(db, id, c.purchase, "New supplier for gauges");
      await approve(id);
    });

    it("details can be changed (and are in History); the services cannot be changed by saving", async () => {
      await saveVendorProfile(db, id, form({ name: "Demo Approved Vendor", mobile: "90001 02002", postAuditScore: "91" }), null, c.purchase);
      expect(await profileOf(id)).toMatchObject({ status: "APPROVED", mobile: "90001 02002", postAuditScore: "91.00" });
      expect((await historyOf(db, "pur_vendor", id)).some((h) => /changed .*mobile.*post-audit score/.test(h.summary))).toBe(true);
      await expect(saveVendorProfile(db, id, form({ name: "Demo Approved Vendor" }), [{ label: "Something new", categoryId: null }], c.purchase)).rejects.toThrow(/Ask to change the services/);
      expect(await serviceLabels(id)).toEqual(["Calibration of gauges", "Machine repair"]);
    });

    it("a change of services waits for approval, and the old list stands until then; refused or approved, as the answer says", async () => {
      await expect(askServicesChange(db, id, SERVICES, c.purchase, "Nothing changes")).rejects.toThrow(/same as it is now/);
      await expect(askServicesChange(db, id, [], c.purchase, "Removing everything")).rejects.toThrow(/at least one/);
      await expect(askServicesChange(db, id, [{ label: "Painting", categoryId: null }], c.purchase, "")).rejects.toThrow(NEEDS_REASON);
      await askServicesChange(db, id, [...SERVICES, { label: "Painting", categoryId: null }], c.purchase, "They now offer painting");
      expect(await serviceLabels(id)).toEqual(["Calibration of gauges", "Machine repair"]);
      expect((await profileOf(id)).status).toBe("APPROVED"); // still can be ordered from
      await decideFlow(db, (await requestOf(id)).id, c.agm, "REJECT", "Painting is not part of this vendor's scope.");
      expect(await serviceLabels(id)).toEqual(["Calibration of gauges", "Machine repair"]);
      await askServicesChange(db, id, [...SERVICES, { label: "Painting", categoryId: null }], c.purchase, "They showed us their paint shop");
      await approve(id);
      expect(await serviceLabels(id)).toEqual(["Calibration of gauges", "Machine repair", "Painting"]);
      const h = (await historyOf(db, "pur_vendor", id)).map((x) => x.action);
      expect(h).toEqual(expect.arrayContaining(["services asked", "services refused", "services approved"]));
    });

    it("a vendor can be ordered from only while approved and active", async () => {
      expect(await vendorOrderProblem(db, id)).toBeNull();
      await expect(vendorOrderProblem(db, "00000000-0000-4000-8000-000000000000")).resolves.toMatch(/could not be found/);
      const draft = (await saveVendorProfile(db, null, form({ name: "Demo Draft Vendor" }), SERVICES, c.purchase)).id;
      expect(await vendorOrderProblem(db, draft)).toMatch(/not an approved vendor yet/);
      const plain = (await saveVendor(db, null, { name: "Demo Unregistered Vendor", phone: "", email: "", address: "", isActive: true })).id;
      expect(await vendorOrderProblem(db, plain)).toMatch(/not an approved vendor yet/);
    });

    it("inactive needs a reason, is kept in History, stops orders, and the vendor is never deleted; active again needs a reason too", async () => {
      await expect(setVendorActive(db, id, false, c.purchase, "")).rejects.toThrow(NEEDS_REASON);
      await setVendorActive(db, id, false, c.purchase, "They closed their calibration lab");
      expect(await profileOf(id)).toMatchObject({ inactiveReason: "They closed their calibration lab" });
      expect((await db.select().from(s.vendors).where(eq(s.vendors.id, id)))[0].isActive).toBe(false);
      expect(await vendorOrderProblem(db, id)).toMatch(/inactive/);
      await expect(setVendorActive(db, id, false, c.purchase, "Again for no reason")).rejects.toThrow(/already inactive/);
      await expect(askServicesChange(db, id, [{ label: "Anything", categoryId: null }], c.purchase, "While inactive")).resolves.toBeTruthy(); // allowed: it is a registration matter
      await cancelFlow(db, (await requestOf(id)).id, c.purchase, "Not needed any more");
      await expect(setVendorActive(db, id, true, c.purchase, "")).rejects.toThrow(NEEDS_REASON);
      await setVendorActive(db, id, true, c.purchase, "They reopened with a new set-up");
      expect(await vendorOrderProblem(db, id)).toBeNull();
      expect((await profileOf(id)).inactiveReason).toBeNull();
      const h = await historyOf(db, "pur_vendor", id);
      expect(h.some((x) => x.action === "deactivated" && /They closed their calibration lab/.test(x.summary))).toBe(true);
      expect(h.some((x) => x.action === "activated" && /new set-up/.test(x.summary))).toBe(true);
      // The database itself refuses to delete a vendor that has a registration.
      await expect(db.delete(s.vendors).where(eq(s.vendors.id, id))).rejects.toThrow();
    });

    it("a vendor with an open purchase order cannot be made inactive until the order is closed or cancelled", async () => {
      const [dept] = await db.select({ code: s.departments.code }).from(s.departments).limit(1);
      const [order] = await db.insert(purOrders).values({ poNo: "TEST/OPEN/0001", vendorId: id, deptCode: dept.code, status: "APPROVED" }).returning({ id: purOrders.id });
      await expect(setVendorActive(db, id, false, c.purchase, "Wanting to stop this vendor")).rejects.toThrow(/open purchase orders \(TEST\/OPEN\/0001\)/);
      await db.update(purOrders).set({ status: "CLOSED" }).where(eq(purOrders.id, order.id));
      await setVendorActive(db, id, false, c.purchase, "Wanting to stop this vendor");
      await setVendorActive(db, id, true, c.purchase, "Wanted them back again");
    });

    it("History holds every step with its reason", async () => {
      const h = await historyOf(db, "pur_vendor", id);
      const actions = h.map((x) => x.action);
      expect(actions).toEqual(expect.arrayContaining(["registered", "asked", "approved", "changed", "deactivated", "activated"]));
      expect(h.find((x) => x.action === "asked")!.summary).toMatch(/Reason: New supplier for gauges/);
    });
  });

  describe("Projects' vendor list and Purchase's vendors are one list", () => {
    it("Projects settings cannot make a registered vendor inactive without a reason (Purchase does that), but still edits its name and phone", async () => {
      const { id } = await saveVendorProfile(db, null, form({ name: "Demo Shared Vendor" }), SERVICES, c.purchase);
      await expect(saveVendor(db, id, { name: "Demo Shared Vendor", phone: "", email: "", address: "", isActive: false })).rejects.toThrow(/registered in Purchase/);
      await saveVendor(db, id, { name: "Demo Shared Vendor Ltd", phone: "90001 03003", email: "", address: "", isActive: true });
      expect((await db.select().from(s.vendors).where(eq(s.vendors.id, id)))[0]).toMatchObject({ name: "Demo Shared Vendor Ltd", isActive: true });
      const plain = (await saveVendor(db, null, { name: "Demo Plain Challan Vendor", phone: "", email: "", address: "", isActive: true })).id;
      await saveVendor(db, plain, { name: "Demo Plain Challan Vendor", phone: "", email: "", address: "", isActive: false });
      expect((await db.select().from(s.vendors).where(eq(s.vendors.id, plain)))[0].isActive).toBe(false);
    });
  });

  describe("who may do what", () => {
    it("the agreement file opens for whoever holds Purchase's vendor right, and for nobody else by its kind alone", async () => {
      const file = await crmFile(db, "agreement-access.pdf");
      const other = await crmFile(db, "not-an-agreement.pdf");
      await saveVendorProfile(db, null, form({ name: "Demo File Access Vendor", agreementFileId: file }), SERVICES, c.purchase);
      const opens = (role: string, fileId: string) => mayOpenFile(db, userAs(role, c.purchase), { id: fileId, kind: "CRM" });
      for (const role of ["Manager", "Level 9: Purchase"]) expect(await opens(role, file)).toBe(true);
      // CRM users, Store, Accounts, Viewer and the HOD can see other things but not this file.
      for (const role of ["Level 2: Quotation", "Level 8: Store", "Level 11: Finance", "Viewer", "Level 4: HOD", "Level 12: AGM"]) expect(await opens(role, file)).toBe(false);
      // A file no purchase form uses follows the CRM rules as before: a CRM viewer cannot open it unless it is on an enquiry.
      expect(await opens("Level 9: Purchase", other)).toBe(false);
    });

    it("saving, asking, asking for a change and making inactive are refused to people without the vendor right, in plain words", async () => {
      const { savePurchaseVendorAction, askVendorApprovalAction, askServicesChangeAction, setVendorActiveAction } = await import("@/lib/actions/purchase-vendors");
      const id = (await saveVendorProfile(db, null, form({ name: "Demo Permission Vendor" }), SERVICES, c.purchase)).id;
      for (const role of ["Viewer", "Level 8: Store", "Level 4: HOD", "Level 11: Finance"]) {
        current = userAs(role, c.hod);
        for (const r of [await savePurchaseVendorAction(id, form({ name: "Demo Permission Vendor" }), null), await askVendorApprovalAction(id, "Asking for the vendor"), await askServicesChangeAction(id, SERVICES, "Changing services"), await setVendorActiveAction(id, false, "Stop this vendor")]) {
          expect(r, role).toMatchObject({ ok: false });
          expect((r as { message: string }).message).toMatch(/permission/);
        }
      }
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await savePurchaseVendorAction(id, form({ name: "Demo Permission Vendor", mobile: "90001 04004" }), null)).toMatchObject({ ok: true });
      expect(await profileOf(id)).toMatchObject({ mobile: "90001 04004" });
      current = null;
    });

    it("with Purchase switched off in Settings > Modules, its actions refuse in plain words, and switching it on again works", async () => {
      const { savePurchaseVendorAction } = await import("@/lib/actions/purchase-vendors");
      current = userAs("Level 9: Purchase", c.purchase);
      await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
      try {
        const off = await savePurchaseVendorAction(null, form({ name: "Demo Switched Off Vendor" }), SERVICES);
        expect(off).toMatchObject({ ok: false });
        expect((off as { message: string }).message).toMatch(/switched off|permission/);
        expect(await db.select().from(s.vendors).where(eq(s.vendors.name, "Demo Switched Off Vendor"))).toHaveLength(0);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect(await savePurchaseVendorAction(null, form({ name: "Demo Switched Off Vendor" }), SERVICES)).toMatchObject({ ok: true });
      current = null;
    });

    it("the person's own scope does not matter for vendors: they are an institute-wide list", async () => {
      const { savePurchaseVendorAction } = await import("@/lib/actions/purchase-vendors");
      current = userAs("Level 9: Purchase", c.purchase, { allDepartments: false, departments: ["PPF"] });
      expect(await savePurchaseVendorAction(null, form({ name: "Demo Scope Free Vendor" }), SERVICES)).toMatchObject({ ok: true });
      current = null;
      void everywhere;
    });
  });
});
