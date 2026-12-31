/**
 * Invoicing (Module 7), correction pass, stage 3: the SAC code of each facility, the payment days a new invoice starts with, the buyer's
 * order line ("NA" when there is none), and the logo in the heading, against a real database. Run it on its OWN test database, because
 * database tests drop and rebuild the one they use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invoicing_s3 npx vitest run tests/invoicing-settings-docs.db.test.ts
 *
 * (The financial-year start month, the logo's file rules and the settings limits are in tests/invoicing-module7.db.test.ts; the
 * "nothing printed until the IRN is typed in" rule is in tests/invoicing-docs.db.test.ts.)
 */
import { and, eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook, which History reads
import { creditDaysFor, formFromSalesOrder, raiseInvoiceDoc, startInvoiceDraft } from "@/db/invoicing-doc-writer";
import { facilityCodesOf, listFacilityCodes, saveFacilityCode } from "@/db/invoicing-facility-codes";
import { importTaxCodes, previewTaxCodes, saveInvoiceSettings, saveTaxCode } from "@/db/invoicing-settings-writer";
import { confirmSalesOrder, startSalesOrder } from "@/db/invoicing-so-writer";
import * as s from "@/db/schema";
import { getInvoicePdfModel } from "@/lib/invoicing-pdf-data";
import { readTaxCodeSheet } from "@/lib/invoicing/tax-codes-excel";
import { renderInvoicePdf } from "@/lib/pdf/invoice-render";
import { BASE_SETTINGS, makeKit } from "./invoicing-fixtures";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

/** A one-pixel PNG, as a data address: what the PDF loader hands the heading. */
const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const imagesIn = (pdf: Uint8Array) => (Buffer.from(pdf).toString("latin1").match(/\/Subtype\s*\/Image/g) ?? []).length;

const history = async (id: string) => (await db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, "invoice_setting"), eq(s.activityLog.entityId, id))).orderBy(s.activityLog.id)).map((r) => r.summary);

describe.skipIf(skip)("Invoicing correction, stage 3: facility SAC codes, payment days, buyer's order, logo (database)", () => {
  let kit: Awaited<ReturnType<typeof makeKit>>;
  let salt: string;
  let utm: string;

  const facility = async (name: string, dept = "ENV") => {
    const [f] = await db.select({ id: s.quoteFacilities.id }).from(s.quoteFacilities).where(and(eq(s.quoteFacilities.deptCode, dept), eq(s.quoteFacilities.name, name)));
    if (f) return f.id;
    return (await db.insert(s.quoteFacilities).values({ deptCode: dept, name, ratePerHour: "1000.00" }).returning({ id: s.quoteFacilities.id }))[0].id;
  };
  const orderLines = async (soId: string) => (await db.select().from(s.salesOrderLines).where(eq(s.salesOrderLines.salesOrderId, soId)).orderBy(s.salesOrderLines.lineNo)).map((l) => [l.hsnSac, Number(l.gstPct)]);

  beforeAll(async () => {
    kit = await makeKit(db);
    await saveTaxCode(db, { deptCode: "", name: "Demo salt spray service", code: "998346", uom: "HRS", gstRate: "18", isActive: true });
    await saveTaxCode(db, { deptCode: "", name: "Demo tensile service", code: "998347", uom: "HRS", gstRate: "12", isActive: true });
    salt = await facility("Salt spray chamber");
    utm = await facility("UTM 100 kN");
  }, 240_000);
  afterAll(() => pool.end());

  describe("the SAC code of each facility", () => {
    it("Accounts assigns a code from the HSN / SAC list; a code that is not in the list is refused; an empty code takes it away; each change is in History", async () => {
      await expect(saveFacilityCode(db, utm, "999999")).rejects.toThrow(/not in the HSN \/ SAC list/);
      await expect(saveFacilityCode(db, utm, "9".repeat(21))).rejects.toThrow(/under 20 characters/);
      await expect(saveFacilityCode(db, "00000000-0000-4000-8000-000000000000", "998346")).rejects.toThrow(/could not be found/);
      await saveFacilityCode(db, utm, " 99 8347 ");
      let rows = await listFacilityCodes(db);
      expect(rows.find((r) => r.id === utm)).toMatchObject({ name: "UTM 100 kN", deptCode: "ENV", code: "998347", gstRate: "12.00" });
      expect(rows.find((r) => r.id === salt)).toMatchObject({ code: "", gstRate: "" });
      await saveFacilityCode(db, utm, "998347"); // the same again: nothing new in History
      await saveFacilityCode(db, utm, "");
      rows = await listFacilityCodes(db);
      expect(rows.find((r) => r.id === utm)?.code).toBe("");
      await saveFacilityCode(db, utm, ""); // nothing to take away
      const log = await history("invoicing");
      expect(log.filter((l) => /SAC code of the facility UTM 100 kN \(ENV\) to 998347/.test(l))).toHaveLength(1);
      expect(log.filter((l) => /Took away the SAC code of the facility UTM 100 kN/.test(l))).toHaveLength(1);
    });

    it("a sales order line takes the code of the facility it used and the code's GST rate; a facility with no code never takes the usual one: the order and the invoice wait for it (Issue #164)", async () => {
      await saveFacilityCode(db, utm, "998347");
      try {
        const q = await kit.acceptedQuotation();
        await db.update(s.quotations).set({ taxRate: null }).where(eq(s.quotations.id, q.id)); // the quotation has no rate of its own
        const { id } = await startSalesOrder(db, q.id, kit.rita.id);
        expect(await orderLines(id)).toEqual([["", 18], ["998347", 12]]); // salt spray has no code; UTM: its own code and rate
        await expect(confirmSalesOrder(db, id, kit.rita.id)).rejects.toThrow(/Line 1 \(Salt spray.*HSN\/SAC code needed\. Please type the code on the line\. A sales order needs it on every line/);
        await db.update(s.salesOrderLines).set({ hsnSac: "84661010" }).where(and(eq(s.salesOrderLines.salesOrderId, id), eq(s.salesOrderLines.lineNo, 1)));
        await expect(confirmSalesOrder(db, id, kit.rita.id)).resolves.toMatchObject({ number: expect.any(String) });
        // An order without a code (made final before this rule) gives an invoice draft without it, and the invoice is refused.
        await db.update(s.salesOrderLines).set({ hsnSac: "" }).where(and(eq(s.salesOrderLines.salesOrderId, id), eq(s.salesOrderLines.lineNo, 1)));
        const inv = await startInvoiceDraft(db, id, "TAX", kit.rita.id);
        await expect(raiseInvoiceDoc(db, inv.id, kit.rita.id)).rejects.toThrow(/Line 1 .*HSN\/SAC code needed.*A tax invoice needs it on every line/);
        // The code typed on the quotation's line reaches the order.
        const typed = await kit.acceptedQuotation();
        const [first] = await db.select().from(s.quotationItems).where(eq(s.quotationItems.quotationId, typed.id)).orderBy(s.quotationItems.sortOrder);
        await db.update(s.quotationItems).set({ hsnSac: "84661010" }).where(eq(s.quotationItems.id, first.id));
        expect((await orderLines((await startSalesOrder(db, typed.id, kit.rita.id)).id))[0][0]).toBe("84661010");
      } finally {
        await saveFacilityCode(db, utm, "");
      }
    });

    it("once the facility has its code, the order takes it", async () => {
      await saveFacilityCode(db, await facility("Salt spray chamber", "ENV"), "998346");
      const { id } = await startSalesOrder(db, (await kit.acceptedQuotation()).id, kit.rita.id);
      expect((await orderLines(id))[0][0]).toBe("998346");
    });

    it("the rate the customer was quoted wins: a quotation with its own tax rate keeps it on every line, whatever the code's rate", async () => {
      await saveFacilityCode(db, utm, "998347");
      try {
        const q = await kit.acceptedQuotation(); // taxRate 18
        const { id } = await startSalesOrder(db, q.id, kit.rita.id);
        expect(await orderLines(id)).toEqual([["998346", 18], ["998347", 18]]);
      } finally {
        await saveFacilityCode(db, utm, "");
      }
    });

    it("two facilities of one name in a department with different codes cannot be told apart, so neither is used", async () => {
      const a = await facility("Demo twin bench", "PPF");
      const [b] = await db.insert(s.quoteFacilities).values({ deptCode: "PPF", name: " demo   TWIN bench ", ratePerHour: "1.00" }).returning({ id: s.quoteFacilities.id });
      await saveFacilityCode(db, a, "998346");
      await saveFacilityCode(db, b.id, "998347");
      expect((await facilityCodesOf(db, "PPF")).has("demo twin bench")).toBe(false);
      await saveFacilityCode(db, b.id, "998346");
      expect((await facilityCodesOf(db, "PPF")).get("demo twin bench")).toBe("998346");
      expect((await facilityCodesOf(db, "ENV")).has("demo twin bench")).toBe(false); // another department's facility is not ours
    });
  });

  describe("the payment days a new invoice starts with", () => {
    beforeAll(() => saveFacilityCode(db, utm, "998347")); // an order is confirmed only when every line has its code
    const setDays = (n: number) => db.update(s.settings).set({ defaultCreditDays: n }).where(eq(s.settings.id, 1));
    it("the usual days in Settings, unless the company is already a customer with days of its own; a customer made only to hold a quotation has none", async () => {
      await setDays(45);
      const o = await kit.confirmedOrder();
      const days = async () => (await formFromSalesOrder(db, o.id)).form.creditDays;
      await db.update(s.customers).set({ creditDays: 99 }).where(eq(s.customers.crmCompanyId, kit.company.id)); // still a draft customer
      expect(await days()).toBe(45);
      await db.update(s.customers).set({ status: "ACTIVE", creditDays: 60 }).where(eq(s.customers.crmCompanyId, kit.company.id));
      expect(await days()).toBe(60);
      await db.update(s.customers).set({ creditDays: 0 }).where(eq(s.customers.crmCompanyId, kit.company.id));
      expect(await days()).toBe(0); // 0 days (pay at once) is a real choice, not "not set"
      await db.update(s.customers).set({ deletedAt: new Date() }).where(eq(s.customers.crmCompanyId, kit.company.id));
      expect(await days()).toBe(45); // a removed customer has no terms
      await db.update(s.customers).set({ deletedAt: null, status: "DRAFT", creditDays: 30 }).where(eq(s.customers.crmCompanyId, kit.company.id));
      await setDays(30);
    });

    it("a company that has no customer at all takes the days in Settings", async () => {
      await setDays(21);
      expect(await creditDaysFor(db, "00000000-0000-4000-8000-000000000000", 21)).toBe(21);
      await setDays(30);
    });
  });

  describe("the printed invoice", () => {
    it("the buyer's order says NA when the order has no PO, and the logo is drawn in the heading only when one is set", async () => {
      const inv = await kit.raisedInvoice();
      const m = (await getInvoicePdfModel(inv.id))!;
      expect(m).toMatchObject({ buyerRef: "NA", buyerRefDate: null });
      const plain = await renderInvoicePdf(m);
      expect(imagesIn(plain)).toBe(0);
      const withLogo = await renderInvoicePdf({ ...m, pictures: { ...m.pictures, logo: TINY_PNG } });
      expect(imagesIn(withLogo)).toBeGreaterThan(0);
      expect(Buffer.from(withLogo).subarray(0, 5).toString()).toBe("%PDF-");
    });

    it("an invoice whose order carries a PO prints the number, and the date next to it", async () => {
      const o = await kit.confirmedOrder();
      await db.update(s.salesOrders).set({ poNumber: "PO-DEMO-77", poDate: "2026-12-01" }).where(eq(s.salesOrders.id, o.id));
      const { form } = await formFromSalesOrder(db, o.id);
      expect(form.texts.buyerRef).toBe("PO-DEMO-77");
      expect(form.buyerRefDate).toBe("2026-12-01");
    });
  });

  describe("the HSN / SAC import preview", () => {
    /** A made-up item sheet shaped like the old system's list: services, goods, a row with no code, a repeat and an unknown group. */
    const sheet = async (saltCode = "998346") => {
      const [d1, d2] = (await db.select({ code: s.departments.code }).from(s.departments).orderBy(s.departments.code)).map((d) => d.code);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Items");
      ws.addRow(["ItemNo", "ItemDesc", "Item_Group", "StoreName", "TariffHeadNo"]);
      ws.addRow(["D-1", "Demo import salt spray test", d1, "Main", saltCode]); // row 2: a service
      ws.addRow(["D-2", "Demo import salt spray test", d1, "Main", saltCode]); // row 3: the same code and description again
      ws.addRow(["D-3", "Demo import tensile test", d2, "Main", "998347"]); // row 4: a service in another department
      ws.addRow(["D-4", "Demo import box of bolts", d1, "Store", "7318"]); // row 5: goods
      ws.addRow(["D-5", "Demo import grease", d1, "Store", ""]); // row 6: no code
      ws.addRow(["D-6", "Demo import training course", "NOT-A-DEPARTMENT", "Main", "999293"]); // row 7: a service whose group is not a department here
      return readTaxCodeSheet(new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer));
    };
    const count = async () => (await db.select().from(s.invoiceTaxCodes)).length;
    const names = (p: Awaited<ReturnType<typeof previewTaxCodes>>) => p.groups.flatMap((g) => g.items.map((i) => i.name));

    it("shows only the service rows, by department, once for each code and description, and saves nothing", async () => {
      const { rows, sheet: name } = await sheet();
      const before = await count();
      const p = await previewTaxCodes(db, rows, name);
      expect(await count()).toBe(before);
      expect(p).toMatchObject({ sheet: "Items", rowsRead: 6, skipped: 2, repeated: 1 });
      expect(names(p).sort()).toEqual(["Demo import salt spray test", "Demo import tensile test", "Demo import training course"]);
      expect(names(p)).not.toContain("Demo import box of bolts"); // goods are never offered
      expect(names(p)).not.toContain("Demo import grease"); // nor a row with no code
      expect(p.groups.at(-1)).toMatchObject({ deptCode: "", deptName: "" }); // a group that is no department comes last
      expect(p.groups.flatMap((g) => g.items).every((i) => i.state === "NEW")).toBe(true);
      expect(p.skippedSample.map(([n]) => n).sort()).toEqual([5, 6]);
    });

    it("imports only the rows that were ticked; a row number that was never offered (goods, no code) cannot be smuggled in", async () => {
      const { rows } = await sheet();
      const before = await count();
      const smuggled = await importTaxCodes(db, rows, "SERVICES", false, new Set([5, 6]));
      expect(smuggled).toMatchObject({ rowsRead: 2, added: 0, skipped: 2 });
      expect(await count()).toBe(before);
      const done = await importTaxCodes(db, rows, "SERVICES", false, new Set([2, 4]));
      expect(done).toMatchObject({ rowsRead: 2, added: 2 });
      expect(await count()).toBe(before + 2);
      const stored = await db.select().from(s.invoiceTaxCodes);
      expect(stored.filter((r) => /^Demo import/.test(r.name)).map((r) => r.name).sort()).toEqual(["Demo import salt spray test", "Demo import tensile test"]); // the unticked row stayed out
    });

    it("a second look marks what is already there, and what the sheet would change", async () => {
      const first = await sheet();
      const same = await previewTaxCodes(db, first.rows, first.sheet);
      const states = Object.fromEntries(same.groups.flatMap((g) => g.items.map((i) => [i.name, i.state])));
      expect(states).toEqual({ "Demo import salt spray test": "SAME", "Demo import tensile test": "SAME", "Demo import training course": "NEW" });
      const other = await sheet("998399");
      const changed = await previewTaxCodes(db, other.rows, other.sheet);
      expect(Object.fromEntries(changed.groups.flatMap((g) => g.items.map((i) => [i.name, i.state])))["Demo import salt spray test"]).toBe("CHANGED");
    });
  });

  it("the settings the other tests rely on were left as they were", async () => {
    await saveInvoiceSettings(db, BASE_SETTINGS as never);
    expect((await db.select().from(s.invoiceSettings))[0]).toMatchObject({ fyStartMonth: 4, einvoiceMode: "manual", logoFileId: null });
  });
});
