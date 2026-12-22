/**
 * Made-up fixtures shared by the Invoicing database tests: people on the right levels, a company, an ACCEPTED quotation, a confirmed
 * sales order and a raised tax invoice. Nothing here is real: every name is "Demo ..." and the GST number is a valid shape only.
 */
import { eq } from "drizzle-orm";
import { createCompany } from "@/db/crm-company-writer";
import { raiseInvoiceDoc, saveInvoiceDraft, startInvoiceDraft } from "@/db/invoicing-doc-writer";
import { saveInvoiceSettings, saveNumberRule } from "@/db/invoicing-settings-writer";
import { confirmSalesOrder, startSalesOrder } from "@/db/invoicing-so-writer";
import { ensureFoundation, saveDeptPeople, saveLeaders } from "@/db/org-writer";
import { ensureCustomerForCompany } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { setActorResolver } from "@/lib/auth/actor";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import type { testDb } from "./helpers";

type Db = ReturnType<typeof testDb>["db"];

export const today = todayInIndia();
export const BUYER_GSTIN = "27AAAAA0000A1Z5";

export const BASE_SETTINGS = {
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

export type Person = { id: string; teamMemberId: string; name: string };

export async function makeKit(db: Db) {
  const person = async (name: string): Promise<Person> => {
    const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true }).returning({ id: s.appUsers.id });
    return { id: u.id, teamMemberId: m.id, name };
  };
  const giveLevel = async (userId: string, level: number) => {
    const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, level));
    await db.insert(s.userRoles).values({ userId, roleId: r.id });
  };

  await db.transaction(async (tx) => {
    await wipe(tx);
    await loadDemoData(tx, { quiet: true, crm: true });
  });
  await ensureDefaultRoles(db);
  await ensureFoundation(db);
  const rita = await person("Rita Raiser"); // Level 3
  const fiona = await person("Fiona Finance"); // Level 11
  const finn = await person("Finn Finance"); // another Level 11
  const agm = await person("Anil AGM-Test");
  const md = await person("Mohan MD-Test");
  const hod = await person("Hema HOD-Test");
  await giveLevel(rita.id, 3);
  await giveLevel(fiona.id, 11);
  await giveLevel(finn.id, 11);
  await giveLevel(hod.id, 4);
  await saveDeptPeople(db, "ENV", { head: hod.id, assistants: [] });
  await saveLeaders(db, { AGM: [agm.id], MD: [md.id] });
  setActorResolver(async () => ({ userId: rita.id, name: rita.name, teamMemberId: rita.teamMemberId }));
  const company = await createCompany(db, { name: "Demo Invoicing Works Pvt Ltd", addressLine1: "Plot 1, Demo Estate", city: "Pune", stateCode: "27", pincode: "411019", gstRegistered: true, gstin: BUYER_GSTIN });
  await saveInvoiceSettings(db, BASE_SETTINGS as never);
  await saveNumberRule(db, "SALES_ORDER", { prefix: "", pattern: "SOD{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 });
  await saveNumberRule(db, "TAX_INVOICE", { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 });
  await saveNumberRule(db, "PROFORMA", { prefix: "", pattern: "PF{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 });
  await saveNumberRule(db, "CREDIT_NOTE", { prefix: "", pattern: "CN{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 });
  await saveNumberRule(db, "DEBIT_NOTE", { prefix: "", pattern: "DN{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 });

  let seq = 0;
  /** An ACCEPTED quotation on ACDRI's sheet: 2 lines (10 h at 1000.00 and 4 h at 1500.50), 5% + 5% discount, 18% tax added on top: 16,994.12 in all. */
  async function acceptedQuotation(c: { id: string; name: string } = company) {
    seq++;
    const customerId = await db.transaction((tx) => ensureCustomerForCompany(tx, c.id));
    const [q] = await db
      .insert(s.quotations)
      .values({
        quoteNo: `DEMO/QT/M${String(seq).padStart(4, "0")}`,
        fy: `2026-27-m${seq}`,
        seq,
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
      })
      .returning();
    await db.insert(s.quotationItems).values([
      { quotationId: q.id, sortOrder: 0, description: "Salt spray test, 96 hours", unitLabel: "per hour", hours: "10", billableQty: "10", listRate: "1000.00", finalRate: "1000.00", amount: "10000.00", facility: "Salt spray chamber" },
      { quotationId: q.id, sortOrder: 1, description: "Tensile test of 5 coupons", unitLabel: "per hour", hours: "4", billableQty: "4", listRate: "1500.50", finalRate: "1500.50", amount: "6002.00", facility: "UTM 100 kN" },
    ]);
    return q;
  }

  async function confirmedOrder(c: { id: string; name: string } = company) {
    const q = await acceptedQuotation(c);
    const { id } = await startSalesOrder(db, q.id, rita.id);
    const { number } = await confirmSalesOrder(db, id, rita.id);
    return { id, number, quotationId: q.id };
  }

  /** A raised tax invoice for the whole order (16,994.12), dated `daysAgo` days back with `creditDays` credit days. */
  async function raisedInvoice(opts: { company?: { id: string; name: string }; daysAgo?: number; creditDays?: number } = {}) {
    const o = await confirmedOrder(opts.company);
    const d = await startInvoiceDraft(db, o.id, "TAX", rita.id);
    if (opts.daysAgo != null || opts.creditDays != null) {
      const [doc] = await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, d.id));
      const lines = await db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, d.id)).orderBy(s.invoiceDocLines.lineNo);
      await saveInvoiceDraft(
        db,
        d.id,
        {
          docDate: addDays(today, -(opts.daysAgo ?? 0)),
          billTo: doc.billTo,
          shipTo: doc.shipTo,
          placeOfSupplyCode: doc.placeOfSupplyCode,
          texts: { kindAttention: doc.kindAttention, paymentTerms: doc.paymentTerms, deliveryTerms: doc.deliveryTerms, notes: doc.notes, buyerRef: doc.buyerRef, internalRef: doc.internalRef },
          buyerRefDate: doc.buyerRefDate,
          internalRefDate: doc.internalRefDate,
          creditDays: opts.creditDays ?? doc.creditDays,
          lines: lines.map((l) => ({ salesOrderLineId: l.salesOrderLineId, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
        },
        rita.id,
      );
    }
    const r = await raiseInvoiceDoc(db, d.id, rita.id);
    return { id: d.id, number: r.number, invoiceId: r.invoiceId!, orderId: o.id };
  }

  return { person, giveLevel, rita, fiona, finn, agm, md, hod, company, acceptedQuotation, confirmedOrder, raisedInvoice };
}
