/**
 * Demo data for Invoicing (Module 7): two made-up customers (one in the institute's state, one in another, so both CGST + SGST and IGST show),
 * seven accepted quotations and what Invoicing makes of them: confirmed and draft sales orders, a proforma invoice, raised and draft tax
 * invoices of different ages (not yet due, overdue, long overdue, paid in full), one with e-invoice details, a part payment with TDS, a
 * credit note, a debit note draft and an email waiting in the outbox. Every company, number and person is made up ("Demo ...", the GST
 * number is a valid shape only, the IRN is a plain test pattern, emails end in .example). Run from loadModuleDemos (scripts/demo-modules.ts),
 * after the demo users exist.
 *
 * Safe to run again (see scripts/demo-kit.ts): each piece is found by the quotation number DEMO/INV/Q000n, never by a running number, and
 * added only when missing. The institute's PAN, bank details and the number patterns are filled only while empty, as a DEMO choice so the
 * demo documents can be numbered; a real database leaves them empty until Accounts decides (Settings > Invoicing). A dry run only looks.
 * Nothing here ever deletes or updates a row it did not make.
 */
import { and, eq, ne } from "drizzle-orm";
import { createCompany } from "../db/crm-company-writer";
import type { DB } from "../db/client";
import { saveEinvoiceDetails, raiseInvoiceDoc, saveInvoiceDraft, startInvoiceDraft } from "../db/invoicing-doc-writer";
import { ensureInvoicingDefaults } from "../db/invoicing-common";
import { startNoteDraft, saveNoteDraft, raiseNote } from "../db/invoicing-note-writer";
import { queueInvoiceEmail } from "../db/invoicing-outbox-writer";
import { figuresOf, recordReceipt } from "../db/invoicing-pay-writer";
import { saveInvoiceSettings, saveNumberRule } from "../db/invoicing-settings-writer";
import { confirmSalesOrder, startSalesOrder } from "../db/invoicing-so-writer";
import { ensureCustomerForCompany } from "../db/quote-acdri-writer";
import * as s from "../db/schema";
import { defaultMail } from "../lib/invoicing/outbox";
import { formatDate } from "../lib/format";
import { formatINR } from "../lib/pricing";
import { addDays, todayInIndia } from "../lib/tickets";
import { ensureDemoRateType, hasDemoRateType } from "./demo-customer-types";
import { DemoRun, runFor } from "./demo-kit";

const userId = async (db: DB, name: string) => (await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name)))[0]?.id ?? null;

const NAME_A = "Demo Invoicing Works Pvt Ltd";
const NAME_B = "Demo Gujarat Fabricators Pvt Ltd";
/** Made-up GST numbers: the right shape only. */
const COMPANIES = {
  A: { name: NAME_A, addressLine1: "Plot 1, Demo Estate", city: "Pune", stateCode: "27", pincode: "411019", gstin: "27AAAAA0000A1Z5", rateType: "OEM" },
  B: { name: NAME_B, addressLine1: "Plot 7, Demo GIDC", city: "Vadodara", stateCode: "24", pincode: "390010", gstin: "24AAAAA0000A1Z5", rateType: "MSME" },
} as const;

/** The demo number patterns (a DEMO choice, filled only while a kind has no pattern). */
const DEMO_RULES = {
  SALES_ORDER: { prefix: "", pattern: "SOD{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 },
  TAX_INVOICE: { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 },
  PROFORMA: { prefix: "", pattern: "PF{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 },
  CREDIT_NOTE: { prefix: "", pattern: "CN{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 },
  DEBIT_NOTE: { prefix: "", pattern: "DN{fy4}{seq5}", scope: "INSTITUTE", reset: "YEAR", startNo: 1 },
} as const;

type Extra = "einvoice" | "part-payment" | "credit-note" | "debit-draft" | "email" | "paid";

interface Plan {
  n: number;
  company: "A" | "B";
  order: "DRAFT" | "CONFIRMED";
  doc: null | { kind: "TAX" | "PROFORMA"; state: "DRAFT" | "RAISED"; daysAgo: number; creditDays: number };
  extras: Extra[];
  what: string;
}

const PLANS: Plan[] = [
  { n: 1, company: "A", order: "CONFIRMED", doc: { kind: "TAX", state: "RAISED", daysAgo: 45, creditDays: 30 }, extras: ["einvoice", "part-payment", "credit-note", "email"], what: "overdue by 15 days, e-invoice entered, part payment with TDS, a credit note, an email waiting" },
  { n: 2, company: "A", order: "CONFIRMED", doc: { kind: "TAX", state: "RAISED", daysAgo: 5, creditDays: 30 }, extras: ["einvoice"], what: "not yet due, e-invoice entered" },
  { n: 3, company: "B", order: "CONFIRMED", doc: { kind: "TAX", state: "RAISED", daysAgo: 100, creditDays: 30 }, extras: ["debit-draft"], what: "overdue by 70 days (IGST), a debit note draft" },
  { n: 4, company: "B", order: "CONFIRMED", doc: { kind: "TAX", state: "RAISED", daysAgo: 60, creditDays: 30 }, extras: ["paid"], what: "paid in full in two payments (IGST)" },
  { n: 5, company: "A", order: "CONFIRMED", doc: { kind: "PROFORMA", state: "RAISED", daysAgo: 2, creditDays: 0 }, extras: [], what: "a raised proforma invoice, no tax invoice yet" },
  { n: 6, company: "B", order: "DRAFT", doc: null, extras: [], what: "a draft sales order only" },
  { n: 7, company: "A", order: "CONFIRMED", doc: { kind: "TAX", state: "DRAFT", daysAgo: 0, creditDays: 30 }, extras: [], what: "a confirmed order with a draft tax invoice" },
];

const quoteNo = (n: number) => `DEMO/INV/Q${String(n).padStart(4, "0")}`;
const piece = (n: number, what: string) => `invoicing:${n}:${what}`;

export async function loadInvoicingDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const neha = await userId(db, "Neha Kulkarni"); // Level 3: makes sales orders and raises invoices
  const vikram = await userId(db, "Vikram Shah"); // Level 11: Finance
  if (!neha || !vikram) return void kit.skip("invoicing:all", "Invoicing demo", "the demo users are missing");
  const [org] = await db.select().from(s.settings).where(eq(s.settings.id, 1));
  if (!org || !org.orgName.trim() || !org.orgAddress.trim() || !org.orgGstin.trim() || !org.homeStateCode.trim()) return void kit.skip("invoicing:all", "Invoicing demo", "the institute's name, address, GSTIN and state are not set in Settings");
  const [dept] = await db.select({ code: s.departments.code }).from(s.departments).where(eq(s.departments.code, "ENV"));
  if (!dept) return void kit.skip("invoicing:all", "Invoicing demo", "the demo departments are missing");
  const today = todayInIndia();

  // ---- The institute's details and the number patterns: a DEMO choice, only while still empty -------------------------------------------
  const [cur] = await db.select().from(s.invoiceSettings).where(eq(s.invoiceSettings.id, 1));
  const chosen = !!cur && !!(cur.pan.trim() || cur.bankAccountNo.trim());
  await kit.piece("invoicing:settings", `PAN and bank details for the invoices (${chosen ? "already filled, left as they are" : "empty, a demo choice is filled"})`, async () => chosen, async () => {
    await ensureInvoicingDefaults(db);
    const row = (await db.select().from(s.invoiceSettings).where(eq(s.invoiceSettings.id, 1)))[0];
    const { id, updatedAt, ...rest } = row;
    void id; // the row number and the time stamp are not settings
    void updatedAt;
    await saveInvoiceSettings(db, { ...rest, pan: "ABCDE1234F", bankAccountName: "Demo Institute Account", bankName: "Demo Bank", bankBranch: "Demo Branch", bankAccountNo: "000011112222", bankIfsc: "ABCD0123456" });
  });
  const rules = await db.select().from(s.invoiceNumberRules);
  for (const [kind, rule] of Object.entries(DEMO_RULES)) {
    const have = !!rules.find((r) => r.kind === kind)?.pattern.trim();
    await kit.piece(`invoicing:rule:${kind}`, `number pattern of ${kind.toLowerCase().replace("_", " ")}s (${have ? "already chosen, left as it is" : "none chosen yet"})`, async () => have, async () => {
      await saveNumberRule(db, kind, rule);
    });
  }

  // ---- Two customers --------------------------------------------------------------------------------------------------------------------
  for (const key of ["A", "B"] as const) {
    const c = COMPANIES[key];
    await kit.piece(`invoicing:company:${key}`, `company ${c.name}`, async () => !!(await db.select({ id: s.crmCompanies.id }).from(s.crmCompanies).where(eq(s.crmCompanies.name, c.name)))[0], async () => {
      await createCompany(db, { name: c.name, addressLine1: c.addressLine1, city: c.city, stateCode: c.stateCode, pincode: c.pincode, gstRegistered: true, gstin: c.gstin });
    });
    // The customer's one price type (Issue #113), also for a company made by an earlier run of this demo.
    const made = async () => (await db.select({ id: s.crmCompanies.id }).from(s.crmCompanies).where(eq(s.crmCompanies.name, c.name)))[0];
    await kit.piece(`invoicing:company:${key}:price-type`, `${c.rateType} price type of ${c.name}`, async () => {
      const co = await made();
      return !co || (await hasDemoRateType(db, co.id, c.rateType));
    }, async () => {
      await ensureDemoRateType(db, (await made())!.id, c.rateType);
    }, [`invoicing:company:${key}`]);
  }
  const companyOf = async (key: "A" | "B") => (await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, COMPANIES[key].name)))[0];
  const quoteOf = async (n: number) => (await db.select().from(s.quotations).where(eq(s.quotations.quoteNo, quoteNo(n))))[0];
  const orderOf = async (n: number) => {
    const q = await quoteOf(n);
    return q ? (await db.select().from(s.salesOrders).where(and(eq(s.salesOrders.quotationId, q.id), ne(s.salesOrders.status, "CANCELLED"))))[0] : undefined;
  };
  const docOf = async (n: number, kind: string) => {
    const o = await orderOf(n);
    return o ? (await db.select().from(s.invoiceDocs).where(and(eq(s.invoiceDocs.salesOrderId, o.id), eq(s.invoiceDocs.kind, kind), ne(s.invoiceDocs.status, "CANCELLED"))))[0] : undefined;
  };

  /** The draft of a document typed back into the form, with the date, the credit days and (for a note) the lines and the reason put on it. */
  const formOf = async (docId: string, over: { docDate?: string; creditDays?: number; reason?: string; keepLines?: number; firstQty?: string } = {}) => {
    const d = (await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, docId)))[0];
    const lines = await db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, docId)).orderBy(s.invoiceDocLines.lineNo);
    return {
      docDate: over.docDate ?? d.docDate,
      billTo: d.billTo,
      shipTo: d.shipTo,
      placeOfSupplyCode: d.placeOfSupplyCode,
      texts: { kindAttention: d.kindAttention, paymentTerms: d.paymentTerms, deliveryTerms: d.deliveryTerms, notes: over.reason ?? d.notes, buyerRef: d.buyerRef, internalRef: d.internalRef },
      buyerRefDate: d.buyerRefDate,
      internalRefDate: d.internalRefDate,
      creditDays: over.creditDays ?? d.creditDays,
      lines: lines.slice(0, over.keepLines ?? lines.length).map((l, i) => ({ salesOrderLineId: l.salesOrderLineId, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: i === 0 && over.firstQty ? over.firstQty : l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
    };
  };

  for (const p of PLANS) {
    const key = (what: string) => piece(p.n, what);
    const companyKey = `invoicing:company:${p.company}`;

    await kit.piece(key("quotation"), `accepted quotation ${quoteNo(p.n)}`, async () => !!(await quoteOf(p.n)), async () => {
      const c = await companyOf(p.company);
      const customerId = await db.transaction((tx) => ensureCustomerForCompany(tx, c.id));
      const [q] = await db
        .insert(s.quotations)
        .values({
          quoteNo: quoteNo(p.n),
          fy: "demo-inv",
          seq: p.n,
          customerId,
          customerSnapshot: { id: customerId, companyName: c.name, category: "TIER2", addressLine1: "", addressLine2: null, city: "", state: "", stateCode: "", pincode: "", gstRegistered: false, gstin: null, pan: "", pocName: "", pocDesignation: null, pocPhone: "", pocEmail: "", isMcciaMember: false, mcciaMembershipId: null } as never,
          priceType: "ACDRI",
          subject: "Salt spray and tensile tests (demo)",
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
        { quotationId: q.id, sortOrder: 0, description: "Salt spray test, 96 hours", unitLabel: "per hour", hours: "10", billableQty: "10", listRate: "1000.00", finalRate: "1000.00", amount: "10000.00", facility: "Salt spray chamber", hsnSac: "998346" },
        { quotationId: q.id, sortOrder: 1, description: "Tensile test of 5 coupons", unitLabel: "per hour", hours: "4", billableQty: "4", listRate: "1500.50", finalRate: "1500.50", amount: "6002.00", facility: "UTM 100 kN", hsnSac: "998346" },
      ]);
    }, [companyKey, "invoicing:settings"]);

    await kit.piece(key("order"), `sales order of ${quoteNo(p.n)} (${p.order === "DRAFT" ? "draft" : "confirmed"})`, async () => !!(await orderOf(p.n)), async () => {
      const q = await quoteOf(p.n);
      const { id } = await startSalesOrder(db, q.id, neha);
      if (p.order === "CONFIRMED") await confirmSalesOrder(db, id, neha);
    }, [key("quotation"), "invoicing:rule:SALES_ORDER"]);

    if (!p.doc) continue;
    const d = p.doc;
    const ruleKey = `invoicing:rule:${d.kind === "TAX" ? "TAX_INVOICE" : "PROFORMA"}`;
    await kit.piece(key("doc"), `${d.kind === "TAX" ? "tax" : "proforma"} invoice of ${quoteNo(p.n)} (${d.state === "RAISED" ? "raised" : "draft"}${d.daysAgo ? `, dated ${d.daysAgo} days ago` : ""})`, async () => !!(await docOf(p.n, d.kind)), async () => {
      const o = await orderOf(p.n);
      const made = await startInvoiceDraft(db, o!.id, d.kind, neha);
      if (d.daysAgo > 0 || d.kind === "TAX") await saveInvoiceDraft(db, made.id, await formOf(made.id, { docDate: addDays(today, -d.daysAgo), creditDays: d.creditDays }), neha);
      if (d.state === "RAISED") await raiseInvoiceDoc(db, made.id, neha);
    }, [key("order"), ruleKey]);

    for (const x of p.extras) {
      const need = [key("doc")];
      if (x === "einvoice") {
        await kit.piece(key(x), `e-invoice details on ${quoteNo(p.n)}'s invoice (a made-up IRN)`, async () => !!(await docOf(p.n, "TAX"))?.irn, async () => {
          const doc = await docOf(p.n, "TAX");
          const day = doc!.docDate;
          await saveEinvoiceDetails(db, doc!.id, { irn: "0123456789ABCDEF".repeat(4), ackNo: `1122334455${String(p.n).padStart(2, "0")}`, ackAt: `${day}T10:30`, signedQr: `DEMO-SIGNED-QR-TEXT-NOT-A-REAL-CODE-${p.n}`, ewayNo: "", ewayAt: "", transportMode: "Road" }, vikram);
        }, need);
      } else if (x === "part-payment") {
        await kit.piece(key(x), `part payment with TDS on ${quoteNo(p.n)}'s invoice`, async () => {
          const doc = await docOf(p.n, "TAX");
          return !!doc?.invoiceId && !!(await db.select({ id: s.payments.id }).from(s.payments).where(eq(s.payments.invoiceId, doc.invoiceId)))[0];
        }, async () => {
          const doc = await docOf(p.n, "TAX");
          await recordReceipt(db, doc!.id, { amount: "10000", tds: "500", tdsSection: "194J", paidOn: addDays(today, -3), mode: "BANK", reference: "DEMO-UTR-0001", notes: "Part payment (demo)" }, vikram);
        }, need);
      } else if (x === "paid") {
        await kit.piece(key(x), `two payments settling ${quoteNo(p.n)}'s invoice in full`, async () => {
          const doc = await docOf(p.n, "TAX");
          return !!doc?.invoiceId && !!(await db.select({ id: s.payments.id }).from(s.payments).where(eq(s.payments.invoiceId, doc.invoiceId)))[0];
        }, async () => {
          const doc = await docOf(p.n, "TAX");
          const left = (await figuresOf(db, doc!)).balancePaise;
          const first = Math.round(left * 0.6);
          const text = (paise: number) => (paise / 100).toFixed(2);
          await recordReceipt(db, doc!.id, { amount: text(first), tds: "", paidOn: addDays(today, -30), mode: "BANK", reference: "DEMO-UTR-0002", notes: "" }, vikram);
          await recordReceipt(db, doc!.id, { amount: text(left - first), tds: "", paidOn: addDays(today, -12), mode: "UPI", reference: "DEMO-UPI-0003", notes: "" }, vikram);
        }, need);
      } else if (x === "credit-note") {
        await kit.piece(key(x), `a credit note on ${quoteNo(p.n)}'s invoice (two hours of the test not done)`, async () => {
          const doc = await docOf(p.n, "TAX");
          return !!doc && !!(await db.select({ id: s.invoiceDocs.id }).from(s.invoiceDocs).where(and(eq(s.invoiceDocs.refDocId, doc.id), eq(s.invoiceDocs.kind, "CREDIT"))))[0];
        }, async () => {
          const doc = await docOf(p.n, "TAX");
          const note = await startNoteDraft(db, doc!.id, "CREDIT", vikram);
          await saveNoteDraft(db, note.id, await formOf(note.id, { reason: "Two hours of the salt spray test were not done (demo).", keepLines: 1, firstQty: "2" }), vikram);
          await raiseNote(db, note.id, vikram);
        }, need);
      } else if (x === "debit-draft") {
        await kit.piece(key(x), `a debit note draft on ${quoteNo(p.n)}'s invoice`, async () => {
          const doc = await docOf(p.n, "TAX");
          return !!doc && !!(await db.select({ id: s.invoiceDocs.id }).from(s.invoiceDocs).where(and(eq(s.invoiceDocs.refDocId, doc.id), eq(s.invoiceDocs.kind, "DEBIT"))))[0];
        }, async () => {
          const doc = await docOf(p.n, "TAX");
          await startNoteDraft(db, doc!.id, "DEBIT", vikram);
        }, need);
      } else if (x === "email") {
        await kit.piece(key(x), `an email waiting in the outbox for ${quoteNo(p.n)}'s invoice`, async () => {
          const doc = await docOf(p.n, "TAX");
          return !!doc && !!(await db.select({ id: s.invoiceOutbox.id }).from(s.invoiceOutbox).where(eq(s.invoiceOutbox.docId, doc.id)))[0];
        }, async () => {
          const doc = await docOf(p.n, "TAX");
          const mail = defaultMail({ kind: "TAX", number: doc!.number ?? "", date: formatDate(doc!.docDate), amount: formatINR(Math.round(Number(doc!.grandTotal) * 100)), dueDate: doc!.dueDate ? formatDate(doc!.dueDate) : null, attention: doc!.kindAttention, org: org.orgName, reports: [] });
          await queueInvoiceEmail(db, doc!.id, vikram, { toEmail: "accounts@demo-invoicing.example", subject: mail.subject, body: mail.body }, []);
        }, need);
      }
    }
  }
  log(kit.summary("Invoicing demo", from));
  return kit;
}
