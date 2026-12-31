/**
 * Invoicing (Module 7), stage 2: sales orders, PO tracking, tax invoices and the e-invoice details, against a real database. Run it on its
 * OWN test database, because database tests drop and rebuild the one they use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invoicing_docs npx vitest run tests/invoicing-docs.db.test.ts
 *
 * - a sales order is made only from an ACCEPTED quotation, one open order for each quotation; the quoted rates stay without tax and the
 *   tax is added on top; the lines, the combined discount, the place of supply and the CGST/SGST or IGST split come out right;
 * - confirming gives the number (refused until Accounts has chosen the pattern) and locks the order; the PO is recorded for the customer
 *   only when number, date and amount are all known; a revised PO keeps the old one, who changed it and why;
 * - a tax invoice: partial invoicing adds up against the order and never bills more than was ordered; a buyer registered for GST needs a
 *   GST number, an unregistered buyer is allowed and printed as such; every line needs its HSN/SAC; raising makes the number, the older
 *   invoices row (what payments and dues use) and the lock in ONE transaction, so a failure leaves nothing behind;
 * - the e-invoice details are typed in afterwards, never for an unregistered buyer, never before raising;
 * - cancelling a raised invoice is asked for with a reason and decided by the approval table (row 5); the number stays on record, the
 *   older invoices row goes, a replacement can be started; an invoice with a payment cannot be cancelled;
 * - cancelling a confirmed sales order: the same approval, refused while an invoice is raised on it.
 */
import { renderToBuffer } from "@react-pdf/renderer";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createElement } from "react";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, type PDFPage } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook, which History reads
import { createCompany, setCompanyGst } from "@/db/crm-company-writer";
import "@/db/flow-hooks";
import { cancelFlow, decideFlow, mayAsk } from "@/db/flow-writer";
import { getInvoiceSettings } from "@/db/invoicing-common";
import { getInvoiceDetail, getSalesOrderDetail, listInvoiceDocs, listSalesOrders, poPositions, waitingQuotations } from "@/db/invoicing-read";
import { addOrderToDraft, applyInvoiceCancel, askCancelInvoice, billedQtyByLine, cancelProforma, discardInvoiceDraft, formFromSalesOrder, raiseInvoiceDoc, saveEinvoiceDetails, saveInvoiceDraft, saveRaisedNarration, startInvoiceDraft, startReplacementDraft } from "@/db/invoicing-doc-writer";
import { startNoteDraft } from "@/db/invoicing-note-writer";
import { toPaise } from "@/lib/invoicing/calc";
import { DOC_LIMIT } from "@/lib/invoicing/docs";
import { previewDocument } from "@/lib/invoicing/preview";
import { saveInvoiceSettings, saveNumberRule } from "@/db/invoicing-settings-writer";
import { cleanOverride } from "@/db/invoicing-po";
import { askCancelSalesOrder, confirmSalesOrder, discardSalesOrderDraft, reviseSalesOrderPo, saveSalesOrderDraft, startSalesOrder, type SalesOrderForm } from "@/db/invoicing-so-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { ensureCustomerForCompany } from "@/db/quote-acdri-writer";
import { getInvoicePdfModel, getSalesOrderPdfModel } from "@/lib/invoicing-pdf-data";
import { renderInvoicePdf } from "@/lib/pdf/invoice-render";
import { InvoicePdf, SalesOrderPdf } from "@/lib/pdf/invoicing-pdf";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { setActorResolver } from "@/lib/auth/actor";
import { financialYearOf } from "@/lib/invoicing/number";
import { addDays, todayInIndia } from "@/lib/tickets";
import { paiseToRupees, sheetTotals } from "@/lib/quotes/lines";
import type { WitnessTerms } from "@/lib/quotes/witness";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
// Made-up values: this GST number is a valid shape only, it is not anyone's real number.
const BUYER_GSTIN = "27AAAAA0000A1Z5";

const history = async (type: string, id: string) => db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, type), eq(s.activityLog.entityId, id))).orderBy(s.activityLog.id);
const person = async (name: string) => {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true }).returning({ id: s.appUsers.id });
  return { id: u.id, teamMemberId: m.id, name };
};
const giveLevel = async (userId: string, level: number) => {
  const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, level));
  await db.insert(s.userRoles).values({ userId, roleId: r.id });
};

const BASE_SETTINGS = {
  pan: "ABCDE1234F",
  bankAccountName: "Demo Institute Account",
  bankName: "Demo Bank",
  bankBranch: "Demo Branch",
  bankAccountNo: "000011112222",
  bankIfsc: "ABCD0123456",
  logoFileId: null,
  sealFileId: null,
  signatureFileId: null,
  signatoryLabel: "Authorised Signatory",
  footerLine: "",
  rounding: "NONE",
  wordsOnly: true,
  showPlaceOfSupply: true,
  showEway: false,
  showTransport: false,
  paymentReceipts: true,
  showTaxSummary: false,
  gstRates: [0, 5, 12, 18, 28],
  copies: ["Original for Recipient", "Duplicate for Transporter", "Triplicate for Supplier"],
  defaultPaymentTerms: "",
  defaultDeliveryTerms: "",
  defaultNotes: "",
  taxNote: "",
  declarationText: "",
  certificateText: "",
  computerGeneratedText: "",
  remindersOn: true,
  remindDaysBefore: 3,
  remindEveryDays: 7,
  fyStartMonth: 4,
  einvoiceMode: "manual",
};

describe.skipIf(skip)("Invoicing stage 2: sales orders and tax invoices (database)", () => {
  let rita: Awaited<ReturnType<typeof person>>; // Level 3: raises sales orders and invoices
  let fiona: Awaited<ReturnType<typeof person>>; // Level 11 (Finance)
  let finn: Awaited<ReturnType<typeof person>>; // another Level 11, who may decide when Fiona asks
  let agm: Awaited<ReturnType<typeof person>>;
  let md: Awaited<ReturnType<typeof person>>;
  let hod: Awaited<ReturnType<typeof person>>;
  let company: { id: string; name: string };
  let quotationSeq = 0;

  /** An ACCEPTED quotation on ACDRI's sheet: 2 lines (hours x rate per hour), 5% + 5% discount, tax 18% added on top. */
  async function acceptedQuotation(c: { id: string; name: string } = company, over: Partial<typeof s.quotations.$inferInsert> = {}) {
    quotationSeq++;
    const customerId = await db.transaction((tx) => ensureCustomerForCompany(tx, c.id));
    const [q] = await db
      .insert(s.quotations)
      .values({
        quoteNo: `DEMO/QT/${String(quotationSeq).padStart(4, "0")}`,
        fy: `2026-27-t${quotationSeq}`,
        seq: quotationSeq,
        customerId,
        customerSnapshot: { id: customerId, companyName: c.name, category: "TIER2", addressLine1: "", addressLine2: null, city: "", state: "", stateCode: "", pincode: "", gstRegistered: false, gstin: null, pan: "", pocName: "", pocDesignation: null, pocPhone: "", pocEmail: "", isMcciaMember: false, mcciaMembershipId: null } as never,
        priceType: "ACDRI",
        subject: "Salt spray and tensile tests",
        quoteDate: today,
        validUntil: addDays(today, 30),
        subtotal: "0",
        discountTotal: "0",
        taxableValue: "0",
        grandTotal: "0",
        status: "ACCEPTED",
        terms: "Demo terms",
        layout: "ACDRI",
        companyId: c.id,
        deptCode: "ENV",
        companySnapshot: { name: c.name, addressLines: [], gstin: null, city: null, pincode: null },
        sacCode: "998346",
        taxRate: "18",
        memberDiscountPct: "5",
        specialDiscountPct: "5",
        paymentTermsText: "Within 30 days of the invoice",
        kindAttention: "Asha Demo",
        ...over,
      })
      .returning();
    await db.insert(s.quotationItems).values([
      { quotationId: q.id, sortOrder: 0, description: "Salt spray test, 96 hours", unitLabel: "per hour", hours: "10", billableQty: "10", listRate: "1000.00", finalRate: "1000.00", amount: "10000.00", facility: "Salt spray chamber" },
      { quotationId: q.id, sortOrder: 1, description: "Tensile test of 5 coupons", unitLabel: "per hour", hours: "4", billableQty: "4", listRate: "1500.50", finalRate: "1500.50", amount: "6002.00", facility: "UTM 100 kN" },
    ]);
    return q;
  }

  /** A confirmed sales order from a new accepted quotation. */
  async function confirmedOrder(c: { id: string; name: string } = company, po?: { number: string; date: string; amount: string }) {
    const q = await acceptedQuotation(c);
    const { id } = await startSalesOrder(db, q.id, rita.id);
    if (po) await db.update(s.salesOrders).set({ poNumber: po.number, poDate: po.date, poAmount: po.amount }).where(eq(s.salesOrders.id, id));
    const { number } = await confirmSalesOrder(db, id, rita.id);
    return { id, number, quotationId: q.id };
  }

  /** A confirmed sales order on a PO, going past the PO amount (override) when the orders on that PO come to more than it. */
  async function orderOnPo(c: { id: string; name: string }, po: { number: string; date: string; amount: string }, override: { reason: string } | null = null) {
    const q = await acceptedQuotation(c);
    const { id } = await startSalesOrder(db, q.id, rita.id);
    await db.update(s.salesOrders).set({ poNumber: po.number, poDate: po.date, poAmount: po.amount }).where(eq(s.salesOrders.id, id));
    const { number } = await confirmSalesOrder(db, id, rita.id, override);
    return { id, number, quotationId: q.id };
  }

  const soLines = (id: string) => db.select().from(s.salesOrderLines).where(eq(s.salesOrderLines.salesOrderId, id)).orderBy(s.salesOrderLines.lineNo);
  const docLines = (id: string) => db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, id)).orderBy(s.invoiceDocLines.lineNo);
  const getDoc = async (id: string) => (await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, id)))[0];
  const getSo = async (id: string) => (await db.select().from(s.salesOrders).where(eq(s.salesOrders.id, id)))[0];
  const formOf = async (docId: string) => {
    const d = await getDoc(docId);
    const lines = await docLines(docId);
    return {
      docDate: d.docDate,
      billTo: d.billTo,
      shipTo: d.shipTo,
      placeOfSupplyCode: d.placeOfSupplyCode,
      texts: { kindAttention: d.kindAttention, paymentTerms: d.paymentTerms, deliveryTerms: d.deliveryTerms, notes: d.notes, buyerRef: d.buyerRef, internalRef: d.internalRef },
      buyerRefDate: d.buyerRefDate,
      internalRefDate: d.internalRefDate,
      creditDays: d.creditDays,
      lines: lines.map((l) => ({ salesOrderLineId: l.salesOrderLineId, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
    };
  };
  /** The same as a RawLine form for a sales order. */
  const soFormOf = async (id: string): Promise<SalesOrderForm> => {
    const so = await getSo(id);
    const lines = await soLines(id);
    return {
      soDate: so.soDate,
      billTo: so.billTo,
      shipTo: so.shipTo,
      placeOfSupplyCode: so.placeOfSupplyCode,
      texts: { kindAttention: so.kindAttention, paymentTerms: so.paymentTerms, deliveryTerms: so.deliveryTerms, narration: so.narration },
      po: { number: so.poNumber, date: so.poDate, amount: so.poAmount ?? "", fileId: so.poFileId },
      lines: lines.map((l) => ({ description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct, dueOn: l.dueOn })),
    };
  };

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    rita = await person("Rita Raiser");
    fiona = await person("Fiona Finance");
    finn = await person("Finn Finance");
    agm = await person("Anil AGM-Test");
    md = await person("Mohan MD-Test");
    hod = await person("Hema HOD-Test");
    await giveLevel(rita.id, 3);
    await giveLevel(fiona.id, 11);
    await giveLevel(finn.id, 11);
    await giveLevel(hod.id, 4);
    await saveDeptPeople(db, "ENV", { head: hod.id, assistants: [] });
    await saveLeaders(db, { AGM: [agm.id], MD: [md.id] });
    setActorResolver(async () => ({ userId: rita.id, name: rita.name, teamMemberId: rita.teamMemberId }));
    company = await createCompany(db, { name: "Demo Invoicing Works Pvt Ltd", addressLine1: "Plot 1, Demo Estate", city: "Pune", stateCode: "27", pincode: "411019", gstRegistered: true, gstin: BUYER_GSTIN });
    await saveInvoiceSettings(db, BASE_SETTINGS as never);
    await saveNumberRule(db, "SALES_ORDER", { prefix: "", pattern: "SOD{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 });
    await saveNumberRule(db, "TAX_INVOICE", { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 });
    await saveNumberRule(db, "PROFORMA", { prefix: "", pattern: "PF{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 });
  }, 240_000);
  afterAll(() => pool.end());

  /** Row 5: the first approval needs the head of the department AND a Level 11 person (two people, any order); then the AGM or MD give the final one. */
  const firstApproval = async (requestId: string, note: string, accounts = fiona) => {
    await decideFlow(db, requestId, hod.id, "APPROVE", "The department's head agrees");
    await decideFlow(db, requestId, accounts.id, "APPROVE", note);
  };

  describe("a sales order from a quotation", () => {
    it("is made only from an ACCEPTED quotation", async () => {
      const draft = await acceptedQuotation(company, { status: "DRAFT" });
      await expect(startSalesOrder(db, draft.id, rita.id)).rejects.toThrow(/made from an accepted quotation/);
      const sent = await acceptedQuotation(company, { status: "SENT" });
      await expect(startSalesOrder(db, sent.id, rita.id)).rejects.toThrow(/accepted quotation/);
      const cancelled = await acceptedQuotation(company, { cancelledAt: new Date() });
      await expect(startSalesOrder(db, cancelled.id, rita.id)).rejects.toThrow(/cancelled/);
      await expect(startSalesOrder(db, "00000000-0000-4000-8000-000000000000", rita.id)).rejects.toThrow(/could not be found/);
    });

    it("starts as a draft with the quotation's lines, the combined discount, and the tax ADDED ON TOP of the quoted rate", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const so = await getSo(id);
      expect(so).toMatchObject({ status: "DRAFT", number: null, deptCode: "ENV", companyId: company.id, quotationId: q.id, placeOfSupplyCode: "27", taxMode: "CGST_SGST", kindAttention: "Asha Demo", paymentTerms: "Within 30 days of the invoice", poNumber: "" });
      expect(so.narration).toBe(`Quotation ${q.quoteNo}`);
      expect(so.billTo).toMatchObject({ name: company.name, gstin: BUYER_GSTIN, stateName: "Maharashtra", gstRegistered: true });
      expect(so.shipTo).toEqual(so.billTo);
      const lines = await soLines(id);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatchObject({ lineNo: 1, description: "Salt spray test, 96 hours — Salt spray chamber", hsnSac: "998346", uom: "Hours", qty: "10.000", unitPrice: "1000.00", discountPct: "10.00", gstPct: "18.00", dueOn: today });
      // 10 x 1000 less 10% = 9000.00 taxable; 18% on top = 1620.00
      expect(lines[0]).toMatchObject({ taxable: "9000.00", tax: "1620.00", total: "10620.00" });
      // 4 x 1500.50 = 6002.00 less 10% = 5401.80; tax 972.32 (972.324)
      expect(lines[1]).toMatchObject({ taxable: "5401.80", tax: "972.32", total: "6374.12" });
      expect(so).toMatchObject({ subtotal: "16002.00", discountTotal: "1600.20", taxableTotal: "14401.80", cgst: "1296.16", sgst: "1296.16", igst: "0.00", grandTotal: "16994.12" });
    });

    it("one open sales order for each quotation; a discarded draft frees it", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await expect(startSalesOrder(db, q.id, rita.id)).rejects.toThrow(/already has a sales order that is still a draft/);
      await discardSalesOrderDraft(db, id, rita.id);
      expect(await getSo(id)).toBeUndefined();
      expect((await soLines(id)).length).toBe(0);
      await startSalesOrder(db, q.id, rita.id);
    });

    it("the place of supply decides CGST+SGST or IGST: another state is all IGST", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const f = await soFormOf(id);
      await saveSalesOrderDraft(db, id, { ...f, placeOfSupplyCode: "29" }, rita.id);
      expect(await getSo(id)).toMatchObject({ taxMode: "IGST", cgst: "0.00", sgst: "0.00", igst: "2592.32", grandTotal: "16994.12" });
      await expect(saveSalesOrderDraft(db, id, { ...f, placeOfSupplyCode: "" }, rita.id)).rejects.toThrow(/place of supply/);
      await expect(saveSalesOrderDraft(db, id, { ...f, placeOfSupplyCode: "ZZ" }, rita.id)).rejects.toThrow(/from the list/);
    });

    it("the draft is changed freely: due date per line (the order date unless changed), quantities, texts; bad input is refused in plain words", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const f = await soFormOf(id);
      const later = addDays(today, 20);
      await saveSalesOrderDraft(db, id, { ...f, texts: { ...f.texts, deliveryTerms: "Within 3 weeks" }, lines: [{ ...f.lines[0], dueOn: later, qty: "5" }, { ...f.lines[1], dueOn: "" }] }, rita.id);
      const lines = await soLines(id);
      expect(lines[0]).toMatchObject({ dueOn: later, qty: "5.000", taxable: "4500.00" });
      expect(lines[1].dueOn).toBe(today);
      expect(await getSo(id)).toMatchObject({ deliveryTerms: "Within 3 weeks" });
      await expect(saveSalesOrderDraft(db, id, { ...f, lines: [] }, rita.id)).rejects.toThrow(/at least one line/);
      await expect(saveSalesOrderDraft(db, id, { ...f, lines: [{ ...f.lines[0], qty: "0" }] }, rita.id)).rejects.toThrow(/Line 1: please enter a quantity/);
      await expect(saveSalesOrderDraft(db, id, { ...f, soDate: addDays(today, 3) }, rita.id)).rejects.toThrow(/cannot be in the future/);
      await expect(saveSalesOrderDraft(db, id, { ...f, texts: { ...f.texts, paymentTerms: "x".repeat(501) } }, rita.id)).rejects.toThrow(/up to 500/);
      await expect(saveSalesOrderDraft(db, id, { ...f, po: { number: "PO-1", date: "2026-02-31", amount: "", fileId: null } }, rita.id)).rejects.toThrow(/PO date/);
      await expect(saveSalesOrderDraft(db, id, { ...f, billTo: { ...f.billTo, gstin: "BAD" } }, rita.id)).rejects.toThrow(/Bill to: the GST number/);
      // the failed saves changed nothing
      expect((await soLines(id))[0].qty).toBe("5.000");
    });

    it("a PO file must be an upload from the CRM drag-and-drop box, never a company's NDA or certificate", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const f = await soFormOf(id);
      const [bill] = await db.insert(s.files).values({ kind: "BILL", blobPath: "local/po-bill", fileName: "po.pdf", size: 10, mime: "application/pdf" } as never).returning({ id: s.files.id });
      await expect(saveSalesOrderDraft(db, id, { ...f, po: { ...f.po, fileId: bill.id } }, rita.id)).rejects.toThrow(/could not be found. Please upload it again/);
      const [ok] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/po-ok", fileName: "po.pdf", size: 10, mime: "application/pdf" } as never).returning({ id: s.files.id });
      await saveSalesOrderDraft(db, id, { ...f, po: { ...f.po, fileId: ok.id } }, rita.id);
      expect((await getSo(id)).poFileId).toBe(ok.id);
    });
  });

  describe("a quotation with a witness charge (Issue #112)", () => {
    /**
     * An accepted quotation saved the way the builder saves it: one line of 10 hours at 1,000.00 (10,000.00), the ticked and special discounts, the witness charge
     * and the tax all worked out by sheetTotals, the same function the quotation uses.
     */
    async function witnessedQuotation(o: { ticked?: number; special?: number; witness: WitnessTerms | null; poAmount?: string | null }) {
      const ticked = o.ticked ?? 0;
      const special = o.special ?? 0;
      const t = sheetTotals([{ ratePaise: 100_000, hours: 10 }], ticked, special, 18, o.witness);
      const q = await acceptedQuotation(company, {
        memberDiscountPct: String(ticked),
        specialDiscountPct: String(special),
        subtotal: paiseToRupees(t.subtotalPaise),
        discountTotal: paiseToRupees(t.discountPaise),
        taxableValue: paiseToRupees(t.taxablePaise),
        cgst: paiseToRupees(t.taxPaise / 2),
        sgst: paiseToRupees(t.taxPaise / 2),
        taxTotal: paiseToRupees(t.taxPaise),
        grandTotal: paiseToRupees(t.totalPaise),
        witnessPct: o.witness ? String(o.witness.pct) : null,
        witnessBase: o.witness ? o.witness.base : null,
        witnessCharge: paiseToRupees(t.witnessPaise),
      });
      await db.delete(s.quotationItems).where(eq(s.quotationItems.quotationId, q.id));
      await db.insert(s.quotationItems).values({ quotationId: q.id, sortOrder: 0, description: "Salt spray test, 96 hours", unitLabel: "per hour", hours: "10", billableQty: "10", listRate: "1000.00", finalRate: "1000.00", amount: "10000.00", facility: "Salt spray chamber" });
      return { q, t };
    }
    const after: WitnessTerms = { pct: 10, base: "AFTER_DISCOUNT" };
    const before: WitnessTerms = { pct: 10, base: "BEFORE_DISCOUNT" };

    it("no discount: lines 10,000.00 and a 10% witness charge of 1,000.00 make an order of 12,980.00, not 11,800.00", async () => {
      const { q, t } = await witnessedQuotation({ witness: after });
      expect(t).toMatchObject({ witnessPaise: 100_000, taxablePaise: 1_100_000, taxPaise: 198_000, totalPaise: 1_298_000 });
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const lines = await soLines(id);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatchObject({ lineNo: 1, description: "Salt spray test, 96 hours — Salt spray chamber", taxable: "10000.00", tax: "1800.00" });
      // its own line, the quotation's SAC and tax, no discount
      expect(lines[1]).toMatchObject({ lineNo: 2, description: "Witness charges", hsnSac: "998346", uom: "Nos", qty: "1.000", unitPrice: "1000.00", discountPct: "0.00", gstPct: "18.00", taxable: "1000.00", tax: "180.00", total: "1180.00" });
      expect(await getSo(id)).toMatchObject({ subtotal: "11000.00", discountTotal: "0.00", taxableTotal: "11000.00", cgst: "990.00", sgst: "990.00", grandTotal: "12980.00" });
    });

    it("the order, the quotation and the waiting-for-a-sales-order list all show the same total", async () => {
      const { q } = await witnessedQuotation({ witness: after });
      const waiting = (await waitingQuotations(db, 500)).find((w) => w.id === q.id)!;
      expect(waiting.grandTotal).toBe("12980.00");
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const so = await getSo(id);
      expect(so.grandTotal).toBe(waiting.grandTotal);
      expect(so.taxableTotal).toBe(q.taxableValue);
      expect(so.grandTotal).toBe(q.grandTotal);
    });

    it("with discounts: the witness line is taken on the amount the quotation says, and the total still matches the quotation", async () => {
      // 5% + 5% off 10,000.00 = 9,000.00; 10% of that = 900.00 (after discounts) -> taxable 9,900.00, tax 1,782.00, total 11,682.00
      const a = await witnessedQuotation({ ticked: 5, special: 5, witness: after });
      expect(a.t).toMatchObject({ discountPaise: 100_000, witnessPaise: 90_000, taxablePaise: 990_000, totalPaise: 1_168_200 });
      const soA = await startSalesOrder(db, a.q.id, rita.id);
      expect(await getSo(soA.id)).toMatchObject({ subtotal: "10900.00", discountTotal: "1000.00", taxableTotal: "9900.00", grandTotal: "11682.00" });
      expect((await soLines(soA.id))[1]).toMatchObject({ description: "Witness charges", unitPrice: "900.00", discountPct: "0.00", taxable: "900.00", tax: "162.00" });
      // before discounts: 10% of 10,000.00 = 1,000.00 -> taxable 10,000.00, tax 1,800.00, total 11,800.00
      const b = await witnessedQuotation({ ticked: 5, special: 5, witness: before });
      expect(b.t).toMatchObject({ witnessPaise: 100_000, taxablePaise: 1_000_000, totalPaise: 1_180_000 });
      const soB = await startSalesOrder(db, b.q.id, rita.id);
      expect(await getSo(soB.id)).toMatchObject({ taxableTotal: "10000.00", grandTotal: "11800.00" });
    });

    it("a quotation without a witness charge makes the same order as before: no extra line", async () => {
      const { q, t } = await witnessedQuotation({ ticked: 5, special: 5, witness: null });
      expect(t.witnessPaise).toBe(0);
      const { id } = await startSalesOrder(db, q.id, rita.id);
      expect(await soLines(id)).toHaveLength(1);
      expect(await getSo(id)).toMatchObject({ taxableTotal: "9000.00", grandTotal: "10620.00" });
    });

    it("the proforma and the tax invoice made from the order carry the witness line and the same total", async () => {
      const { q } = await witnessedQuotation({ witness: after });
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await confirmSalesOrder(db, id, rita.id);
      for (const kind of ["PROFORMA", "TAX"] as const) {
        const doc = await startInvoiceDraft(db, id, kind, rita.id);
        const lines = await docLines(doc.id);
        expect(lines.map((l) => l.description)).toEqual(["Salt spray test, 96 hours — Salt spray chamber", "Witness charges"]);
        expect(lines[1]).toMatchObject({ hsnSac: "998346", unitPrice: "1000.00", gstPct: "18.00", taxable: "1000.00", tax: "180.00" });
        expect(await getDoc(doc.id)).toMatchObject({ taxableTotal: "11000.00", cgst: "990.00", sgst: "990.00", grandTotal: "12980.00" });
        await discardInvoiceDraft(db, doc.id, rita.id);
      }
    });

    it("an order that already exists is not touched when the quotation is read again", async () => {
      const { q } = await witnessedQuotation({ witness: after });
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const was = await soLines(id);
      // a draft order made before the fix has no witness line: saving it as it is changes nothing, and nothing adds the line afterwards
      await db.delete(s.salesOrderLines).where(eq(s.salesOrderLines.id, was[1].id));
      const f = await soFormOf(id);
      await saveSalesOrderDraft(db, id, f, rita.id);
      expect((await soLines(id)).map((l) => l.description)).toEqual([was[0].description]);
    });
  });

  describe("an unchanged order is its quotation to the paisa (Issue #124)", () => {
    const AFTER: WitnessTerms = { pct: 10, base: "AFTER_DISCOUNT" };
    const three = [{ rate: 10_005, qty: 1 }, { rate: 3_333, qty: 1 }, { rate: 24_999, qty: 1 }];
    const CASES: { what: string; lines: { rate: number; qty: number }[]; off?: number; witness?: WitnessTerms; igst?: boolean; total: string }[] = [
      { what: "three lines", lines: three, total: "452.37" },
      { what: "10% off", lines: three, off: 10, total: "407.13" },
      { what: "10% off and a witness charge", lines: three, off: 10, witness: AFTER, total: "447.85" },
      { what: "the same, to another state", lines: three, off: 10, witness: AFTER, igst: true, total: "447.85" },
      { what: "two lines of 100.05", lines: [{ rate: 10_005, qty: 1 }, { rate: 10_005, qty: 1 }], total: "236.12" },
      { what: "quantities, 5% off and a witness charge", lines: [{ rate: 12_345, qty: 5 }, { rate: 54_321, qty: 7 }, { rate: 99_999, qty: 3 }], off: 5, witness: AFTER, total: "9149.22" },
    ];
    let far: { id: string; name: string };
    beforeAll(async () => {
      far = await createCompany(db, { name: "Demo Far State Works Pvt Ltd", addressLine1: "Plot 2, Demo Estate", city: "Bengaluru", stateCode: "29", pincode: "560001", gstRegistered: false, gstin: "" });
    });
    async function quoted(c: (typeof CASES)[number]) {
      const mode = c.igst ? "IGST" : "CGST_SGST";
      const t = sheetTotals(c.lines.map((l) => ({ ratePaise: l.rate, hours: l.qty })), c.off ?? 0, 0, 18, c.witness ?? null, mode);
      const half = paiseToRupees(t.taxPaise / 2);
      const q = await acceptedQuotation(c.igst ? far : company, {
        memberDiscountPct: String(c.off ?? 0),
        specialDiscountPct: "0",
        subtotal: paiseToRupees(t.subtotalPaise),
        discountTotal: paiseToRupees(t.discountPaise),
        taxableValue: paiseToRupees(t.taxablePaise),
        ...(c.igst ? { igst: paiseToRupees(t.taxPaise) } : { cgst: half, sgst: half }),
        taxTotal: paiseToRupees(t.taxPaise),
        grandTotal: paiseToRupees(t.totalPaise),
        witnessPct: c.witness ? String(c.witness.pct) : null,
        witnessBase: c.witness?.base ?? null,
        witnessCharge: paiseToRupees(t.witnessPaise),
      });
      await db.delete(s.quotationItems).where(eq(s.quotationItems.quotationId, q.id));
      await db.insert(s.quotationItems).values(c.lines.map((l, i) => ({ quotationId: q.id, sortOrder: i, description: `Demo test ${i + 1}`, unitLabel: "per hour", hours: String(l.qty), billableQty: String(l.qty), listRate: paiseToRupees(l.rate), finalRate: paiseToRupees(l.rate), amount: paiseToRupees(l.rate * l.qty), facility: "Demo chamber" })));
      return q;
    }

    it.each(CASES.map((c, i) => [c.what, c, i] as const))("%s: quotation, order, proforma, tax invoice and its tax summary agree, on a PO for that amount and without an override", async (_what, c, i) => {
      const q = await quoted(c);
      expect(q.grandTotal).toBe(c.total);
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const same = { taxableTotal: q.taxableValue, cgst: c.igst ? "0.00" : q.cgst, sgst: c.igst ? "0.00" : q.sgst, igst: c.igst ? q.igst : "0.00", grandTotal: c.total };
      expect(await getSo(id)).toMatchObject(same);
      await db.update(s.salesOrders).set({ poNumber: `DEMO-124-${i}`, poDate: today, poAmount: q.grandTotal }).where(eq(s.salesOrders.id, id));
      await confirmSalesOrder(db, id, rita.id); // refuses when the order is above its PO
      const pf = await startInvoiceDraft(db, id, "PROFORMA", rita.id);
      expect(await getDoc(pf.id)).toMatchObject(same);
      const inv = await startInvoiceDraft(db, id, "TAX", rita.id);
      await raiseInvoiceDoc(db, inv.id, rita.id); // refuses when the invoice is above what is left on the PO
      expect(await getDoc(inv.id)).toMatchObject(same);
      const m = (await getInvoicePdfModel(inv.id))!;
      const sum = (k: "taxablePaise" | "cgstPaise" | "sgstPaise" | "igstPaise") => m.summary.reduce((a, r) => a + r[k], 0);
      expect(sum("taxablePaise")).toBe(Math.round(Number(q.taxableValue) * 100));
      expect(sum("cgstPaise")).toBe(Math.round(Number(same.cgst) * 100));
      expect(sum("sgstPaise")).toBe(Math.round(Number(same.sgst) * 100));
      expect(sum("igstPaise")).toBe(Math.round(Number(same.igst) * 100));
    });

    it("an order one paisa above its PO is still refused, and goes on only with a reason", async () => {
      const q = await quoted(CASES[1]);
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await db.update(s.salesOrders).set({ poNumber: "DEMO-124-SHORT", poDate: today, poAmount: "407.12" }).where(eq(s.salesOrders.id, id));
      await expect(confirmSalesOrder(db, id, rita.id)).rejects.toThrow(/PO/);
      await confirmSalesOrder(db, id, rita.id, { reason: "Demo reason: the PO is a paisa short" });
      expect((await getSo(id)).status).toBe("CONFIRMED");
    });
  });

  describe("an order billed in parts, or confirmed before the rounding changed, comes to its own total (Issue #124)", () => {
    let n = 0;
    /** A confirmed order with these rates (one each), on a PO for exactly its total. `old`: the amounts the code before 29 Dec 2026 saved. */
    async function orderOf(rates: number[], opts: { old?: { tax: string; grand: string; lineTax: string }; poNumber?: string; poAmount?: string } = {}) {
      const { id } = await startSalesOrder(db, (await acceptedQuotation(company, { memberDiscountPct: "0", specialDiscountPct: "0" })).id, rita.id);
      const f = await soFormOf(id);
      await saveSalesOrderDraft(db, id, { ...f, lines: rates.map((r, i) => ({ ...f.lines[0], description: `Demo test ${i + 1}`, qty: "1", unitPrice: paiseToRupees(r), discountPct: "0", gstPct: "18" })) }, rita.id);
      if (opts.old) {
        await db.update(s.salesOrders).set({ cgst: opts.old.tax, sgst: opts.old.tax, grandTotal: opts.old.grand }).where(eq(s.salesOrders.id, id));
        await db.update(s.salesOrderLines).set({ tax: opts.old.lineTax, total: sql`${s.salesOrderLines.taxable} + ${opts.old.lineTax}::numeric` }).where(eq(s.salesOrderLines.salesOrderId, id));
      }
      const grand = (await getSo(id)).grandTotal;
      await db.update(s.salesOrders).set({ poNumber: opts.poNumber ?? `DEMO-PARTS-${++n}`, poDate: today, poAmount: opts.poAmount ?? grand }).where(eq(s.salesOrders.id, id));
      await confirmSalesOrder(db, id, rita.id);
      return { id, grand };
    }
    /** Bills these lines of what is left (all of them when none are named) and gives back the raised invoice. */
    async function billLines(orderId: string, pick?: number[], change?: Partial<{ unitPrice: string }>) {
      const { id } = await startInvoiceDraft(db, orderId, "TAX", rita.id);
      const f = await formOf(id);
      if (pick) await saveInvoiceDraft(db, id, { ...f, lines: pick.map((i) => ({ ...f.lines[i], ...change })) }, rita.id);
      const screen = (await getInvoiceDetail(db, id))!;
      const shown = previewDocument(screen.lines, "27", screen.doc.placeOfSupplyCode, (await getInvoiceSettings(db)).rounding as never, screen.rest).totals.grandPaise;
      await raiseInvoiceDoc(db, id, rita.id);
      const d = await getDoc(id);
      expect(toPaise(d.grandTotal)).toBe(shown); // the screen showed what was raised
      const lines = await docLines(id);
      expect(lines.reduce((a, l) => a + toPaise(l.total), 0) + toPaise(d.roundOff)).toBe(toPaise(d.grandTotal));
      expect((await db.select().from(s.invoices).where(eq(s.invoices.id, d.invoiceId!)))[0].amount).toBe(d.grandTotal);
      return d;
    }

    it("two lines of 100.06 on a PO of 236.14: 118.08, then 118.06, without an override", async () => {
      const o = await orderOf([10_006, 10_006]);
      expect(o.grand).toBe("236.14");
      expect(await billLines(o.id, [0])).toMatchObject({ grandTotal: "118.08", cgst: "9.01", sgst: "9.01" });
      const last = await billLines(o.id);
      expect(last).toMatchObject({ grandTotal: "118.06", cgst: "9.00", sgst: "9.00", roundOff: "0.00", overrideReason: null });
    });

    it("a cancelled part is billed again and the invoices still come to the order", async () => {
      const o = await orderOf([10_006, 10_006, 10_006]);
      const first = await billLines(o.id, [0]);
      await billLines(o.id, [0]);
      await db.update(s.invoiceDocs).set({ status: "CANCELLED" }).where(eq(s.invoiceDocs.id, first.id));
      await billLines(o.id, [0]);
      await billLines(o.id);
      const raised = await db.select().from(s.invoiceDocs).where(and(eq(s.invoiceDocs.salesOrderId, o.id), eq(s.invoiceDocs.status, "RAISED")));
      expect(raised).toHaveLength(3);
      expect(raised.reduce((a, d) => a + toPaise(d.grandTotal), 0)).toBe(toPaise(o.grand));
    });

    it("an order confirmed at 236.10 on the old code is proformaed and invoiced at 236.10, whole or in parts", async () => {
      const old = { tax: "18.00", grand: "236.10", lineTax: "18.00" };
      const whole = await orderOf([10_005, 10_005], { old });
      const pf = await startInvoiceDraft(db, whole.id, "PROFORMA", rita.id);
      expect((await getDoc(pf.id)).grandTotal).toBe("236.10");
      const inv = await billLines(whole.id);
      expect(inv).toMatchObject({ grandTotal: "236.10", taxableTotal: "200.10", cgst: "18.00", sgst: "18.00", overrideReason: null });
      const parts = await orderOf([10_005, 10_005], { old });
      const a = await billLines(parts.id, [0]);
      const b = await billLines(parts.id);
      expect(toPaise(a.grandTotal) + toPaise(b.grandTotal)).toBe(23_610);

      // A credit note for the whole of such an invoice is the invoice's own amount, so it is not refused for a paisa.
      const cn = await startNoteDraft(db, inv.id, "CREDIT", fiona.id);
      expect((await getDoc(cn.id)).grandTotal).toBe("236.10");
    });

    it("two orders of one PO, the last invoice bills what is left of both: together the PO to the paisa", async () => {
      const poNumber = "DEMO-PARTS-BOTH";
      const a = await orderOf([10_006, 10_006], { poNumber, poAmount: "472.28" });
      const b = await orderOf([10_006, 10_006], { poNumber, poAmount: "472.28" });
      await billLines(a.id, [0]);
      await billLines(b.id, [0]);
      const { id } = await startInvoiceDraft(db, a.id, "TAX", rita.id);
      await addOrderToDraft(db, id, b.id, rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      const all = await db.select().from(s.invoiceDocs).where(and(inArray(s.invoiceDocs.salesOrderId, [a.id, b.id]), eq(s.invoiceDocs.status, "RAISED")));
      expect(all.reduce((x, d) => x + toPaise(d.grandTotal), 0)).toBe(47_228);
    });

    it("rounding to whole rupees: each part stays within a rupee of its own value and together they are the order", async () => {
      await saveInvoiceSettings(db, { ...BASE_SETTINGS, rounding: "NEAREST" } as never);
      try {
        const o = await orderOf([10_036, 10_036, 10_036, 10_036, 10_036, 10_036]); // 118.43 each
        let sum = 0;
        for (let i = 0; i < 6; i++) {
          const d = await billLines(o.id, i < 5 ? [0] : undefined);
          expect(["118.00", "119.00"]).toContain(d.grandTotal);
          expect(Math.abs(toPaise(d.roundOff))).toBeLessThanOrEqual(100);
          expect(d.overrideReason).toBeNull();
          sum += toPaise(d.grandTotal);
        }
        expect(sum).toBe(toPaise(o.grand));
      } finally {
        await saveInvoiceSettings(db, { ...BASE_SETTINGS, rounding: "NONE" } as never);
      }
    });

    it("a part billed at another price is somebody's decision: the last invoice is not used to make up for it", async () => {
      const o = await orderOf([10_006, 10_006]);
      expect((await billLines(o.id, [0], { unitPrice: "90.00" })).grandTotal).toBe("106.20");
      expect((await billLines(o.id)).grandTotal).toBe("118.08");
    });

    it("an invoice really above what is left on the PO is still refused", async () => {
      const o = await orderOf([10_006, 10_006]);
      await db.update(s.purchaseOrders).set({ poAmount: "236.13" }).where(eq(s.purchaseOrders.id, (await getSo(o.id)).purchaseOrderId!));
      await billLines(o.id, [0]);
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await expect(raiseInvoiceDoc(db, id, rita.id)).rejects.toThrow(/more than what is left on PO/);
    });
  });

  describe("confirming, the number and the PO", () => {
    it("is refused in plain words until Accounts has chosen the pattern, and a failed confirm uses no number", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      // temporarily no rule
      await db.update(s.invoiceNumberRules).set({ pattern: "", scope: null, reset: null }).where(eq(s.invoiceNumberRules.kind, "SALES_ORDER"));
      await expect(confirmSalesOrder(db, id, rita.id)).rejects.toThrow(/not set up yet.*Settings > Invoicing/);
      expect((await getSo(id)).status).toBe("DRAFT");
      await db.update(s.invoiceNumberRules).set({ pattern: "SOD{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR" }).where(eq(s.invoiceNumberRules.kind, "SALES_ORDER"));
      const first = await confirmSalesOrder(db, id, rita.id);
      expect(first.number).toMatch(/^SOD2627\d{5}$/);
    });

    it("confirming gives the number and LOCKS the order; it cannot be confirmed twice or discarded", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      const { number } = await confirmSalesOrder(db, id, rita.id);
      const so = await getSo(id);
      expect(so).toMatchObject({ status: "CONFIRMED", number, confirmedBy: rita.id });
      expect(so.confirmedAt).toBeInstanceOf(Date);
      await expect(confirmSalesOrder(db, id, rita.id)).rejects.toThrow(/already confirmed/);
      await expect(saveSalesOrderDraft(db, id, await soFormOf(id), rita.id)).rejects.toThrow(/locked/);
      await expect(discardSalesOrderDraft(db, id, rita.id)).rejects.toThrow(/Only a draft/);
      const log = (await history("sales_order", id)).map((h) => h.summary).join("\n");
      expect(log).toMatch(/started a sales order from quotation/);
      expect(log).toMatch(new RegExp(`confirmed sales order ${number}`));
    });

    it("numbers run on and are never given twice", async () => {
      const a = await confirmedOrder();
      const b = await confirmedOrder();
      expect(Number(b.number.slice(-5))).toBe(Number(a.number.slice(-5)) + 1);
    });

    it("the PO is recorded for the customer ONLY when its number, date and amount are all known", async () => {
      const partial = await confirmedOrder(company, undefined);
      expect((await getSo(partial.id)).purchaseOrderId).toBeNull();
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await db.update(s.salesOrders).set({ poNumber: "DEMO-PO-1", poDate: today, poAmount: "20000.00" }).where(eq(s.salesOrders.id, id));
      await confirmSalesOrder(db, id, rita.id);
      const so = await getSo(id);
      expect(so.purchaseOrderId).not.toBeNull();
      const [po] = await db.select().from(s.purchaseOrders).where(eq(s.purchaseOrders.id, so.purchaseOrderId!));
      expect(po).toMatchObject({ poNumber: "DEMO-PO-1", poAmount: "20000.00", poDate: today });
    });

    it("a PO number and no date or amount is kept on the order without a purchase order row", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await db.update(s.salesOrders).set({ poNumber: "DEMO-PO-ONLY-NUMBER" }).where(eq(s.salesOrders.id, id));
      await confirmSalesOrder(db, id, rita.id);
      const so = await getSo(id);
      expect([so.poNumber, so.purchaseOrderId]).toEqual(["DEMO-PO-ONLY-NUMBER", null]);
    });

    it("two orders on one PO share its row; a different date or amount for the same PO number is refused", async () => {
      const a = await confirmedOrder(company, { number: "DEMO-PO-SHARED", date: today, amount: "50000.00" });
      const b = await confirmedOrder(company, { number: "DEMO-PO-SHARED", date: today, amount: "50000.00" });
      expect((await getSo(a.id)).purchaseOrderId).toBe((await getSo(b.id)).purchaseOrderId);
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await db.update(s.salesOrders).set({ poNumber: "DEMO-PO-SHARED", poDate: today, poAmount: "99999.00" }).where(eq(s.salesOrders.id, id));
      await expect(confirmSalesOrder(db, id, rita.id)).rejects.toThrow(/already on record for this customer with a different date or amount/);
      expect((await getSo(id)).status).toBe("DRAFT");
    });
  });

  describe("a revised PO", () => {
    it("keeps the old PO (number, date, amount) with who changed it and why; the reason is needed", async () => {
      const o = await confirmedOrder(company, { number: "DEMO-PO-R1", date: today, amount: "30000.00" });
      await expect(reviseSalesOrderPo(db, o.id, { number: "DEMO-PO-R1-REV", date: today, amount: "35000", fileId: null }, "no", rita.id)).rejects.toThrow(/at least 5 letters/);
      await reviseSalesOrderPo(db, o.id, { number: "DEMO-PO-R1-REV", date: today, amount: "35000", fileId: null }, "Customer raised the quantity", rita.id);
      const so = await getSo(o.id);
      expect(so).toMatchObject({ poNumber: "DEMO-PO-R1-REV", poAmount: "35000.00" });
      expect(so.poHistory).toHaveLength(1);
      expect(so.poHistory[0]).toMatchObject({ number: "DEMO-PO-R1", amount: "30000.00", changedBy: "Rita Raiser", reason: "Customer raised the quantity" });
      const [po] = await db.select().from(s.purchaseOrders).where(eq(s.purchaseOrders.id, so.purchaseOrderId!));
      expect(po).toMatchObject({ poNumber: "DEMO-PO-R1-REV", poAmount: "35000.00" });
      expect((await history("sales_order", o.id)).map((h) => h.summary).join("\n")).toMatch(/revised PO DEMO-PO-R1-REV.*Reason: Customer raised the quantity/);
    });

    it("a PO that arrives after the order was made is recorded the same way; a confirmed order needs all three details", async () => {
      const o = await confirmedOrder();
      await expect(reviseSalesOrderPo(db, o.id, { number: "DEMO-PO-LATE", date: null, amount: "", fileId: null }, "PO received later", rita.id)).rejects.toThrow(/number, date and amount/);
      await reviseSalesOrderPo(db, o.id, { number: "DEMO-PO-LATE", date: today, amount: "12000", fileId: null }, "PO received later", rita.id);
      const so = await getSo(o.id);
      expect(so.purchaseOrderId).not.toBeNull();
      expect(so.poHistory).toHaveLength(0);
    });

    it("a PO shared with another order is not changed from one of them", async () => {
      const a = await confirmedOrder(company, { number: "DEMO-PO-SH2", date: today, amount: "50000.00" });
      await confirmedOrder(company, { number: "DEMO-PO-SH2", date: today, amount: "50000.00" });
      await expect(reviseSalesOrderPo(db, a.id, { number: "DEMO-PO-SH2B", date: today, amount: "51000", fileId: null }, "Customer changed it", rita.id)).rejects.toThrow(/shared with other sales orders/);
    });
  });

  describe("tax invoices", () => {
    it("start from a confirmed sales order only, with all that is left to bill", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await expect(startInvoiceDraft(db, id, "TAX", rita.id)).rejects.toThrow(/confirmed sales order/);
      await confirmSalesOrder(db, id, rita.id);
      const doc = await startInvoiceDraft(db, id, "TAX", rita.id);
      const d = await getDoc(doc.id);
      expect(d).toMatchObject({ kind: "TAX", status: "DRAFT", number: null, deptCode: "ENV", companyId: company.id, salesOrderId: id, creditDays: 30, placeOfSupplyCode: "27", taxMode: "CGST_SGST", grandTotal: "16994.12" });
      expect(d.buyerRef).toBe("");
      expect(await docLines(doc.id)).toHaveLength(2);
    });

    it("raising gives the number, makes the older invoices row in the same step, and locks the document", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const r = await raiseInvoiceDoc(db, id, rita.id);
      expect(r.number).toMatch(/^ENV\/2627\d{5}$/);
      const d = await getDoc(id);
      expect(d).toMatchObject({ status: "RAISED", number: r.number, unregisteredBuyer: false, raisedBy: rita.id });
      expect(d.invoiceId).toBe(r.invoiceId);
      const [inv] = await db.select().from(s.invoices).where(eq(s.invoices.id, r.invoiceId!));
      expect(inv).toMatchObject({ invoiceNumber: r.number, invoiceDate: today, amount: "16994.12", creditDays: 30, dueDate: addDays(today, 30) });
      expect(d.dueDate).toBe(addDays(today, 30));
      const customerId = await db.transaction((tx) => ensureCustomerForCompany(tx, company.id));
      expect(inv.customerId).toBe(customerId);
      // locked
      await expect(saveInvoiceDraft(db, id, await formOf(id), rita.id)).rejects.toThrow(/locked/);
      await expect(discardInvoiceDraft(db, id, rita.id)).rejects.toThrow(/Only a draft/);
      await expect(raiseInvoiceDoc(db, id, rita.id)).rejects.toThrow(/already raised/);
      expect((await history("invoice_doc", id)).map((h) => h.action)).toEqual(["created", "raised"]);
    });

    it("a failure while raising leaves nothing behind: no number used, no older invoices row", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await db.update(s.invoiceDocLines).set({ hsnSac: "" }).where(eq(s.invoiceDocLines.docId, id));
      const before = (await db.select().from(s.invoices)).length;
      await expect(raiseInvoiceDoc(db, id, rita.id)).rejects.toThrow(/Line 1 .*HSN\/SAC code needed.*A tax invoice needs it on every line/);
      expect((await db.select().from(s.invoices)).length).toBe(before);
      expect(await getDoc(id)).toMatchObject({ status: "DRAFT", number: null, invoiceId: null });
      await db.update(s.invoiceDocLines).set({ hsnSac: "998346" }).where(eq(s.invoiceDocLines.docId, id));
      const ok = await raiseInvoiceDoc(db, id, rita.id);
      // the number that was refused was not used up: the next one in line is this one
      expect(ok.number).toMatch(/^ENV\/2627\d{5}$/);
    });

    it("an invoice number already in the older invoices table is skipped, never reused", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const customerId = await db.transaction((tx) => ensureCustomerForCompany(tx, company.id));
      const [taken] = await db.select({ n: s.invoiceCounters.lastSeq }).from(s.invoiceCounters).where(eq(s.invoiceCounters.key, `TAX_INVOICE|${financialYearOf(today)}|ENV`));
      const next = String((taken?.n ?? 0) + 1).padStart(5, "0");
      await db.insert(s.invoices).values({ customerId, invoiceNumber: `ENV/2627${next}`, invoiceDate: today, amount: "1.00", creditDays: 0, dueDate: today });
      const r = await raiseInvoiceDoc(db, id, rita.id);
      expect(r.number).not.toBe(`ENV/2627${next}`);
    });

    it("partial invoicing adds up against the order: a second invoice gets only what is left, and nothing can be billed twice over", async () => {
      const o = await confirmedOrder();
      const a = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const fa = await formOf(a.id);
      // bill only 4 of the 10 hours of line 1, and nothing of line 2
      await saveInvoiceDraft(db, a.id, { ...fa, lines: [{ ...fa.lines[0], qty: "4" }] }, rita.id);
      await raiseInvoiceDoc(db, a.id, rita.id);
      const lines = await soLines(o.id);
      const billed = await billedQtyByLine(db, o.id);
      expect(billed.get(lines[0].id)).toBe(4);
      const next = await formFromSalesOrder(db, o.id);
      expect(next.form.lines.map((l) => l.qty)).toEqual(["6.000", "4.000"]);
      // a second draft made BEFORE the first is raised could ask for too much: it is stopped when raised
      const b = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const c = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, b.id, rita.id);
      await expect(raiseInvoiceDoc(db, c.id, rita.id)).rejects.toThrow(/Line 1: only 0.000 is left to bill on the sales order \(10.000 is already on raised invoices\)/);
      await expect(formFromSalesOrder(db, o.id)).rejects.toThrow(/Everything on this sales order has already been billed/);
      expect((await getDoc(c.id)).status).toBe("DRAFT");
    });

    it("a buyer registered for GST needs a valid GST number: refused with a plain notice, allowed once it is filled in", async () => {
      const reg = await createCompany(db, { name: "Demo Registered Buyer Ltd", addressLine1: "Plot 2", city: "Pune", stateCode: "27", gstRegistered: null });
      const o = await confirmedOrder(reg);
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await expect(raiseInvoiceDoc(db, id, rita.id)).rejects.toThrow(/not known whether this company is registered for GST/);
      await setCompanyGst(db, reg.id, { registered: true, gstin: BUYER_GSTIN });
      // the document holds the company as it was on the day: the draft's bill-to is changed to the corrected details
      const f = await formOf(id);
      await saveInvoiceDraft(db, id, { ...f, billTo: { ...f.billTo, gstin: BUYER_GSTIN, gstRegistered: true } }, rita.id);
      const r = await raiseInvoiceDoc(db, id, rita.id);
      expect((await getDoc(id)).unregisteredBuyer).toBe(false);
      expect(r.number).toBeTruthy();
      // registered but no number typed
      const f2 = await formOf((await startInvoiceDraft(db, (await confirmedOrder(reg)).id, "TAX", rita.id)).id);
      expect(f2.billTo.gstin).toBe(BUYER_GSTIN);
    });

    it("a registered buyer with no GST number is refused; an unregistered buyer is allowed, marked, with GST still charged by the place of supply", async () => {
      const unreg = await createCompany(db, { name: "Demo Unregistered Buyer", addressLine1: "Shop 3", city: "Pune", stateCode: "27", gstRegistered: false });
      const o = await confirmedOrder(unreg);
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const r = await raiseInvoiceDoc(db, id, rita.id);
      const d = await getDoc(id);
      expect(d.unregisteredBuyer).toBe(true);
      expect(d).toMatchObject({ taxMode: "CGST_SGST", cgst: "1296.16", sgst: "1296.16" });
      expect(r.invoiceId).not.toBeNull();
      // registered, but the document's bill-to has no GST number
      const o2 = await confirmedOrder(company);
      const doc2 = await startInvoiceDraft(db, o2.id, "TAX", rita.id);
      const f = await formOf(doc2.id);
      await saveInvoiceDraft(db, doc2.id, { ...f, billTo: { ...f.billTo, gstin: "", gstRegistered: true } }, rita.id);
      await expect(raiseInvoiceDoc(db, doc2.id, rita.id)).rejects.toThrow(/registered for GST but its GST number is not filled in/);
    });

    it("an invoice dated in the future, or credit days outside 0 to 365, are refused", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const f = await formOf(id);
      await expect(saveInvoiceDraft(db, id, { ...f, docDate: addDays(today, 1) }, rita.id)).rejects.toThrow(/cannot be in the future/);
      await expect(saveInvoiceDraft(db, id, { ...f, creditDays: 400 }, rita.id)).rejects.toThrow(/0 to 365/);
      await saveInvoiceDraft(db, id, { ...f, docDate: addDays(today, -10), creditDays: 45 }, rita.id);
      const r = await raiseInvoiceDoc(db, id, rita.id);
      const [inv] = await db.select().from(s.invoices).where(eq(s.invoices.id, r.invoiceId!));
      expect(inv).toMatchObject({ invoiceDate: addDays(today, -10), creditDays: 45, dueDate: addDays(today, 35) });
    });

    it("rounding follows Settings > Invoicing: the grand total is rounded once and the difference is shown", async () => {
      await saveInvoiceSettings(db, { ...BASE_SETTINGS, rounding: "NEAREST" } as never);
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const d = await getDoc(id);
      // 16994.12 rounds to 16994.00
      expect(d).toMatchObject({ grandTotal: "16994.00", roundOff: "-0.12" });
      await saveInvoiceSettings(db, { ...BASE_SETTINGS, rounding: "NONE" } as never);
    });

    it("a proforma invoice has its own number, makes no older invoices row, and is cancelled with a reason", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "PROFORMA", rita.id);
      const before = (await db.select().from(s.invoices)).length;
      const r = await raiseInvoiceDoc(db, id, rita.id);
      expect(r.number).toMatch(/^PF2627\d{5}$/);
      expect(r.invoiceId).toBeNull();
      expect((await db.select().from(s.invoices)).length).toBe(before);
      expect((await billedQtyByLine(db, o.id)).size).toBe(0);
      await expect(cancelProforma(db, id, rita.id, "no")).rejects.toThrow(/at least 5 letters/);
      await cancelProforma(db, id, rita.id, "Customer asked for a tax invoice instead");
      expect(await getDoc(id)).toMatchObject({ status: "CANCELLED", cancelReason: "Customer asked for a tax invoice instead" });
    });
  });

  describe("the e-invoice details", () => {
    const IRN = "ab12".repeat(16);
    const einv = { irn: IRN, ackNo: "112010000123456", ackAt: "2026-12-20T14:05", signedQr: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmVk", ewayNo: "", ewayAt: "", transportMode: "" };

    it("are typed in after raising, never before, and kept with who entered them", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await expect(saveEinvoiceDetails(db, id, einv, fiona.id)).rejects.toThrow(/raise the invoice first/);
      await raiseInvoiceDoc(db, id, rita.id);
      await saveEinvoiceDetails(db, id, einv, fiona.id);
      const d = await getDoc(id);
      expect(d).toMatchObject({ irn: IRN, ackNo: "112010000123456", einvoiceBy: fiona.id });
      expect(d.ackAt?.toISOString()).toBe("2026-12-20T08:35:00.000Z");
      expect(d.signedQr).toBe(einv.signedQr);
      // the number and amounts of the raised invoice did not change
      expect(d.status).toBe("RAISED");
      // The IRN is registered: it cannot be cleared or changed (Pratham's list, item 17). The e-way bill and the transport details go with the goods, so they can still be added.
      await expect(saveEinvoiceDetails(db, id, { ...einv, irn: "", ackNo: "", ackAt: "", signedQr: "", ewayNo: "123456789012", ewayAt: "2026-12-21T09:00", transportMode: "Road" }, fiona.id)).rejects.toThrow(/registered and cannot be changed or cleared/);
      await expect(saveEinvoiceDetails(db, id, { ...einv, ackNo: "112010000999999" }, fiona.id)).rejects.toThrow(/registered and cannot be changed or cleared/);
      await expect(saveEinvoiceDetails(db, id, { ...einv, signedQr: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJvdGhlciJ9.b3RoZXI" }, fiona.id)).rejects.toThrow(/registered and cannot be changed or cleared/);
      await saveEinvoiceDetails(db, id, { ...einv, ewayNo: "123456789012", ewayAt: "2026-12-21T09:00", transportMode: "Road" }, fiona.id);
      expect(await getDoc(id)).toMatchObject({ irn: IRN, ackNo: "112010000123456", ewayNo: "123456789012", transportMode: "Road" });
      await expect(saveEinvoiceDetails(db, id, { ...einv, irn: "short" }, fiona.id)).rejects.toThrow(/64 letters and digits/);
      expect((await history("invoice_doc", id)).filter((h) => h.action === "e-invoice")).toHaveLength(2);
    });

    it("after raising only the narration changes, by the people who made the invoice, and not once the IRN is in (Pratham's list, item 17)", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await expect(saveRaisedNarration(db, id, "Too early", "Customer asked", rita.id)).rejects.toThrow(/draft is changed in its form/);
      await raiseInvoiceDoc(db, id, rita.id);
      const before = await getDoc(id);
      await expect(saveRaisedNarration(db, id, "No reason given", " ", rita.id)).rejects.toThrow(/write why/);
      expect(await saveRaisedNarration(db, id, "  Against PO 1234, delivery in two lots  ", "Customer asked", rita.id)).toBe(true);
      expect(await saveRaisedNarration(db, id, "Against PO 1234, delivery in two lots", "Customer asked", rita.id)).toBe(false); // the same words: nothing changes, nothing is logged
      const after = await getDoc(id);
      expect(after.notes).toBe("Against PO 1234, delivery in two lots");
      // Nothing else on the raised invoice moved: number, amounts, parties, dates.
      expect({ ...after, notes: before.notes, updatedAt: before.updatedAt }).toEqual(before);
      expect((await history("invoice_doc", id)).filter((h) => h.action === "narration")).toHaveLength(1);
      await expect(saveRaisedNarration(db, id, "x".repeat(DOC_LIMIT.notes + 1), "Customer asked", rita.id)).rejects.toThrow(/up to/);
      // With the IRN in, nothing changes any more, the narration included.
      await saveEinvoiceDetails(db, id, einv, fiona.id);
      await expect(saveRaisedNarration(db, id, "Changed after the IRN", "Customer asked", rita.id)).rejects.toThrow(/nothing on it can change any more/);
      expect((await getDoc(id)).notes).toBe("Against PO 1234, delivery in two lots");
    });

    it("a cancelled invoice keeps its words; a proforma invoice's narration still changes before it is cancelled", async () => {
      const o = await confirmedOrder();
      const pro = await startInvoiceDraft(db, o.id, "PROFORMA", rita.id);
      await raiseInvoiceDoc(db, pro.id, rita.id);
      expect(await saveRaisedNarration(db, pro.id, "Advance against delivery", "Customer asked", rita.id)).toBe(true);
      await cancelProforma(db, pro.id, rita.id, "Customer asked for a tax invoice instead");
      await expect(saveRaisedNarration(db, pro.id, "After cancelling", "Customer asked", rita.id)).rejects.toThrow(/was cancelled/);
    });

    it("an unregistered buyer has no IRN; only the e-way bill and transport can be entered", async () => {
      const unreg = await createCompany(db, { name: "Demo Unregistered Two", addressLine1: "Shop 4", city: "Pune", stateCode: "27", gstRegistered: false });
      const o = await confirmedOrder(unreg);
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      await expect(saveEinvoiceDetails(db, id, einv, fiona.id)).rejects.toThrow(/unregistered buyer, so it has no IRN/);
      await saveEinvoiceDetails(db, id, { ...einv, irn: "", ackNo: "", ackAt: "", signedQr: "", transportMode: "Rail" }, fiona.id);
      expect((await getDoc(id)).transportMode).toBe("Rail");
    });
  });

  describe("cancelling a raised tax invoice (approval table row 5)", () => {
    it("the approval table says Levels 3 and 11 ask to cancel an invoice; Invoicing checks its own permission and department too; the reason is needed; nothing changes until it is approved", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const raised = await raiseInvoiceDoc(db, id, rita.id);
      // Row 5 says Levels 3 and 11 ask (Pratham's item 16); the department's head and Level 11 approve first (two people), then the AGM or the MD.
      const [row5] = await db.select().from(s.approvalRules).where(eq(s.approvalRules.key, "invoice_or_order_cancel"));
      expect(row5).toMatchObject({ requestedBy: ["level:3", "level:11"], firstApprovers: ["dept_head+level:11"], finalApprovers: ["agm", "md"] });
      expect(await mayAsk(db, "invoice_or_order_cancel", hod.id)).toBe(false);
      expect(await mayAsk(db, "invoice_or_order_cancel", rita.id)).toBe(true);
      expect(await mayAsk(db, "invoice_or_order_cancel", fiona.id)).toBe(true);
      // Invoicing asks from its own permission checks (the action has already checked invoicing.cancel and the department).
      await expect(askCancelInvoice(db, id, rita.id, "no")).rejects.toThrow(/at least 5 letters/);
      const { requestId } = await askCancelInvoice(db, id, rita.id, "Wrong customer name on it");
      expect(await getDoc(id)).toMatchObject({ status: "RAISED", cancelRequestId: requestId });
      expect((await db.select().from(s.invoices).where(eq(s.invoices.id, raised.invoiceId!))).length).toBe(1);
      await expect(askCancelInvoice(db, id, rita.id, "Wrong customer name on it")).rejects.toThrow(/already a request waiting/);
      // the asker cannot approve their own request; the head and Finance approve first, then the AGM or MD
      await expect(decideFlow(db, requestId, rita.id, "APPROVE", "I approve my own")).rejects.toThrow();
      await firstApproval(requestId, "Customer name is wrong");
      expect((await getDoc(id)).status).toBe("RAISED");
      await decideFlow(db, requestId, agm.id, "APPROVE", "Approved to cancel");
      const d = await getDoc(id);
      expect(d).toMatchObject({ status: "CANCELLED", cancelReason: "Wrong customer name on it", cancelRequestId: null, invoiceId: null, number: raised.number });
      // the older invoices row (dues, ageing) is gone; the number stays on the document
      expect((await db.select().from(s.invoices).where(eq(s.invoices.id, raised.invoiceId!))).length).toBe(0);
      // the quantity is free to bill again, and a replacement can be started once
      expect((await billedQtyByLine(db, o.id)).size).toBe(0);
      const rep = await startReplacementDraft(db, id, rita.id);
      expect(await getDoc(rep.id)).toMatchObject({ status: "DRAFT", replacesId: id, kind: "TAX", number: null });
      await expect(startReplacementDraft(db, id, rita.id)).rejects.toThrow(/already been started/);
      const r2 = await raiseInvoiceDoc(db, rep.id, rita.id);
      expect(r2.number).not.toBe(raised.number);
      expect((await history("invoice_doc", id)).map((h) => h.action)).toEqual(["created", "raised", "cancel asked", "cancelled"]);
    });

    it("a rejected or withdrawn request leaves the invoice as it was", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      const a = await askCancelInvoice(db, id, rita.id, "Asked by mistake once");
      await decideFlow(db, a.requestId, fiona.id, "REJECT", "The invoice is right");
      expect(await getDoc(id)).toMatchObject({ status: "RAISED", cancelRequestId: null });
      const b = await askCancelInvoice(db, id, rita.id, "Asked again by mistake");
      await cancelFlow(db, b.requestId, rita.id, "Withdrawn");
      expect(await getDoc(id)).toMatchObject({ status: "RAISED", cancelRequestId: null });
    });

    it("an invoice with a payment against it cannot be cancelled", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const raised = await raiseInvoiceDoc(db, id, rita.id);
      await db.insert(s.payments).values({ invoiceId: raised.invoiceId!, amount: "100.00", paidOn: today, mode: "BANK" });
      await expect(askCancelInvoice(db, id, rita.id, "Wrong customer name on it")).rejects.toThrow(/payment has been recorded/);
    });

    it("a draft is discarded, not cancelled; Finance may ask too, and the first approver is then the other Level 11 person", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await expect(askCancelInvoice(db, id, rita.id, "Not needed any more")).rejects.toThrow(/discarded, not cancelled/);
      await raiseInvoiceDoc(db, id, rita.id);
      const { requestId } = await askCancelInvoice(db, id, fiona.id, "Wrong customer name on it");
      await expect(decideFlow(db, requestId, fiona.id, "APPROVE", "Approving my own")).rejects.toThrow();
      await firstApproval(requestId, "Looks right to cancel", finn);
      await decideFlow(db, requestId, md.id, "APPROVE", "Approved to cancel");
      expect((await getDoc(id)).status).toBe("CANCELLED");
    });

    it("the first approval needs the department's head AND a Level 11 person (either one first); one alone does not move it on, and the AGM cannot jump in", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      const { requestId } = await askCancelInvoice(db, id, rita.id, "Wrong customer name on it");
      const stage = async () => (await db.select().from(s.flowRequests).where(eq(s.flowRequests.id, requestId)))[0];
      expect(await stage()).toMatchObject({ status: "WAITING", stage: "FIRST", firstTokens: ["dept_head+level:11"], finalTokens: ["agm", "md"] });
      // the AGM and the MD wait for the first approval
      await expect(decideFlow(db, requestId, agm.id, "APPROVE", "Too early")).rejects.toThrow(/waiting for the first approval/);
      // Accounts alone: still the first step
      await decideFlow(db, requestId, fiona.id, "APPROVE", "Accounts agrees");
      expect(await stage()).toMatchObject({ status: "WAITING", stage: "FIRST" });
      await expect(decideFlow(db, requestId, fiona.id, "APPROVE", "Again")).rejects.toThrow(/already approved/);
      await expect(decideFlow(db, requestId, agm.id, "APPROVE", "Still too early")).rejects.toThrow(/waiting for the first approval/);
      // the head completes the first step: now the AGM or MD, and not the two who gave the first approval
      await decideFlow(db, requestId, hod.id, "APPROVE", "The department's head agrees");
      expect(await stage()).toMatchObject({ status: "WAITING", stage: "FINAL" });
      await expect(decideFlow(db, requestId, fiona.id, "APPROVE", "Again as the final one")).rejects.toThrow();
      expect((await getDoc(id)).status).toBe("RAISED");
      await decideFlow(db, requestId, agm.id, "APPROVE", "Approved to cancel");
      expect((await getDoc(id)).status).toBe("CANCELLED");
    });

    it("applying a cancel twice changes nothing more", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      const { requestId } = await askCancelInvoice(db, id, rita.id, "Wrong customer name on it");
      await firstApproval(requestId, "Customer name is wrong");
      await decideFlow(db, requestId, agm.id, "APPROVE", "Approved to cancel");
      await db.transaction((tx) => applyInvoiceCancel(tx, id, "again", rita.id));
      expect((await getDoc(id)).cancelReason).toBe("Wrong customer name on it");
    });
  });

  describe("cancelling a confirmed sales order (approval table row 5)", () => {
    it("is asked with a reason and decided by the approval table; the number stays on record; its draft invoices go", async () => {
      const o = await confirmedOrder();
      const draftInvoice = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await expect(askCancelSalesOrder(db, o.id, rita.id, "no")).rejects.toThrow(/at least 5 letters/);
      const { requestId } = await askCancelSalesOrder(db, o.id, rita.id, "The customer withdrew the order");
      expect((await getSo(o.id)).status).toBe("CONFIRMED");
      await firstApproval(requestId, "Customer withdrew the order");
      await decideFlow(db, requestId, md.id, "APPROVE", "Approved to cancel");
      expect(await getSo(o.id)).toMatchObject({ status: "CANCELLED", number: o.number, cancelReason: "The customer withdrew the order", cancelRequestId: null });
      expect(await getDoc(draftInvoice.id)).toBeUndefined();
      // a cancelled order frees the quotation for a new one, and cannot be billed
      await expect(startInvoiceDraft(db, o.id, "TAX", rita.id)).rejects.toThrow(/was cancelled/);
      await startSalesOrder(db, o.quotationId, rita.id);
    });

    it("is refused while an invoice is raised on the order, at the ask and again just before the last approval", async () => {
      const o = await confirmedOrder();
      const { requestId } = await askCancelSalesOrder(db, o.id, rita.id, "The customer withdrew the order");
      const doc = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, doc.id, rita.id);
      await firstApproval(requestId, "Customer withdrew the order");
      await expect(decideFlow(db, requestId, agm.id, "APPROVE", "Approved to cancel")).rejects.toThrow(/documents have been raised on this sales order/);
      expect((await getSo(o.id)).status).toBe("CONFIRMED");
      const o2 = await confirmedOrder();
      const d2 = await startInvoiceDraft(db, o2.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, d2.id, rita.id);
      await expect(askCancelSalesOrder(db, o2.id, rita.id, "The customer withdrew the order")).rejects.toThrow(/Please cancel them first/);
    });

    it("a draft is discarded, not cancelled", async () => {
      const q = await acceptedQuotation();
      const { id } = await startSalesOrder(db, q.id, rita.id);
      await expect(askCancelSalesOrder(db, id, rita.id, "Not needed any more")).rejects.toThrow(/discarded, not cancelled/);
    });
  });

  describe("asking to cancel when nobody else could approve", () => {
    it("the head of the department who asks cannot be the head who approves: with one head, the ask is refused in plain words", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      await expect(askCancelInvoice(db, id, hod.id, "Wrong customer name on it")).rejects.toThrow(/first approval of this request needs two different people \(the head of the department and Level 11\).*no other approver exists/);
      expect(await getDoc(id)).toMatchObject({ status: "RAISED", cancelRequestId: null });
    });

    it("a Level 11 asker who is the only Level 11 person gets a plain notice that no other approver exists; nothing is asked, nothing is approved on their own", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      const so = await confirmedOrder();
      const waiting = async () => (await db.select().from(s.flowRequests).where(eq(s.flowRequests.ruleKey, "invoice_or_order_cancel"))).length;
      const before = await waiting();
      // Finn leaves Level 11: Fiona is now the only one.
      const [level11] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, 11));
      await db.delete(s.userRoles).where(and(eq(s.userRoles.userId, finn.id), eq(s.userRoles.roleId, level11.id)));
      try {
        await expect(askCancelInvoice(db, id, fiona.id, "Wrong customer name on it")).rejects.toThrow(/no other approver exists/);
        await expect(askCancelSalesOrder(db, so.id, fiona.id, "The customer withdrew the order")).rejects.toThrow(/nobody approves their own request/);
        expect(await waiting()).toBe(before);
        expect(await getDoc(id)).toMatchObject({ status: "RAISED", cancelRequestId: null });
        expect((await getSo(so.id)).cancelRequestId).toBeNull();
        // Level 3 asking is fine: the other approver is Fiona, who did not ask
        const { requestId } = await askCancelInvoice(db, id, rita.id, "Wrong customer name on it");
        await expect(decideFlow(db, requestId, rita.id, "APPROVE", "Approving my own")).rejects.toThrow(/your own request/);
        await cancelFlow(db, requestId, rita.id, "Withdrawn");
      } finally {
        await giveLevel(finn.id, 11);
      }
      // Finn is back: Fiona may ask again, and Finn approves
      const ok = await askCancelInvoice(db, id, fiona.id, "Wrong customer name on it");
      await expect(decideFlow(db, ok.requestId, fiona.id, "APPROVE", "Approving my own")).rejects.toThrow(/your own request/);
      await cancelFlow(db, ok.requestId, fiona.id, "Withdrawn");
    });
  });

  describe("the PO limits (invoicing.override)", () => {
    const REASON = "The customer confirmed the extra work by email";
    it("an invoice cannot be for more than what is left on its PO: refused in plain words, the draft and the number stay as they were", async () => {
      const c = await createCompany(db, { name: "Demo Limit Works", addressLine1: "Plot 11", city: "Pune", stateCode: "27", gstRegistered: true, gstin: BUYER_GSTIN });
      const o = await orderOnPo(c, { number: "PO/LIM/1", date: today, amount: "20000.00" }); // the order is 16,994.12
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      // the customer's PO is lowered after the order was confirmed (a revised PO): only 10,000.00 is left
      await db.update(s.purchaseOrders).set({ poAmount: "10000.00" }).where(eq(s.purchaseOrders.id, (await getSo(o.id)).purchaseOrderId!));
      const nextBefore = (await db.select().from(s.invoiceCounters)).map((r) => `${r.key}:${r.lastSeq}`).sort();
      await expect(raiseInvoiceDoc(db, id, rita.id)).rejects.toThrow(/more than what is left on PO PO\/LIM\/1: ₹10,000\.00 of ₹10,000\.00/);
      await expect(raiseInvoiceDoc(db, id, rita.id)).rejects.toThrow(/invoicing\.override/);
      expect(await getDoc(id)).toMatchObject({ status: "DRAFT", number: null, overrideReason: null });
      expect((await db.select().from(s.invoiceCounters)).map((r) => `${r.key}:${r.lastSeq}`).sort()).toEqual(nextBefore);
      // a reason that is too short is refused before anything else
      expect(() => cleanOverride("no")).toThrow(/at least 5 letters/);
      expect(cleanOverride("")).toBeNull();
      // with the override and a reason it is raised, and the reason, who and when are kept
      const raised = await raiseInvoiceDoc(db, id, fiona.id, undefined, cleanOverride(REASON));
      const d = await getDoc(id);
      expect(d).toMatchObject({ status: "RAISED", number: raised.number, overrideReason: REASON, overrideBy: fiona.id });
      expect(d.overrideAt).toBeInstanceOf(Date);
      const h = await history("invoice_doc", id);
      expect(h.map((x) => x.action)).toEqual(["created", "raised", "PO balance", "past the PO balance"]);
      expect(h.at(-1)!.summary).toContain(REASON);
      // the balance of the PO after this invoice is kept in History, and an overbilled PO says by how much (never a negative amount)
      expect(h[2].summary).toBe("PO PO/LIM/1: ₹16,994.12 of ₹10,000.00 is now invoiced. The invoices are ₹6,994.12 above the PO amount.");
      // what is left on the PO shows as over, not hidden
      expect((await poPositions(db, { purchaseOrderId: (await getSo(o.id)).purchaseOrderId! }))[0]).toMatchObject({ invoiced: "16994.12", balance: "-6994.12" });
    });

    it("the PO balance counts only raised tax invoices: a draft, a proforma and a cancelled invoice leave the room as it was; an invoice that just fits is raised without an override", async () => {
      const c = await createCompany(db, { name: "Demo Fit Works", addressLine1: "Plot 12", city: "Pune", stateCode: "27", gstRegistered: true, gstin: BUYER_GSTIN });
      const o = await orderOnPo(c, { number: "PO/FIT/1", date: today, amount: "16994.12" }); // exactly the order
      const proforma = await startInvoiceDraft(db, o.id, "PROFORMA", rita.id);
      await raiseInvoiceDoc(db, proforma.id, rita.id);
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      expect((await getDoc(id)).overrideReason).toBeNull();
      // History keeps what is left on the PO after the invoice: the proforma did not count, this one fills the PO exactly
      expect((await history("invoice_doc", id)).find((x) => x.action === "PO balance")!.summary).toBe("PO PO/FIT/1: ₹16,994.12 of ₹16,994.12 is now invoiced. ₹0.00 is left on it.");
      expect((await history("invoice_doc", proforma.id)).map((x) => x.action)).not.toContain("PO balance");
      // cancelled: the room is back
      const { requestId } = await askCancelInvoice(db, id, rita.id, "Wrong customer name on it");
      await firstApproval(requestId, "Customer name is wrong");
      await decideFlow(db, requestId, agm.id, "APPROVE", "Approved to cancel");
      const again = await startReplacementDraft(db, id, rita.id);
      await raiseInvoiceDoc(db, again.id, rita.id);
      expect((await getDoc(again.id)).overrideReason).toBeNull();
    });

    it("confirming a sales order cannot take the orders on one PO above the PO amount unless someone with the override says why", async () => {
      const c = await createCompany(db, { name: "Demo Two Orders Works", addressLine1: "Plot 13", city: "Pune", stateCode: "27", gstRegistered: true, gstin: BUYER_GSTIN });
      const po = { number: "PO/TWO/1", date: today, amount: "20000.00" };
      const first = await orderOnPo(c, po); // 16,994.12 of 20,000.00
      const q = await acceptedQuotation(c);
      const second = await startSalesOrder(db, q.id, rita.id);
      await db.update(s.salesOrders).set({ poNumber: po.number, poDate: po.date, poAmount: po.amount }).where(eq(s.salesOrders.id, second.id));
      await expect(confirmSalesOrder(db, second.id, rita.id)).rejects.toThrow(/would take the orders on PO PO\/TWO\/1 to ₹33,988\.24, more than the PO amount of ₹20,000\.00/);
      expect(await getSo(second.id)).toMatchObject({ status: "DRAFT", number: null, purchaseOrderId: null });
      const done = await confirmSalesOrder(db, second.id, fiona.id, cleanOverride(REASON));
      const so2 = await getSo(second.id);
      expect(so2).toMatchObject({ status: "CONFIRMED", number: done.number, overrideReason: REASON, overrideBy: fiona.id });
      expect((await getSo(first.id)).overrideReason).toBeNull();
      expect((await history("sales_order", second.id)).map((x) => x.action)).toContain("past the PO amount");
      // History keeps what the orders on the PO come to when each one is confirmed
      expect((await history("sales_order", second.id)).find((x) => x.action === "PO balance")!.summary).toBe("PO PO/TWO/1: the confirmed sales orders on it now come to ₹33,988.24 of the PO amount of ₹20,000.00. The orders are ₹13,988.24 above the PO amount.");
      expect((await history("sales_order", first.id)).find((x) => x.action === "PO balance")!.summary).toBe("PO PO/TWO/1: the confirmed sales orders on it now come to ₹16,994.12 of the PO amount of ₹20,000.00. ₹3,005.88 is left to order.");
      // a cancelled order no longer counts against the PO
      await db.update(s.salesOrders).set({ status: "CANCELLED" }).where(eq(s.salesOrders.id, second.id));
      const third = await orderOnPo(c, po, cleanOverride(REASON));
      expect((await getSo(third.id)).overrideReason).toBe(REASON); // 16,994.12 + 16,994.12 again
    });

    it("two invoices raised at the same moment cannot both fit in what is left on the PO", async () => {
      const c = await createCompany(db, { name: "Demo Race Works", addressLine1: "Plot 14", city: "Pune", stateCode: "27", gstRegistered: true, gstin: BUYER_GSTIN });
      const po = { number: "PO/RACE/1", date: today, amount: "20000.00" };
      const a = await orderOnPo(c, po);
      const b = await orderOnPo(c, po, cleanOverride(REASON)); // the second order was allowed past the PO amount; its invoice is another matter
      const da = await startInvoiceDraft(db, a.id, "TAX", rita.id);
      const dbb = await startInvoiceDraft(db, b.id, "TAX", rita.id);
      const results = await Promise.allSettled([raiseInvoiceDoc(db, da.id, rita.id), raiseInvoiceDoc(db, dbb.id, rita.id)]);
      expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
      const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(String(lost.reason)).toMatch(/more than what is left on PO PO\/RACE\/1/);
      const raisedCount = [await getDoc(da.id), await getDoc(dbb.id)].filter((d) => d.status === "RAISED").length;
      expect(raisedCount).toBe(1);
    });

    it("an order with no PO row (number only, or no PO at all) has no limit to go past", async () => {
      const o = await confirmedOrder();
      const { id } = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, id, rita.id);
      expect((await getDoc(id)).overrideReason).toBeNull();
    });
  });

  describe("what the screens read", () => {
    it("the PO position is the PO amount less the raised tax invoices; a draft, a proforma and a cancelled invoice do not count", async () => {
      const company2 = await createCompany(db, { name: "Demo Position Works", addressLine1: "Plot 5", city: "Pune", stateCode: "27", gstRegistered: true, gstin: BUYER_GSTIN });
      const o = await confirmedOrder(company2, { number: "PO/POS/1", date: today, amount: "20000.00" });
      const so = await getSo(o.id);
      const find = async () => (await poPositions(db, { purchaseOrderId: so.purchaseOrderId! }))[0];
      expect(await find()).toMatchObject({ poNumber: "PO/POS/1", poAmount: "20000.00", invoiced: "0.00", balance: "20000.00", company: company2.name });
      const draft = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      expect((await find()).invoiced).toBe("0.00");
      const f = await formOf(draft.id);
      await saveInvoiceDraft(db, draft.id, { ...f, lines: [{ ...f.lines[0], qty: "4" }] }, rita.id);
      const proforma = await startInvoiceDraft(db, o.id, "PROFORMA", rita.id);
      await raiseInvoiceDoc(db, proforma.id, rita.id);
      expect((await find()).invoiced).toBe("0.00");
      await raiseInvoiceDoc(db, draft.id, rita.id);
      // 4 x 1000 less 10% = 3600.00 + 18% = 4248.00
      expect(await find()).toMatchObject({ invoiced: "4248.00", balance: "15752.00" });
      expect((await find()).orders).toEqual([{ id: o.id, number: o.number, status: "CONFIRMED" }]);
      expect((await poPositions(db, { onlyOpen: true })).some((x) => x.purchaseOrderId === so.purchaseOrderId)).toBe(true);
      const d = (await getInvoiceDetail(db, draft.id))!;
      expect(d.po).toMatchObject({ poNumber: "PO/POS/1", balance: "15752.00" });
      const sod = (await getSalesOrderDetail(db, o.id))!;
      expect(sod.po?.balance).toBe("15752.00");
      expect(sod.lines.map((l) => [l.billedQty, l.leftQty])).toEqual([["4.000", "6.000"], ["0.000", "4.000"]]);
      expect(sod.docs.map((x) => x.kind).sort()).toEqual(["PROFORMA", "TAX"]);
    });

    it("an order with nothing left on its PO is not listed as open; a cancelled order leaves the position", async () => {
      const company2 = await createCompany(db, { name: "Demo Full Billing Works", addressLine1: "Plot 6", city: "Pune", stateCode: "27", gstRegistered: true, gstin: BUYER_GSTIN });
      const o = await confirmedOrder(company2, { number: "PO/FULL/1", date: today, amount: "16994.12" });
      const so = await getSo(o.id);
      const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, d.id, rita.id);
      expect((await poPositions(db, { purchaseOrderId: so.purchaseOrderId! }))[0]).toMatchObject({ invoiced: "16994.12", balance: "0.00" });
      expect((await poPositions(db, { onlyOpen: true })).some((x) => x.purchaseOrderId === so.purchaseOrderId)).toBe(false);
    });

    it("accepted quotations wait for a sales order until one is made; a cancelled order puts the quotation back", async () => {
      const q = await acceptedQuotation();
      const waiting = async () => (await waitingQuotations(db, 500)).some((w) => w.id === q.id);
      expect(await waiting()).toBe(true);
      const { id } = await startSalesOrder(db, q.id, rita.id);
      expect(await waiting()).toBe(false);
      await confirmSalesOrder(db, id, rita.id);
      expect(await waiting()).toBe(false);
      await db.update(s.salesOrders).set({ status: "CANCELLED" }).where(eq(s.salesOrders.id, id));
      expect(await waiting()).toBe(true);
      const sent = await acceptedQuotation(company, { status: "SENT" });
      const gone = await acceptedQuotation(company, { cancelledAt: new Date() });
      const ids = (await waitingQuotations(db, 500)).map((w) => w.id);
      expect(ids).not.toContain(sent.id);
      expect(ids).not.toContain(gone.id);
    });

    it("the lists search by number, customer, quotation and PO, filter by status and kind, and count what matches", async () => {
      const company2 = await createCompany(db, { name: "Demo Listing 100% Works_Ltd", addressLine1: "Plot 7", city: "Pune", stateCode: "27", gstRegistered: true, gstin: BUYER_GSTIN });
      const o = await confirmedOrder(company2, { number: "PO/LIST/77", date: today, amount: "20000.00" });
      const a = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await startInvoiceDraft(db, o.id, "PROFORMA", rita.id); // nothing is left to start one on once the order is fully billed
      const r = await raiseInvoiceDoc(db, a.id, rita.id);
      expect((await listSalesOrders(db, { q: "Listing 100%" })).rows.map((x) => x.id)).toEqual([o.id]);
      expect((await listSalesOrders(db, { q: "100% Works_" })).total).toBe(1);
      expect((await listSalesOrders(db, { q: "100%Works" })).total).toBe(0); // a typed % is a character, not "anything"
      expect((await listSalesOrders(db, { q: "Listing 100_ Works" })).total).toBe(0); // and so is a typed _
      expect((await listSalesOrders(db, { q: "PO/LIST/77" })).rows[0]).toMatchObject({ id: o.id, status: "CONFIRMED", deptCode: "ENV", poNumber: "PO/LIST/77", invoiced: "16994.12" });
      expect((await listSalesOrders(db, { q: o.number!, status: "DRAFT" })).total).toBe(0);
      expect((await listInvoiceDocs(db, { q: r.number! })).rows.map((x) => x.id)).toEqual([a.id]);
      expect((await listInvoiceDocs(db, { q: "Listing 100%", kinds: ["TAX"] })).total).toBe(1);
      expect((await listInvoiceDocs(db, { q: "Listing 100%", kinds: ["PROFORMA"] })).rows[0]).toMatchObject({ status: "DRAFT", number: null, hasIrn: false });
      expect((await listInvoiceDocs(db, { q: "Listing 100%", status: "RAISED" })).rows[0]).toMatchObject({ id: a.id, salesOrderNumber: o.number, grandTotal: "16994.12", hasIrn: false, unregisteredBuyer: false });
      expect((await listInvoiceDocs(db, { q: "Listing 100%", limit: 1, offset: 1 })).rows).toHaveLength(1);
      expect((await listInvoiceDocs(db, { q: "Listing 100%", limit: 1, offset: 5 })).rows).toHaveLength(0);
      // The date range (both days included): today is inside, a range that ends yesterday or starts tomorrow is not, and the total follows it.
      const day = (n: number) => addDays(today, n);
      expect((await listSalesOrders(db, { q: "Listing 100%", from: today, to: today })).total).toBe(1);
      expect((await listSalesOrders(db, { q: "Listing 100%", from: day(-30), to: day(-1) })).total).toBe(0);
      expect((await listSalesOrders(db, { q: "Listing 100%", from: day(1) })).total).toBe(0);
      expect((await listSalesOrders(db, { q: "Listing 100%", to: day(1) })).rows.map((x) => x.id)).toEqual([o.id]);
      expect((await listInvoiceDocs(db, { q: "Listing 100%", from: today, to: today })).total).toBe(2);
      expect((await listInvoiceDocs(db, { q: "Listing 100%", from: day(-30), to: day(-1) })).total).toBe(0);
      expect((await listInvoiceDocs(db, { q: "Listing 100%", from: day(1), to: day(30) })).rows).toHaveLength(0);
    });

    it("an invoice shows what is left to bill on each order line, and the one it replaces", async () => {
      const o = await confirmedOrder();
      const a = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const fa = await formOf(a.id);
      await saveInvoiceDraft(db, a.id, { ...fa, lines: [{ ...fa.lines[0], qty: "4" }] }, rita.id);
      await raiseInvoiceDoc(db, a.id, rita.id);
      const lines = await soLines(o.id);
      const b = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const detail = (await getInvoiceDetail(db, b.id))!;
      expect(detail.leftBySoLine[lines[0].id]).toBe("6.000");
      expect(detail.leftBySoLine[lines[1].id]).toBe("4.000");
      expect(detail.salesOrder).toMatchObject({ id: o.id, number: o.number });
      const { requestId } = await askCancelInvoice(db, a.id, rita.id, "The customer asked for a change");
      await firstApproval(requestId, "Agreed with the customer");
      await decideFlow(db, requestId, agm.id, "APPROVE", "Approved");
      const r = await startReplacementDraft(db, a.id, rita.id);
      const rd = (await getInvoiceDetail(db, r.id))!;
      expect(rd.replaces).toMatchObject({ id: a.id });
      const old = (await getInvoiceDetail(db, a.id))!;
      expect(old.replacedBy).toMatchObject({ id: r.id, status: "DRAFT" });
      expect(old.doc.status).toBe("CANCELLED");
      expect(await getInvoiceDetail(db, "00000000-0000-4000-8000-000000000000")).toBeNull();
      expect(await getSalesOrderDetail(db, "00000000-0000-4000-8000-000000000000")).toBeNull();
    });
  });

  describe("the PDFs", () => {
    const IRN = "ab12".repeat(16);
    const einv = { irn: IRN, ackNo: "112010000123456", ackAt: "2026-12-20T14:05", signedQr: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmVk", ewayNo: "", ewayAt: "", transportMode: "" };
    const pages = async (el: unknown) => {
      const buf = await renderToBuffer(el as Parameters<typeof renderToBuffer>[0]);
      expect(Buffer.from(buf).subarray(0, 5).toString()).toBe("%PDF-");
      return (await PDFDocument.load(buf)).getPageCount();
    };

    it("a raised tax invoice prints every copy, works out the tax summary (the sample-matching sheet does not draw it) and nothing of the e-invoice details until the IRN is typed in", async () => {
      const o = await confirmedOrder();
      const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const r = await raiseInvoiceDoc(db, d.id, rita.id);
      const m = (await getInvoicePdfModel(d.id))!;
      expect(m).toMatchObject({ title: "Tax Invoice", mark: null, number: r.number, taxMode: "CGST_SGST", einvoice: { state: "NOT_ENTERED" } });
      expect(m.copies).toEqual(["Original for Recipient", "Duplicate for Transporter", "Triplicate for Supplier"]);
      expect(m.totals).toMatchObject({ taxablePaise: 1440180, cgstPaise: 129616, sgstPaise: 129616, igstPaise: 0, grandPaise: 1699412 });
      expect(m.words).toBe("Rupees Sixteen Thousand Nine Hundred Ninety-Four and Twelve Paise Only");
      expect(m.summary).toHaveLength(1);
      expect(m.summary[0]).toMatchObject({ hsnSac: "998346", gstPct: 18, taxablePaise: 1440180, cgstPaise: 129616, sgstPaise: 129616 });
      expect(m.org.name.length).toBeGreaterThan(0);
      expect(m.bank.accountNo).toBe("000011112222");
      expect(m.placeOfSupply).toBe("Maharashtra (27)");
      expect(await pages(createElement(InvoicePdf, { model: m }))).toBeGreaterThanOrEqual(3);
    });

    /** The text drawn on a page by the page-number stamp (Helvetica, hex strings in the content streams). */
    const stamped = (page: PDFPage): string[] => {
      const contents = page.node.Contents();
      const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
      const out: string[] = [];
      for (const r of refs) {
        const stream = page.doc.context.lookup(r);
        if (!(stream instanceof PDFRawStream)) continue;
        const text = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
        for (const m of text.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out.push(Buffer.from(m[1], "hex").toString("latin1"));
      }
      return out;
    };

    it("each copy numbers itself: 'Page 1 of 1' on every sheet, never a count across the copies; a copy that runs over says 1 of 2 and 2 of 2 on its own", async () => {
      const o = await confirmedOrder();
      const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const r = await raiseInvoiceDoc(db, d.id, rita.id);
      const m = (await getInvoicePdfModel(d.id))!;
      const doc = await PDFDocument.load(await renderInvoicePdf(m));
      expect(doc.getPageCount()).toBe(3);
      for (const page of doc.getPages()) {
        const t = stamped(page);
        expect(t).toHaveLength(1);
        expect(t[0]).toContain(`${r.number} \xb7 Page 1 of 1`);
        expect(t[0]).not.toContain("of 3");
      }
      // a long invoice: every copy takes two pages and numbers itself 1 of 2, 2 of 2
      const long = { ...m, lines: Array.from({ length: 40 }, () => ({ ...m.lines[0] })) };
      const longDoc = await PDFDocument.load(await renderInvoicePdf(long));
      const per = longDoc.getPageCount() / 3;
      expect(Number.isInteger(per) && per >= 2).toBe(true);
      const labels = longDoc.getPages().map((p) => stamped(p)[0].replace(`${r.number} \xb7 `, ""));
      for (let c = 0; c < 3; c++) expect(labels.slice(c * per, (c + 1) * per)).toEqual(Array.from({ length: per }, (_, i) => `Page ${i + 1} of ${per}`));
      // a draft is one sheet
      const o2 = await confirmedOrder();
      const draft = await startInvoiceDraft(db, o2.id, "TAX", rita.id);
      const one = await PDFDocument.load(await renderInvoicePdf((await getInvoicePdfModel(draft.id))!));
      expect(one.getPageCount()).toBe(1);
      expect(stamped(one.getPage(0))[0]).toContain("Draft \xb7 Page 1 of 1");
    });

    it("once the e-invoice details are typed in, the IRN is printed with its barcode and the signed QR as a picture; the e-way bill shows only when the setting says so", async () => {
      const o = await confirmedOrder();
      const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, d.id, rita.id);
      await saveEinvoiceDetails(db, d.id, { ...einv, ewayNo: "123456789012", ewayAt: "2026-12-21T09:00", transportMode: "Road" }, fiona.id);
      let m = (await getInvoicePdfModel(d.id))!;
      expect(m.einvoice).toMatchObject({ state: "ENTERED", irn: IRN, ackNo: "112010000123456", ackAt: "20-12-2026 14:05", barcodeText: IRN });
      expect((m.einvoice as { qr: string | null }).qr).toMatch(/^data:image\/png;base64,/);
      expect(m).toMatchObject({ ewayNo: null, ewayDate: null });
      expect(m.transportMode).toBeNull();
      await saveInvoiceSettings(db, { ...BASE_SETTINGS, showEway: true, showTransport: true, showPlaceOfSupply: false } as never);
      m = (await getInvoicePdfModel(d.id))!;
      expect(m).toMatchObject({ ewayNo: "123456789012", ewayDate: "21-12-2026 09:00" });
      expect(m.transportMode).toBe("Road");
      expect(m.placeOfSupply).toBeNull();
      expect(await pages(createElement(InvoicePdf, { model: m }))).toBeGreaterThanOrEqual(3);
      await saveInvoiceSettings(db, BASE_SETTINGS as never);
    });

    it("a draft is stamped DRAFT with one sheet, a proforma has no copies and no tax summary, a cancelled invoice is stamped CANCELLED", async () => {
      const o = await confirmedOrder();
      const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      const draft = (await getInvoicePdfModel(d.id))!;
      expect(draft).toMatchObject({ mark: "DRAFT", copies: [""], number: "", einvoice: { state: "NOT_ENTERED" } });
      expect(await pages(createElement(InvoicePdf, { model: draft }))).toBe(1);
      const pf = await startInvoiceDraft(db, o.id, "PROFORMA", rita.id);
      await raiseInvoiceDoc(db, pf.id, rita.id);
      const pm = (await getInvoicePdfModel(pf.id))!;
      expect(pm).toMatchObject({ title: "Proforma Invoice", mark: null, copies: [""], einvoice: { state: "NOT_APPLICABLE" } });
      await cancelProforma(db, pf.id, rita.id, "Raised by mistake");
      expect((await getInvoicePdfModel(pf.id))!.mark).toBe("CANCELLED");
    });

    it("an unregistered buyer is printed as such, with no IRN block", async () => {
      const unreg = await createCompany(db, { name: "Demo Walk-in Buyer", addressLine1: "Shop 9", city: "Pune", stateCode: "27", gstRegistered: false });
      const o = await confirmedOrder(unreg);
      const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, d.id, rita.id);
      expect((await getInvoicePdfModel(d.id))!.einvoice).toEqual({ state: "UNREGISTERED", text: "Unregistered buyer" });
    });

    it("an empty list of copies prints one plain sheet; the sales order PDF shows the PO and the line due dates", async () => {
      // Settings > Invoicing refuses an empty list, but the PDF still copes with one (an old row, or the list emptied by hand).
      await db.update(s.invoiceSettings).set({ copies: [] }).where(eq(s.invoiceSettings.id, 1));
      const o = await confirmedOrder(company, { number: "PO/DEMO/1", date: today, amount: "20000.00" });
      const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
      await raiseInvoiceDoc(db, d.id, rita.id);
      expect((await getInvoicePdfModel(d.id))!.copies).toEqual([""]);
      await saveInvoiceSettings(db, BASE_SETTINGS as never);
      const m = (await getSalesOrderPdfModel(o.id))!;
      expect(m).toMatchObject({ number: o.number, mark: null, poNumber: "PO/DEMO/1", poAmountPaise: 2000000, quotationNo: expect.stringMatching(/^DEMO\/QT\//), taxMode: "CGST_SGST" });
      expect(m.lines.map((l) => l.dueOn)).toEqual([today, today]);
      expect(await pages(createElement(SalesOrderPdf, { model: m }))).toBeGreaterThanOrEqual(1);
    });

    it("a document that does not exist has no PDF", async () => {
      expect(await getInvoicePdfModel("00000000-0000-4000-8000-000000000000")).toBeNull();
      expect(await getSalesOrderPdfModel("00000000-0000-4000-8000-000000000000")).toBeNull();
    });
  });

  it("the settings the documents are priced with are the ones in Settings > Invoicing", async () => {
    expect((await getInvoiceSettings(db)).rounding).toBe("NONE");
  });
});
