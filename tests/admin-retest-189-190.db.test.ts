/**
 * What the retest of Admin A4 (expenses, Issue #189) and A5 (housekeeping and security bills, Issue #190) found, against a real database. Run it on its OWN test
 * database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_admin189 npx vitest run --project db tests/admin-retest-189-190.db.test.ts
 *
 * - History keeps the OLD narration as well as the new, and the OLD bill: it opens with the same right as the bill itself (Admin, Accounts, the AGM, the MD),
 *   is refused to everyone else, and to everyone while Admin is switched off;
 * - a date more than five years back (0206 for 2026) is refused, for an expense, a bill and the month a bill covers, so it is never saved out of sight;
 * - a person from another department who tries to add an expense or a bill is told what they tried, not "tenants, spaces and agreements";
 * - the "not listed for this service" warning compares whole words ("IT" does not list "Security");
 * - "Paid on" is the day in India, written like the other dates.
 * Every name is a made-up "Demo ..."; the numbers are invented.
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { GET } from "@/app/api/files/[id]/route";
import { addExpense, changeExpense, expenseRowsIn, saveExpenseHead } from "@/db/admin-expense-writer";
import { addVendorBill, reviseVendorBill, saveBillService, vendorBillRowsIn } from "@/db/admin-vendor-bill-writer";
import { ensureFoundation } from "@/db/org-writer";
import { createOrganization } from "@/db/payadv/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admHistory, admVendorBills } from "@/db/schema-admin";
import * as pa from "@/db/schema-payadv";
import { purVendorProfiles, purVendorServices } from "@/db/schema-purchase";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import type { CurrentUser } from "@/lib/auth/current-user";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";
import { ALLOWED, demoFile, REFUSED, SIGN_IN } from "./admin-file-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("@/lib/blob", () => ({ blobConfigured: () => false, blobAuth: () => ({}) }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const TODAY = "2026-12-20";

let admin = "";
let accounts = "";
let agm = "";
let md = "";
let otherHod = "";
let worker = "";
let nobody = "";
let repairs = "";
let housekeeping = "";
let security = "";
let cleaners = "";
let techVendor = "";
let adviceId = "";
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
const download = async (who: string | null, fileId: string) => {
  current = who ? await userFor(db, who) : null;
  return (await GET(new Request(`http://localhost/api/files/${fileId}`), { params: Promise.resolve({ id: fileId }) } as never)).status;
};
const historyOf = (id: string) => db.select().from(admHistory).where(eq(admHistory.entityId, id)).orderBy(admHistory.id);
const expenseIn = (over: Partial<Parameters<typeof addExpense>[2]> = {}) => ({ spaceId: null as string | null, headId: repairs, spentOn: "2026-12-10", amount: "1,000", narration: "", fileId: null as string | null, ...over });
let n = 0;
const billIn = (over: Partial<Parameters<typeof addVendorBill>[2]> = {}) => ({ vendorId: cleaners, serviceId: housekeeping, month: "2026-11-01", billNo: `R-${++n}`, billDate: "2026-12-01", amount: "12,500", narration: "", fileId: null as string | null, adviceNo: "", ...over });
const changeOf = (e: { spaceId: string | null; headId: string; spentOn: string; amountPaise: number; narration: string; fileId: string | null }, over: Partial<Parameters<typeof addExpense>[2]> = {}) => ({
  spaceId: e.spaceId,
  headId: e.headId,
  spentOn: e.spentOn,
  amount: String(e.amountPaise / 100),
  narration: e.narration,
  fileId: e.fileId,
  ...over,
});

afterAll(async () => {
  current = null;
  await setAdmin(true);
  await pool.end();
});

describe.skipIf(skip)("Admin A4 and A5: what the retest found (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    admin = await person(db, "Retest Admin Tester");
    accounts = await person(db, "Retest Accounts Tester");
    agm = await person(db, "Retest AGM Tester");
    md = await person(db, "Retest MD Tester");
    otherHod = await person(db, "Retest Other Head Tester");
    worker = await person(db, "Retest Worker Tester");
    nobody = await person(db, "Retest Nobody Tester");
    await giveRole(db, admin, "Admin");
    await giveLevel(db, accounts, 11);
    await giveLevel(db, agm, 12);
    await giveLevel(db, md, 13);
    await giveLevel(db, otherHod, 4);
    await giveLevel(db, worker, 6);
    await inDepartment(db, admin, d.code);
    await inDepartment(db, otherHod, "ENV");
    await inDepartment(db, worker, d.code);
    await setAdmin(true);
    repairs = (await saveExpenseHead(db, admin, { name: "Repairs", isActive: true })).id;
    housekeeping = (await saveBillService(db, admin, { name: "Housekeeping", isActive: true })).id;
    security = (await saveBillService(db, admin, { name: "Security", isActive: true })).id;
    const [v1, v2] = await db.insert(s.vendors).values([{ name: "Demo Cleaners" }, { name: "Demo Tech Vendor" }]).returning();
    cleaners = v1.id;
    techVendor = v2.id;
    await db.insert(purVendorProfiles).values([{ vendorId: cleaners, status: "APPROVED" }, { vendorId: techVendor, status: "APPROVED" }]);
    await db.insert(purVendorServices).values([{ vendorId: cleaners, label: "Housekeeping and cleaning" }, { vendorId: techVendor, label: "IT" }]);
    const org = await createOrganization(db, { name: "Org Retest Test", code: "RTT" });
    const [auth] = await db.insert(pa.paAuthorities).values({ orgId: org.id, name: "Demo Authority", email: "authority@retest.example" }).returning();
    const [req] = await db
      .insert(pa.paRequests)
      .values({ orgId: org.id, requestType: "PAYMENT_ADVICE", serialNo: "RTT/0001", financialYear: "2026-27", status: "APPROVED", formDate: "2026-12-01", payeeName: "Demo Cleaners", payeeAddress: "Demo Lane", billNo: "B1", billDate: "2026-12-01", amount: "12500.00", natureOfExpenditure: "Housekeeping", paymentMode: "NEFT", submittedByName: "Demo Person", submittedByEmail: "person@retest.example", submittedByDepartment: "Admin", recommendingAuthorityId: auth.id, submittedAt: new Date("2026-12-01T10:00:00Z") })
      .returning();
    adviceId = req.id;
  }, 240_000);

  describe("Medium: History keeps the old narration and the old bill (both issues)", () => {
    it("an expense: the old and the new narration are in History in full, even when long", async () => {
      const long = "Demo narration. ".repeat(110).trim(); // 1,759 letters
      const e = await addExpense(db, admin, expenseIn({ narration: "Demo tap repair" }), TODAY);
      const cur = (await expenseRowsIn(db, { start: "2026-12-01", end: "2027-01-01" })).find((r) => r.id === e.id)!;
      await changeExpense(db, admin, e.id, changeOf({ ...cur, amountPaise: cur.amountPaise }, { narration: "Demo tap and washer repair" }), "Demo: more detail", TODAY);
      await changeExpense(db, admin, e.id, changeOf({ ...cur, amountPaise: cur.amountPaise }, { narration: long }), "Demo: a long one", TODAY);
      await changeExpense(db, admin, e.id, changeOf({ ...cur, amountPaise: cur.amountPaise }, { narration: "" }), "Demo: taken out", TODAY);
      const h = (await historyOf(e.id)).map((x) => x.detail);
      expect(h[1]).toBe('Changed the expense: narration changed from "Demo tap repair" to "Demo tap and washer repair".');
      expect(h[2]).toBe(`Changed the expense: narration changed from "Demo tap and washer repair" to "${long}".`);
      expect(h[2].length).toBeGreaterThan(1000);
      expect(h[3]).toBe(`Changed the expense: narration removed (it was "${long}").`);
    });

    it("an expense: the old bill stays with the change and opens with the same right as the bill itself", async () => {
      const first = await demoFile(db, "exp-first");
      const second = await demoFile(db, "exp-second");
      const e = await addExpense(db, admin, expenseIn({ fileId: first }), TODAY);
      const cur = (await expenseRowsIn(db, { start: "2026-12-01", end: "2027-01-01" })).find((r) => r.id === e.id)!;
      // Before any change the only bill is the first one; it opens for Admin.
      expect(await download(admin, first)).toBe(ALLOWED);
      await changeExpense(db, admin, e.id, changeOf(cur, { fileId: second }), "Demo: the right bill", TODAY);
      const changed = (await historyOf(e.id)).at(-1)!;
      expect(changed.detail).toMatch(/bill replaced \(the old bill stays in History\)/);
      expect(changed.fileId).toBe(first);
      // the row shows it to the screen
      expect((await expenseRowsIn(db, { start: "2026-12-01", end: "2027-01-01" })).find((r) => r.id === e.id)!.history.at(-1)!.fileId).toBe(first);
      // The old bill opens for whoever may see Admin's pages, and for no one else, and not while Admin is off.
      for (const who of [admin, accounts, agm, md]) expect(await download(who, first), who).toBe(ALLOWED);
      for (const who of [otherHod, worker, nobody]) expect(await download(who, first), who).toBe(REFUSED);
      expect(await download(null, first)).toBe(SIGN_IN);
      await setAdmin(false);
      for (const who of [admin, accounts, md]) expect(await download(who, first), who).toBe(REFUSED);
      await setAdmin(true);
      // the new bill is unchanged
      expect(await download(admin, second)).toBe(ALLOWED);
      // A later change of something else keeps no file; removing the bill keeps the one that was there (the second); both old bills open.
      await changeOf(cur, {});
      await changeExpense(db, admin, e.id, changeOf({ ...cur, fileId: second }, { amount: "1,100" }), "Demo: amount", TODAY);
      expect((await historyOf(e.id)).at(-1)!.fileId).toBeNull();
      await changeExpense(db, admin, e.id, changeOf({ ...cur, fileId: second }, { amount: "1,100", fileId: null }), "Demo: no bill after all", TODAY);
      const removed = (await historyOf(e.id)).at(-1)!;
      expect(removed.detail).toMatch(/bill removed \(the old bill stays in History\)/);
      expect(removed.fileId).toBe(second);
      for (const f of [first, second]) for (const who of [admin, accounts, agm, md]) expect(await download(who, f), f).toBe(ALLOWED);
      for (const f of [first, second]) for (const who of [otherHod, worker, nobody]) expect(await download(who, f), f).toBe(REFUSED);
    });

    it("a vendor bill: the old and the new narration, and the old file, stay in History; the old file opens with the same right", async () => {
      const first = await demoFile(db, "bill-first");
      const second = await demoFile(db, "bill-second");
      const b = await addVendorBill(db, admin, billIn({ narration: "Demo first words", fileId: first }), TODAY);
      const cur = (await db.select().from(admVendorBills).where(eq(admVendorBills.id, b.id)))[0];
      const same = { vendorId: cur.vendorId, serviceId: cur.serviceId, month: cur.month, billNo: cur.billNo, billDate: cur.billDate, amount: String(cur.amountPaise / 100), adviceNo: "" };
      await reviseVendorBill(db, admin, b.id, { ...same, narration: "Demo second words", fileId: second }, "Demo: the right file", TODAY);
      const revised = (await historyOf(b.id)).at(-1)!;
      expect(revised.detail).toContain('narration changed from "Demo first words" to "Demo second words"');
      expect(revised.detail).toContain("bill file replaced (the old file stays in History)");
      expect(revised.fileId).toBe(first);
      expect((await vendorBillRowsIn(db, { start: "2026-11-01", end: "2026-12-01" })).find((r) => r.id === b.id)!.history.at(-1)!.fileId).toBe(first);
      for (const who of [admin, accounts, agm, md]) expect(await download(who, first), who).toBe(ALLOWED);
      for (const who of [otherHod, worker, nobody]) expect(await download(who, first), who).toBe(REFUSED);
      expect(await download(null, first)).toBe(SIGN_IN);
      await setAdmin(false);
      expect(await download(admin, first)).toBe(REFUSED);
      await setAdmin(true);
      // removing the file keeps the one that was there; changing only the amount keeps none
      await reviseVendorBill(db, admin, b.id, { ...same, amount: "13,000", narration: "Demo second words", fileId: second }, "Demo: amount", TODAY);
      expect((await historyOf(b.id)).at(-1)!.fileId).toBeNull();
      await reviseVendorBill(db, admin, b.id, { ...same, amount: "13,000", narration: "", fileId: null }, "Demo: taken out", TODAY);
      const out = (await historyOf(b.id)).at(-1)!;
      expect(out.detail).toContain('narration removed (it was "Demo second words")');
      expect(out.fileId).toBe(second);
      expect(await download(md, second)).toBe(ALLOWED);
    });

    it("a file that was never attached to an expense or a bill, or only to another kind of History, still opens for nobody", async () => {
      const loose = await demoFile(db, "loose-retest");
      for (const who of [admin, accounts]) expect(await download(who, loose), who).toBe(REFUSED);
      // an Admin History entry of another kind (a tenant note, say) that names a file does not make it open through this rule
      const [tenantLike] = await db.select({ id: s.appUsers.id }).from(s.appUsers).limit(1);
      await db.insert(admHistory).values({ entityKind: "tenant", entityId: tenantLike.id, action: "note", detail: "Demo", byName: "Demo", fileId: loose });
      for (const who of [admin, accounts]) expect(await download(who, loose), who).toBe(REFUSED);
    });
  });

  describe("Low: a date a long way back (issue #189 and #190)", () => {
    it("an expense dated in the year 0206 is refused; the day exactly five years back is kept and the day before it is not", async () => {
      expect(await reasonOf(addExpense(db, admin, expenseIn({ spentOn: "0206-12-01" }), TODAY))).toMatch(/more than 5 years ago\. Please check the year/);
      expect(await reasonOf(addExpense(db, admin, expenseIn({ spentOn: "2021-12-19" }), TODAY))).toMatch(/more than 5 years ago/);
      const kept = await addExpense(db, admin, expenseIn({ spentOn: "2021-12-20" }), TODAY);
      expect((await historyOf(kept.id)).length).toBe(1);
      // changing an expense to such a date is refused too
      expect(await reasonOf(changeExpense(db, admin, kept.id, expenseIn({ spentOn: "0206-12-01" }), "Demo: a typing slip", TODAY))).toMatch(/more than 5 years ago/);
    });

    it("a bill dated in the year 0206, or covering a month then, is refused; a bill covering the month five years back is kept", async () => {
      expect(await reasonOf(addVendorBill(db, admin, billIn({ billDate: "0206-12-01" }), TODAY))).toMatch(/The date of a bill is more than 5 years ago/);
      expect(await reasonOf(addVendorBill(db, admin, billIn({ month: "0206-12-01" }), TODAY))).toMatch(/The month a bill covers is more than 5 years ago/);
      expect(await reasonOf(addVendorBill(db, admin, billIn({ month: "2021-11-01" }), TODAY))).toMatch(/more than 5 years ago/);
      expect(await reasonOf(addVendorBill(db, admin, billIn({ month: "2021-12-01", billDate: "2021-12-20" }), TODAY))).toBe("");
    });
  });

  describe("Low: the refusal names what was tried (issue #189)", () => {
    it("the head of another department adding or changing an expense, a bill, a rent bill or a reading is told so, in those words", async () => {
      const actions = await import("@/lib/actions/admin-expenses");
      const bills = await import("@/lib/actions/admin-vendor-bills");
      const rent = await import("@/lib/actions/admin-bills");
      const rates = await import("@/lib/actions/admin-rates");
      const space = await import("@/lib/actions/admin-tenants");
      current = await userFor(db, otherHod);
      const none = "00000000-0000-4000-8000-000000000000";
      expect(sentence(await actions.addExpenseAction({ spaceId: null, headId: repairs, spentOn: "2026-12-10", amount: "100", narration: "", fileId: null }))).toBe("Only the Admin department can add or change expenses.");
      expect(sentence(await actions.changeExpenseAction(none, { spaceId: null, headId: repairs, spentOn: "2026-12-10", amount: "100", narration: "", fileId: null }, "Demo reason"))).toBe("Only the Admin department can add or change expenses.");
      expect(sentence(await bills.addVendorBillAction(billIn()))).toBe("Only the Admin department can add or revise housekeeping and security bills.");
      expect(sentence(await rent.makeRentDraftsAction({ month: "2026-11-01" }))).toBe("Only the Admin department can make or change rent bills.");
      expect(sentence(await rates.addMeterReadingAction({ agreementId: none, readOn: "2026-12-01", reading: "10", note: "" }))).toBe("Only the Admin department can add or correct meter readings.");
      // tenants, spaces and agreements keep their own sentence
      expect(sentence(await space.saveSpaceAction({ name: "Demo Other Dept Space", areaSqFt: "", location: "", notes: "", isActive: true }))).toBe("Only the Admin department can change tenants, spaces and agreements.");
    });
  });

  describe("Low: the vendor warning compares whole words (issue #190)", () => {
    it("a vendor Purchase lists for IT is not listed for Security; a vendor listed for housekeeping and cleaning is listed for Housekeeping", async () => {
      const r = await addVendorBill(db, admin, billIn({ vendorId: techVendor, serviceId: security }), TODAY);
      expect(r.warnings).toEqual(["This vendor is not listed for Security in Purchase."]);
      const ok = await addVendorBill(db, admin, billIn({ vendorId: cleaners, serviceId: housekeeping, month: "2026-06-01" }), TODAY);
      expect(ok.warnings).toEqual([]);
    });
  });

  describe("Low: Paid on is the day in India, written like the other dates (issue #190)", () => {
    it("a payment marked at 2 am India time on 10 December shows 10 Dec 2026", async () => {
      const b = await addVendorBill(db, admin, billIn({ month: "2026-07-01", adviceNo: "RTT/0001" }), TODAY);
      await db.update(pa.paRequests).set({ status: "APPROVED", paymentDoneAt: new Date("2026-12-09T20:30:00Z") }).where(eq(pa.paRequests.id, adviceId));
      const row = (await vendorBillRowsIn(db, { start: "2026-07-01", end: "2026-08-01" })).find((r) => r.id === b.id)!;
      expect(row.adviceState).toBe("Paid on 10 Dec 2026");
    });
  });
});
