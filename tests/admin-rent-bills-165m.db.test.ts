/**
 * Admin's monthly rent bill, the two Mediums of Issue #165 that were still open after 8f54595, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_admin165m npx vitest run --project db tests/admin-rent-bills-165m.db.test.ts
 *
 * - a GST number typed on a rent bill draft is not lost when the bill is raised: the company only fills an empty number; a draft whose number is not the
 *   company's is not raised until the two are the same; Refresh takes the company's number when it has one and leaves a typed number when it has none;
 * - a meter reading added or corrected after a bill is raised leaves no unit on no bill and none on two: the next bill starts from the reading the last raised
 *   bill ended on, a month never takes units a later raised bill has, a draft that overlaps a raised bill is not raised, and adding a reading inside a billed
 *   month says so in plain words.
 * Every name is a made-up "Demo ..."; the numbers are invented (ten rupees a unit).
 */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { saveBillSettings } from "@/db/admin-bill-settings";
import { addMeterReading, correctMeterReading, setupElectricity } from "@/db/admin-rate-writer";
import { addElectricityToBill, leaveElectricityOut, makeRentDrafts, refreshRentBill } from "@/db/admin-rent-bill-writer";
import { addAgreement, saveSpace, saveTenant } from "@/db/admin-tenant-writer";
import { applyInvoiceCancel, docForm, raiseInvoiceDoc, saveInvoiceDraft } from "@/db/invoicing-doc-writer";
import { saveInvoiceSettings, saveNumberRule } from "@/db/invoicing-settings-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admRentBills } from "@/db/schema-admin";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { BASE_SETTINGS } from "./invoicing-fixtures";
import { giveLevel, giveRole, inDepartment, person } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const TODAY = "2026-12-05";
const GST_A = "27AAAAA0000A1Z5";
const GST_B = "27AAAAA0000A2Z4";

let adminRole = "";
let finance = "";

const billOf = async (agreementId: string, month: string) => (await db.select().from(admRentBills).where(and(eq(admRentBills.agreementId, agreementId), eq(admRentBills.month, month))))[0];
const docOf = async (id: string) => (await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, id)))[0];
const linesOf = (id: string) => db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, id)).orderBy(s.invoiceDocLines.lineNo);
const formOf = async (id: string) => docForm(await docOf(id), await linesOf(id));
/** The bill of a month as a person cancels it in Invoicing once the approval is given (the step the approval table ends with). */
const cancelBill = (docId: string) => db.transaction((tx) => applyInvoiceCancel(tx, docId, "Made for the wrong month (demo)", finance));
const billOfDoc = async (docId: string) => (await db.select().from(admRentBills).where(eq(admRentBills.docId, docId)))[0];
const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

/** A tenant with a space and an agreement; electricity by the meter at ten rupees a unit when `meter` is given. */
async function make(name: string, o: { gstin?: string; meter?: boolean } = {}) {
  const tenant = (await saveTenant(db, adminRole, { name, contactName: "", phone: "", email: "", pan: "", gstin: o.gstin ?? "", address: "Demo Lane 1, Demo Town" })).id;
  const space = (await saveSpace(db, adminRole, { name: `${name} room`, areaSqFt: "", location: "", notes: "", isActive: true })).id;
  const agreement = (await addAgreement(db, adminRole, { tenantId: tenant, spaceId: space, agreementNo: `M-${name.slice(-4)}`, startsOn: "2026-09-01", endsOn: "2027-12-31", areaSqFt: "", monthlyRent: "10000", notes: "" } as never)).id;
  if (o.meter) await setupElectricity(db, adminRole, { agreementId: agreement, mode: "METER", monthlyAmount: "", unitRate: "10", from: "2026-09-01" });
  return { tenant, agreement };
}
const read = (agreementId: string, readOn: string, reading: string) => addMeterReading(db, adminRole, { agreementId, readOn, reading, note: "" });
const draftFor = async (agreementId: string, month: string) => (await makeRentDrafts(db, adminRole, { month, agreementIds: [agreementId] }, TODAY)).made[0];
/** The electricity line of a draft: what it charges (rupees) and what it says. */
const electricity = async (docId: string) => {
  const l = (await linesOf(docId))[1];
  return l ? { rupees: Number(l.unitPrice), text: l.description } : null;
};

afterAll(async () => {
  await pool.end();
});

describe.skipIf(skip)("Admin rent bills: the two open Mediums of Issue #165 (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminRole = await person(db, "M165 Admin Tester");
    finance = await person(db, "M165 Finance Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, finance, 11);
    await inDepartment(db, adminRole, d.code);
    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    await saveInvoiceSettings(db, BASE_SETTINGS as never);
    await saveNumberRule(db, "TAX_INVOICE", { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 });
    await saveBillSettings(db, { deptCode: d.code, placeOfSupplyCode: "27", rentHsnSac: "99900001", rentGstPct: 18, electricityHsnSac: "99900002", electricityGstPct: 0, creditDays: null });
  }, 240_000);

  describe("Medium 1: a GST number typed on the draft", () => {
    it("is kept when the bill is raised: the company has no number, the draft has one typed and saved, and the raised invoice carries it", async () => {
      const a = await make("Demo M165 Typed Gst");
      const made = await draftFor(a.agreement, "2026-10-01");
      expect((await formOf(made.docId)).billTo.gstin).toBe("");
      const form = await formOf(made.docId);
      await saveInvoiceDraft(db, made.docId, { ...form, billTo: { ...form.billTo, gstin: GST_A, gstRegistered: true, stateCode: "27", stateName: "Maharashtra" } }, finance, TODAY);
      await raiseInvoiceDoc(db, made.docId, finance, TODAY);
      expect((await formOf(made.docId)).billTo).toMatchObject({ gstin: GST_A, gstRegistered: true, stateCode: "27" });
      expect(await docOf(made.docId)).toMatchObject({ status: "RAISED", unregisteredBuyer: false });
    });

    it("a draft with no number still takes the company's number when it is raised, as before", async () => {
      const a = await make("Demo M165 Company Gst", { gstin: GST_A });
      const made = await draftFor(a.agreement, "2026-10-01");
      const form = await formOf(made.docId);
      await saveInvoiceDraft(db, made.docId, { ...form, billTo: { ...form.billTo, gstin: "", gstRegistered: false }, shipTo: { ...form.shipTo, gstin: "", gstRegistered: false } }, finance, TODAY);
      await raiseInvoiceDoc(db, made.docId, finance, TODAY);
      expect((await formOf(made.docId)).billTo.gstin).toBe(GST_A);
    });

    it("a draft whose number is not the company's is not raised, with both numbers named; Refresh takes the company's and then it can be raised", async () => {
      const a = await make("Demo M165 Two Numbers", { gstin: GST_A });
      const made = await draftFor(a.agreement, "2026-10-01");
      const form = await formOf(made.docId);
      await saveInvoiceDraft(db, made.docId, { ...form, billTo: { ...form.billTo, gstin: GST_B }, shipTo: { ...form.shipTo, gstin: GST_B } }, finance, TODAY);
      const refused = await reasonOf(raiseInvoiceDoc(db, made.docId, finance, TODAY));
      expect(refused).toContain(GST_A);
      expect(refused).toContain(GST_B);
      expect(refused).toMatch(/not the same as the company's.*cannot be corrected.*press Refresh/);
      expect((await docOf(made.docId)).status).toBe("DRAFT");
      const r = await refreshRentBill(db, (await billOf(a.agreement, "2026-10-01")).id, adminRole, TODAY);
      expect(r.changes.join(" ")).toMatch(/buyer's GST number/);
      expect((await formOf(made.docId)).billTo.gstin).toBe(GST_A);
      await raiseInvoiceDoc(db, made.docId, finance, TODAY);
      expect((await formOf(made.docId)).billTo.gstin).toBe(GST_A);
    });

    it("Refresh leaves a typed number alone when the company has none", async () => {
      const a = await make("Demo M165 Refresh Typed");
      const made = await draftFor(a.agreement, "2026-10-01");
      const form = await formOf(made.docId);
      await saveInvoiceDraft(db, made.docId, { ...form, billTo: { ...form.billTo, gstin: GST_A, gstRegistered: true, stateCode: "27", stateName: "Maharashtra" } }, finance, TODAY);
      const r = await refreshRentBill(db, (await billOf(a.agreement, "2026-10-01")).id, adminRole, TODAY);
      expect(r.changes.join(" ")).not.toMatch(/GST number/);
      expect((await formOf(made.docId)).billTo).toMatchObject({ gstin: GST_A, gstRegistered: true });
    });
  });

  describe("Medium 2: a reading added or corrected after a bill is raised", () => {
    it("(a) a reading added inside a raised month: December starts where November's bill ended, so no unit is on no bill, and the person is told", async () => {
      const a = await make("Demo M165 Units Added", { meter: true });
      await read(a.agreement, "2026-10-31", "1000");
      await read(a.agreement, "2026-11-20", "1200");
      const nov = await draftFor(a.agreement, "2026-11-01");
      expect((await electricity(nov.docId))?.rupees).toBe(2000);
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      expect(await billOf(a.agreement, "2026-11-01")).toMatchObject({ meterFromReading: "1000.00", meterFromOn: "2026-10-31", meterToReading: "1200.00", meterToOn: "2026-11-20" });
      // 1300 is added for 30 Nov after November was raised: the person is told, in plain words.
      const added = await read(a.agreement, "2026-11-30", "1300");
      expect(added.warning).toMatch(/rent bill of November 2026 is already raised, up to meter 1200 \(read on 20 Nov 2026\).*does not change.*next bill.*none is lost/);
      await read(a.agreement, "2026-12-04", "1450");
      const dec = await draftFor(a.agreement, "2026-12-01");
      // 1450 - 1200 = 250 units = 2500 rupees (the old rule gave 1450 - 1300 = 150 units: 100 units on no bill).
      expect((await electricity(dec.docId))?.rupees).toBe(2500);
      expect((await electricity(dec.docId))?.text).toMatch(/250 units .*\(meter 1200\.00 on 20 Nov 2026 to 1450\.00 on 4 Dec 2026\)/);
      expect(dec.warnings.join(" ")).toMatch(/starts from meter 1200\.00 on 20 Nov 2026, where the raised bill of November 2026 ended.*30 Nov 2026 \(1300\.00\)/);
      expect(await billOf(a.agreement, "2026-12-01")).toMatchObject({ meterFromReading: "1200.00", meterToReading: "1450.00" });
    });

    it("(b) units already on a later raised bill are not put on an earlier month's draft: it waits, and can be settled by leaving the electricity out with a reason", async () => {
      const a = await make("Demo M165 Units Twice", { meter: true });
      await read(a.agreement, "2026-10-31", "1000");
      const nov = await draftFor(a.agreement, "2026-11-01"); // no reading in November: held
      expect(nov.electricityPending).toBe(true);
      await read(a.agreement, "2026-12-04", "1300");
      const dec = await draftFor(a.agreement, "2026-12-01");
      expect((await electricity(dec.docId))?.rupees).toBe(3000); // the whole stretch, 1000 to 1300
      await raiseInvoiceDoc(db, dec.docId, finance, TODAY);
      // 1200 is added for 30 Nov: the person is told that the December bill already has those units.
      const added = await read(a.agreement, "2026-11-30", "1200");
      expect(added.warning).toMatch(/raised bill of December 2026 already starts from meter 1000.*billed there.*leave its electricity out/);
      const bill = await billOf(a.agreement, "2026-11-01");
      // November cannot take them (the old rule billed 1000 to 1200 again: 200 units on two bills).
      const refused = await reasonOf(addElectricityToBill(db, bill.id, adminRole, TODAY));
      expect(refused).toMatch(/overlap the bill of December 2026.*already raised and starts from meter 1000\.00.*Leave the electricity out of this draft and say why/);
      expect((await linesOf(nov.docId)).length).toBe(1);
      const r = await refreshRentBill(db, bill.id, adminRole, TODAY);
      expect(r.kept.join(" ")).toMatch(/overlap the bill of December 2026/);
      // Leaving it out, with the reason, settles the hold and the draft can be raised.
      await leaveElectricityOut(db, bill.id, "Its units are on the December bill (demo).", adminRole, TODAY);
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      expect((await docOf(nov.docId)).status).toBe("RAISED");
    });

    it("(c) a reading corrected inside a raised month: the raised bill keeps what it billed, the next bill takes the difference, and the person is told", async () => {
      const a = await make("Demo M165 Units Corrected", { meter: true });
      await read(a.agreement, "2026-10-31", "1000");
      const r200 = await read(a.agreement, "2026-11-20", "1200");
      const nov = await draftFor(a.agreement, "2026-11-01");
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      const fixed = await correctMeterReading(db, adminRole, { id: r200.id, reading: "1250", reason: "Read wrongly the first time (demo)" });
      expect(fixed.warning).toMatch(/rent bill of November 2026 is already raised, up to meter 1200/);
      expect((await electricity(nov.docId))?.rupees).toBe(2000); // the raised bill never changes
      await read(a.agreement, "2026-12-04", "1400");
      const dec = await draftFor(a.agreement, "2026-12-01");
      // 1400 - 1200 = 200 units (the old rule: 1400 - 1250 = 150 units, so 50 units were on no bill).
      expect((await electricity(dec.docId))?.rupees).toBe(2000);
      expect(dec.warnings.join(" ")).toMatch(/starts from meter 1200\.00 on 20 Nov 2026.*20 Nov 2026 \(1250\.00\) was added or changed after that bill was raised/);
    });

    it("a reading in a month with no raised bill says nothing", async () => {
      const a = await make("Demo M165 No Warning", { meter: true });
      expect((await read(a.agreement, "2026-10-31", "1000")).warning).toBeNull();
      const nov = await draftFor(a.agreement, "2026-11-01");
      expect(nov.electricityPending).toBe(true);
      expect((await read(a.agreement, "2026-11-20", "1100")).warning).toBeNull();
    });

    it("a draft that overlaps a raised bill is not raised: the stale December draft (made before November was refreshed) starts below where November now ends", async () => {
      const a = await make("Demo M165 Stale Draft", { meter: true });
      await read(a.agreement, "2026-10-31", "1000");
      await read(a.agreement, "2026-11-20", "1200");
      await read(a.agreement, "2026-12-04", "1400");
      const nov = await draftFor(a.agreement, "2026-11-01"); // 1000 to 1200
      const dec = await draftFor(a.agreement, "2026-12-01"); // 1200 to 1400
      expect([(await electricity(nov.docId))?.rupees, (await electricity(dec.docId))?.rupees]).toEqual([2000, 2000]);
      // A reading of 1300 is added for 30 Nov; November is refreshed (1000 to 1300) and raised. December is still the old draft.
      await read(a.agreement, "2026-11-30", "1300");
      await refreshRentBill(db, (await billOf(a.agreement, "2026-11-01")).id, adminRole, TODAY);
      expect((await electricity(nov.docId))?.rupees).toBe(3000);
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      // Raising the stale December draft would bill 100 units twice: refused, in plain words.
      const refused = await reasonOf(raiseInvoiceDoc(db, dec.docId, finance, TODAY));
      expect(refused).toMatch(/start from 1200, but the raised bill of November 2026 already ends at 1300.*billed twice.*press Refresh/);
      expect((await docOf(dec.docId)).status).toBe("DRAFT");
      // Refresh, and December runs from 1300 to 1400; it is raised.
      await refreshRentBill(db, (await billOf(a.agreement, "2026-12-01")).id, adminRole, TODAY);
      expect((await electricity(dec.docId))?.rupees).toBe(1000);
      await raiseInvoiceDoc(db, dec.docId, finance, TODAY);
      expect((await docOf(dec.docId)).status).toBe("RAISED");
    });

    it("a CANCELLED raised bill is not the last raised bill: the next bill starts from the readings on file again, and the month can be made again", async () => {
      const a = await make("Demo M165 Cancelled Earlier", { meter: true });
      await read(a.agreement, "2026-10-31", "1000");
      await read(a.agreement, "2026-11-20", "1200");
      const nov = await draftFor(a.agreement, "2026-11-01");
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      await read(a.agreement, "2026-11-30", "1300");
      await read(a.agreement, "2026-12-04", "1450");
      // (While November is raised, December would start from where it ended, 1200: see (a).)
      await cancelBill(nov.docId);
      expect((await docOf(nov.docId)).status).toBe("CANCELLED");
      // November is cancelled: December starts from the last reading before it (1300), and no "raised bill" is named.
      const dec = await draftFor(a.agreement, "2026-12-01");
      expect((await electricity(dec.docId))?.rupees).toBe(1500);
      expect(dec.warnings.join(" ")).not.toMatch(/where the raised bill/);
      expect(await billOfDoc(dec.docId)).toMatchObject({ meterFromReading: "1300.00", meterFromOn: "2026-11-30", meterToReading: "1450.00" });
      // November is made again and takes everything up to its last reading (1000 to 1300): no unit on no bill, none on two.
      const novAgain = await draftFor(a.agreement, "2026-11-01");
      expect((await electricity(novAgain.docId))?.rupees).toBe(3000);
      expect(await billOfDoc(novAgain.docId)).toMatchObject({ meterFromReading: "1000.00", meterToReading: "1300.00" });
      await raiseInvoiceDoc(db, novAgain.docId, finance, TODAY);
      await raiseInvoiceDoc(db, dec.docId, finance, TODAY);
      expect([(await docOf(novAgain.docId)).status, (await docOf(dec.docId)).status]).toEqual(["RAISED", "RAISED"]);
    });

    it("a CANCELLED later bill does not block an earlier month as an overlap: the month takes its units, and a reading added before it gives no warning", async () => {
      const a = await make("Demo M165 Cancelled Later", { meter: true });
      await read(a.agreement, "2026-10-31", "1000");
      const nov = await draftFor(a.agreement, "2026-11-01"); // no reading in November: held
      await read(a.agreement, "2026-12-04", "1300");
      const dec = await draftFor(a.agreement, "2026-12-01");
      await raiseInvoiceDoc(db, dec.docId, finance, TODAY);
      await read(a.agreement, "2026-11-30", "1200");
      const bill = await billOfDoc(nov.docId);
      // While December is raised, November cannot take the units (as in (b)).
      expect(await reasonOf(addElectricityToBill(db, bill.id, adminRole, TODAY))).toMatch(/overlap the bill of December 2026/);
      await cancelBill(dec.docId);
      expect((await docOf(dec.docId)).status).toBe("CANCELLED");
      // December is cancelled: November takes its units (1000 to 1200), and a reading added inside the old stretch says nothing.
      expect((await read(a.agreement, "2026-11-25", "1100")).warning).toBeNull();
      await addElectricityToBill(db, bill.id, adminRole, TODAY);
      expect((await electricity(nov.docId))?.rupees).toBe(2000);
      expect(await billOfDoc(nov.docId)).toMatchObject({ meterFromReading: "1000.00", meterToReading: "1200.00" });
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      expect((await docOf(nov.docId)).status).toBe("RAISED");
      // December made again now starts from November's bill (1200): its 100 units are on neither bill twice.
      const decAgain = await draftFor(a.agreement, "2026-12-01");
      expect((await electricity(decAgain.docId))?.rupees).toBe(1000);
    });

    it("a CANCELLED earlier bill does not stop a stale draft from being raised", async () => {
      const a = await make("Demo M165 Cancelled Stale", { meter: true });
      await read(a.agreement, "2026-10-31", "1000");
      await read(a.agreement, "2026-11-20", "1200");
      await read(a.agreement, "2026-12-04", "1400");
      const nov = await draftFor(a.agreement, "2026-11-01"); // 1000 to 1200
      const dec = await draftFor(a.agreement, "2026-12-01"); // 1200 to 1400
      await read(a.agreement, "2026-11-30", "1300");
      await refreshRentBill(db, (await billOfDoc(nov.docId)).id, adminRole, TODAY);
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      expect(await reasonOf(raiseInvoiceDoc(db, dec.docId, finance, TODAY))).toMatch(/already ends at 1300/);
      await cancelBill(nov.docId);
      // November no longer ends at 1300 on any raised bill, so December's draft has nothing to overlap.
      await raiseInvoiceDoc(db, dec.docId, finance, TODAY);
      expect((await docOf(dec.docId)).status).toBe("RAISED");
    });

    it("a bill made the ordinary way, month after month, is not held up by the new rules", async () => {
      const a = await make("Demo M165 Ordinary", { meter: true });
      for (const [day, value] of [["2026-09-30", "500"], ["2026-10-31", "600"], ["2026-11-30", "750"]] as const) await read(a.agreement, day, value);
      const oct = await draftFor(a.agreement, "2026-10-01");
      await raiseInvoiceDoc(db, oct.docId, finance, TODAY);
      const nov = await draftFor(a.agreement, "2026-11-01");
      expect([(await electricity(oct.docId))?.rupees, (await electricity(nov.docId))?.rupees]).toEqual([1000, 1500]);
      expect(nov.warnings.join(" ")).not.toMatch(/where the raised bill/);
      await raiseInvoiceDoc(db, nov.docId, finance, TODAY);
      expect((await docOf(nov.docId)).status).toBe("RAISED");
    });
  });
});
