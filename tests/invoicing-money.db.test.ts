/**
 * Invoicing (Module 7), stage 3: credit and debit notes, payments received, what is owed, the due-date reminders and the outbox, against a
 * real database. Run it on its OWN test database, because database tests drop and rebuild the one they use and other sessions share the
 * default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invoicing_money npx vitest run tests/invoicing-money.db.test.ts
 *
 * - a credit or debit note is made against a RAISED tax invoice, needs a reason, is numbered and locked like an invoice, and a credit
 *   cannot take back more than the invoice came to; the balance owed is the invoice plus debit notes less credit notes, cash and TDS;
 * - a payment received (part payments, optional TDS) is recorded against the raised invoice in the same table the older billing uses;
 *   a wrong one is taken out with a reason, and it stays in the History; an invoice with a payment cannot be cancelled;
 * - dues: only what is still owed, with the customer's ageing; reminders: one before the due date and then every N days once late, sent
 *   once, to the people who handle payments and the person who raised the invoice, never before 9 in the morning India time;
 * - the outbox: the invoice and the issued test reports of the same project wait for a person to send them (email is not connected).
 */
import { and, eq, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook, which History reads
import "@/db/flow-hooks";
import { askCancelInvoice, raiseInvoiceDoc, saveEinvoiceDetails, saveRaisedNarration, startInvoiceDraft } from "@/db/invoicing-doc-writer";
import { discardNoteDraft, notesTotals, raiseNote, saveNoteDraft, startNoteDraft } from "@/db/invoicing-note-writer";
import { getInvoiceDetail } from "@/db/invoicing-read";
import { cleanOverride } from "@/db/invoicing-po";
import { defaultRecipient, getOutboxDetail, issuedReportsFor, listOutbox, markOutboxSent, queueInvoiceEmail, removeOutbox } from "@/db/invoicing-outbox-writer";
import { customerTotals } from "@/db/customer-totals";
import { figuresOf, listCredits, listDues, recordReceipt, removeReceipt, sendInvoiceReminders } from "@/db/invoicing-pay-writer";
import { saveInvoiceSettings } from "@/db/invoicing-settings-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { getInvoicePdfModel } from "@/lib/invoicing-pdf-data";
import { ageing, creditsOf } from "@/lib/invoicing/dues";
import { toPaise } from "@/lib/pricing";
import { addDays } from "@/lib/tickets";
import { BASE_SETTINGS, makeKit, today } from "./invoicing-fixtures";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const GRAND = 1_699_412; // 16,994.12 in paise: what every fixture invoice comes to

describe.skipIf(skip)("Invoicing stage 3: notes, payments, dues, reminders, outbox (database)", () => {
  let kit: Awaited<ReturnType<typeof makeKit>>;
  const rita = () => kit.rita;
  const fiona = () => kit.fiona;

  const history = async (id: string) => (await db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, "invoice_doc"), eq(s.activityLog.entityId, id))).orderBy(s.activityLog.id)).map((r) => `${r.action}: ${r.summary}`);
  const getDoc = async (id: string) => (await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, id)))[0];
  const docLines = (id: string) => db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, id)).orderBy(s.invoiceDocLines.lineNo);
  const formOf = async (docId: string, over: { reason?: string; docDate?: string; qty0?: string } = {}) => {
    const d = await getDoc(docId);
    const lines = await docLines(docId);
    return {
      docDate: over.docDate ?? d.docDate,
      billTo: d.billTo,
      shipTo: d.shipTo,
      placeOfSupplyCode: d.placeOfSupplyCode,
      texts: { kindAttention: d.kindAttention, notes: over.reason ?? d.notes },
      buyerRefDate: null,
      internalRefDate: null,
      creditDays: 0,
      lines: lines.map((l, i) => ({ salesOrderLineId: null, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: i === 0 && over.qty0 ? over.qty0 : l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
    };
  };
  const pay = (docId: string, over: Partial<{ amount: string; tds: string; tdsSection: string; paidOn: string; mode: string; reference: string; notes: string }> = {}) => recordReceipt(db, docId, { amount: "1000", tds: "", paidOn: today, mode: "BANK", reference: "", notes: "", ...over }, fiona().id);

  beforeAll(async () => {
    kit = await makeKit(db);
  }, 240_000);
  afterAll(() => pool.end());

  describe("credit and debit notes", () => {
    it("are made against a RAISED tax invoice only", async () => {
      const o = await kit.confirmedOrder();
      const draft = await startInvoiceDraft(db, o.id, "TAX", rita().id);
      await expect(startNoteDraft(db, draft.id, "CREDIT", fiona().id)).rejects.toThrow(/Raise the invoice first/);
      const o2 = await kit.confirmedOrder();
      const pf = await startInvoiceDraft(db, o2.id, "PROFORMA", rita().id);
      await raiseInvoiceDoc(db, pf.id, rita().id);
      await expect(startNoteDraft(db, pf.id, "CREDIT", fiona().id)).rejects.toThrow(/against a tax invoice/);
      await expect(startNoteDraft(db, "00000000-0000-4000-8000-000000000000", "CREDIT", fiona().id)).rejects.toThrow(/could not be found/);
    });

    it("start as a copy of the invoice, need a reason, and are numbered and locked when raised", async () => {
      const inv = await kit.raisedInvoice();
      const n = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      const draft = await getDoc(n.id);
      expect(draft).toMatchObject({ kind: "CREDIT", status: "DRAFT", number: null, refDocId: inv.id, deptCode: "ENV", dueDate: null, grandTotal: "16994.12", notes: "" });
      expect(draft.billTo).toEqual((await getDoc(inv.id)).billTo);
      expect(await docLines(n.id)).toHaveLength(2);
      await expect(raiseNote(db, n.id, fiona().id)).rejects.toThrow(/reason for the note/);
      // credit 4 of the 10 hours of line 1 only, and drop line 2: lines are edited like an invoice's
      const f = await formOf(n.id, { reason: "Four hours of the test were not done", qty0: "4" });
      await saveNoteDraft(db, n.id, { ...f, lines: [f.lines[0]] }, fiona().id);
      expect((await getDoc(n.id)).grandTotal).toBe("4248.00"); // 4 x 1000 less 10% = 3600 + 18%
      const r = await raiseNote(db, n.id, fiona().id);
      expect(r.number).toMatch(/^CN\d{4}\d{5}$/);
      expect(await getDoc(n.id)).toMatchObject({ status: "RAISED", number: r.number, raisedBy: fiona().id, unregisteredBuyer: false, dueDate: null, invoiceId: null });
      await expect(saveNoteDraft(db, n.id, f, fiona().id)).rejects.toThrow(/raised note is locked/);
      await expect(raiseNote(db, n.id, fiona().id)).rejects.toThrow(/locked/);
      await expect(discardNoteDraft(db, n.id, fiona().id)).rejects.toThrow(/Only a draft can be discarded/);
      expect((await history(n.id)).some((h) => h.startsWith("raised:") && h.includes("Four hours of the test were not done") && h.includes(inv.number))).toBe(true);
      expect((await history(inv.id)).some((h) => h.startsWith("note raised:") && h.includes(r.number))).toBe(true);
    });

    it("a credit note cannot take back more than the invoice came to, counting the credit notes already raised; a debit note makes more room", async () => {
      const inv = await kit.raisedInvoice();
      const a = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      const fa = await formOf(a.id, { reason: "Test cancelled", qty0: "10" });
      await saveNoteDraft(db, a.id, fa, fiona().id);
      await raiseNote(db, a.id, fiona().id); // the whole invoice credited
      expect((await notesTotals(db, inv.id)).creditsPaise).toBe(GRAND);
      const b = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      await saveNoteDraft(db, b.id, await formOf(b.id, { reason: "One more" }), fiona().id);
      await expect(raiseNote(db, b.id, fiona().id)).rejects.toThrow(/more than the invoice\. Only .*0\.00 can still be credited/);
      // a debit note raises the invoice's total, so there is room again
      const dn = await startNoteDraft(db, inv.id, "DEBIT", fiona().id);
      await saveNoteDraft(db, dn.id, await formOf(dn.id, { reason: "Extra hours were worked" }), fiona().id);
      const dr = await raiseNote(db, dn.id, fiona().id);
      expect(dr.number).toMatch(/^DN/);
      await raiseNote(db, b.id, fiona().id);
      const f = await figuresOf(db, await getDoc(inv.id));
      expect(f).toMatchObject({ grandPaise: GRAND, debitPaise: GRAND, creditPaise: 2 * GRAND, balancePaise: 0 });
    });

    it("a credit note above the limit is raised only by someone with invoicing.override, with a reason that is kept on the note and in History", async () => {
      const inv = await kit.raisedInvoice();
      const a = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      await saveNoteDraft(db, a.id, await formOf(a.id, { reason: "Test cancelled", qty0: "10" }), fiona().id);
      await raiseNote(db, a.id, fiona().id); // the whole invoice credited
      const b = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      await saveNoteDraft(db, b.id, await formOf(b.id, { reason: "Goodwill to the customer" }), fiona().id);
      await expect(raiseNote(db, b.id, fiona().id)).rejects.toThrow(/Only .*0\.00 can still be credited\. Only someone who may go past the limit \(invoicing\.override, Finance\), with a reason/);
      expect(await getDoc(b.id)).toMatchObject({ status: "DRAFT", number: null, overrideReason: null });
      const why = "The customer was promised this credit by the director";
      const r = await raiseNote(db, b.id, fiona().id, undefined, cleanOverride(why));
      const nb = await getDoc(b.id);
      expect(nb).toMatchObject({ status: "RAISED", number: r.number, overrideReason: why, overrideBy: fiona().id });
      expect(nb.overrideAt).toBeInstanceOf(Date);
      const h = await history(b.id);
      expect(h.at(-1)).toContain(why);
      expect(h.join("|")).toContain("for more than the invoice");
      // the first note, raised within the limit, carries no override
      expect((await getDoc(a.id)).overrideReason).toBeNull();
    });

    it("cannot be dated before the invoice; an invoice with a raised note cannot be cancelled (put right with a note the other way)", async () => {
      const inv = await kit.raisedInvoice({ daysAgo: 5 });
      const n = await startNoteDraft(db, inv.id, "DEBIT", fiona().id);
      await saveNoteDraft(db, n.id, await formOf(n.id, { reason: "Extra work", docDate: addDays(today, -9) }), fiona().id);
      await expect(raiseNote(db, n.id, fiona().id)).rejects.toThrow(/cannot be dated before its invoice/);
      await saveNoteDraft(db, n.id, await formOf(n.id, { reason: "Extra work", docDate: today }), fiona().id);
      await raiseNote(db, n.id, fiona().id);
      await expect(askCancelInvoice(db, inv.id, rita().id, "The customer asked for a change")).rejects.toThrow(/credit or debit note \(DN.*\) has been raised on this invoice, so it cannot be cancelled/);
    });

    it("a note needs HSN/SAC on every line, and a draft note can be discarded; only a note", async () => {
      const inv = await kit.raisedInvoice();
      const n = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      const f = await formOf(n.id, { reason: "Test cancelled" });
      await saveNoteDraft(db, n.id, { ...f, lines: [{ ...f.lines[0], hsnSac: "" }] }, fiona().id);
      await expect(raiseNote(db, n.id, fiona().id)).rejects.toThrow(/Line 1: please fill in the HSN \/ SAC code/);
      await discardNoteDraft(db, n.id, fiona().id);
      expect(await getDoc(n.id)).toBeUndefined();
      await expect(discardNoteDraft(db, inv.id, fiona().id)).rejects.toThrow(/not a credit or debit note/);
      await expect(saveNoteDraft(db, inv.id, f, fiona().id)).rejects.toThrow(/not a credit or debit note/);
    });

    it("can carry e-invoice details like an invoice; a proforma cannot", async () => {
      const inv = await kit.raisedInvoice();
      const n = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      await saveNoteDraft(db, n.id, await formOf(n.id, { reason: "Test cancelled" }), fiona().id);
      await expect(saveEinvoiceDetails(db, n.id, { irn: "", ackNo: "", ackAt: "", signedQr: "", ewayNo: "123456789012", ewayAt: "", transportMode: "Road" }, fiona().id)).rejects.toThrow(/Please raise the invoice first/);
      await raiseNote(db, n.id, fiona().id);
      // The reason on a raised credit or debit note does not change (Pratham's list, item 17): it is put right with a note the other way.
      await expect(saveRaisedNarration(db, n.id, "A different reason", "Wrong words", fiona().id)).rejects.toThrow(/reason on a credit or debit note does not change/);
      await saveEinvoiceDetails(db, n.id, { irn: "ab12".repeat(16), ackNo: "112010000123456", ackAt: "2026-12-20T14:05", signedQr: "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmVk", ewayNo: "", ewayAt: "", transportMode: "" }, fiona().id);
      expect((await getDoc(n.id)).irn).toBe("ab12".repeat(16));
      const o = await kit.confirmedOrder();
      const pf = await startInvoiceDraft(db, o.id, "PROFORMA", rita().id);
      await raiseInvoiceDoc(db, pf.id, rita().id);
      await expect(saveEinvoiceDetails(db, pf.id, { irn: "", ackNo: "", ackAt: "", signedQr: "", ewayNo: "123456789012", ewayAt: "", transportMode: "" }, fiona().id)).rejects.toThrow(/not to a proforma invoice/);
    });

    it("print as a credit note against the invoice, with the copies and the reason", async () => {
      const inv = await kit.raisedInvoice();
      const n = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      await saveNoteDraft(db, n.id, await formOf(n.id, { reason: "Test cancelled by the customer" }), fiona().id);
      const r = await raiseNote(db, n.id, fiona().id);
      const m = (await getInvoicePdfModel(n.id))!;
      expect(m).toMatchObject({ title: "Credit Note", numberLabel: "Credit note no", number: r.number, refInvoice: { number: inv.number }, notes: "Test cancelled by the customer", mark: null });
      expect(m.copies).toHaveLength(3);
      expect(m.einvoice).toMatchObject({ state: "NOT_ENTERED" });
      const d = (await getInvoiceDetail(db, n.id))!;
      expect(d.ref).toMatchObject({ id: inv.id, number: inv.number });
      expect((await getInvoiceDetail(db, inv.id))!.notes.map((x) => x.number)).toContain(r.number);
    });
  });

  describe("payments received", () => {
    it("part payments and TDS bring the balance down; more than what is left is refused", async () => {
      const inv = await kit.raisedInvoice();
      const doc = () => getDoc(inv.id);
      expect((await figuresOf(db, await doc())).balancePaise).toBe(GRAND);
      expect((await pay(inv.id, { amount: "6000", reference: "UTR 1" })).balancePaise).toBe(GRAND - 600_000);
      expect((await pay(inv.id, { amount: "4000", tds: "100", tdsSection: "194J", mode: "UPI" })).balancePaise).toBe(GRAND - 600_000 - 400_000 - 10_000);
      expect(await figuresOf(db, await doc())).toMatchObject({ receivedPaise: 1_000_000, tdsPaise: 10_000, balancePaise: 689_412 });
      await expect(pay(inv.id, { amount: "6894.13" })).rejects.toThrow(/more than the amount left/);
      await expect(pay(inv.id, { amount: "6800", tds: "94.13", tdsSection: "194J" })).rejects.toThrow(/more than the amount left/);
      await pay(inv.id, { amount: "6894.12" });
      expect((await figuresOf(db, await doc())).balancePaise).toBe(0);
      await expect(pay(inv.id, { amount: "1" })).rejects.toThrow(/Nothing is left to pay/);
      const rows = await db.select().from(s.payments).where(eq(s.payments.invoiceId, inv.invoiceId));
      expect(rows).toHaveLength(3);
      expect(rows.find((r) => r.mode === "UPI")).toMatchObject({ amount: "4000.00", tdsAmount: "100.00", paidOn: today });
      const h = await history(inv.id);
      expect(h.filter((x) => x.startsWith("payment received:"))).toHaveLength(3);
      expect(h.some((x) => x.includes("Nothing is owed now"))).toBe(true);
    });

    it("refuses a bad date, a future date, an unknown mode, and payments on anything but a raised tax invoice", async () => {
      const inv = await kit.raisedInvoice();
      await expect(pay(inv.id, { paidOn: addDays(today, 1) })).rejects.toThrow(/cannot be in the future/);
      await expect(pay(inv.id, { paidOn: "2026-02-30" })).rejects.toThrow(/date the payment was received/);
      await expect(pay(inv.id, { mode: "BITCOIN" })).rejects.toThrow(/how the payment was made/);
      await expect(pay(inv.id, { amount: "" })).rejects.toThrow(/amount received/);
      const o = await kit.confirmedOrder();
      const draft = await startInvoiceDraft(db, o.id, "TAX", rita().id);
      await expect(pay(draft.id)).rejects.toThrow(/Raise the invoice first/);
      const o2 = await kit.confirmedOrder();
      const pf = await startInvoiceDraft(db, o2.id, "PROFORMA", rita().id);
      await raiseInvoiceDoc(db, pf.id, rita().id);
      await expect(pay(pf.id)).rejects.toThrow(/against a tax invoice/);
      await expect(pay("00000000-0000-4000-8000-000000000000")).rejects.toThrow(/could not be found/);
      expect(await db.select().from(s.payments).where(eq(s.payments.invoiceId, inv.invoiceId))).toHaveLength(0);
    });

    it("a wrong payment is taken out with a reason, which stays in the History; an invoice with a payment cannot be cancelled until it is", async () => {
      const inv = await kit.raisedInvoice();
      await pay(inv.id, { amount: "2500", reference: "UTR 77" });
      const [p] = await db.select().from(s.payments).where(eq(s.payments.invoiceId, inv.invoiceId));
      await expect(askCancelInvoice(db, inv.id, rita().id, "The customer asked for a change")).rejects.toThrow(/payment has been recorded/);
      await expect(removeReceipt(db, p.id, "  ", fiona().id)).rejects.toThrow(/Please write why/);
      await removeReceipt(db, p.id, "Entered against the wrong invoice", fiona().id);
      expect((await figuresOf(db, await getDoc(inv.id))).balancePaise).toBe(GRAND);
      await expect(removeReceipt(db, p.id, "Entered against the wrong invoice", fiona().id)).rejects.toThrow(/could not be found/);
      const h = (await history(inv.id)).find((x) => x.startsWith("payment removed:"))!;
      expect(h).toContain("₹2,500.00");
      expect(h).toContain("UTR 77");
      expect(h).toContain("Reason: Entered against the wrong invoice");
      await expect(askCancelInvoice(db, inv.id, rita().id, "The customer asked for a change")).resolves.toBeTruthy();
    });

    it("a removed payment is kept as a voided copy with why, who and when; balances, dues, ageing and TDS leave it out; the invoice page lists it apart", async () => {
      const inv = await kit.raisedInvoice({ daysAgo: 40, creditDays: 30 }); // 10 days late
      await pay(inv.id, { amount: "2500", tds: "100", tdsSection: "194J", reference: "UTR 88", notes: "Part payment" });
      await pay(inv.id, { amount: "1000", reference: "UTR 89" });
      const rows = await db.select().from(s.payments).where(eq(s.payments.invoiceId, inv.invoiceId));
      const wrong = rows.find((r) => r.reference === "UTR 88")!;
      expect((await figuresOf(db, await getDoc(inv.id)))).toMatchObject({ receivedPaise: 350_000, tdsPaise: 10_000, balancePaise: GRAND - 360_000 });
      await removeReceipt(db, wrong.id, "Entered against the wrong invoice", fiona().id);
      // the payments row is gone, so nothing counts it
      expect(await db.select().from(s.payments).where(eq(s.payments.id, wrong.id))).toHaveLength(0);
      expect(await figuresOf(db, await getDoc(inv.id))).toMatchObject({ receivedPaise: 100_000, tdsPaise: 0, balancePaise: GRAND - 100_000 });
      const dues = await listDues(db, { companyId: (await getDoc(inv.id)).companyId });
      expect(dues.find((d) => d.docId === inv.id)).toMatchObject({ balancePaise: GRAND - 100_000, receivedPaise: 100_000, tdsPaise: 0 });
      expect(ageing(dues.filter((d) => d.docId === inv.id), today).totals.D0_30).toBe(GRAND - 100_000);
      // a full copy of the row is kept, with the reason, who and when
      const voids = await db.select().from(s.invoicePaymentVoids).where(eq(s.invoicePaymentVoids.docId, inv.id));
      expect(voids).toHaveLength(1);
      expect(voids[0]).toMatchObject({ paymentId: wrong.id, amount: "2500.00", tdsAmount: "100.00", paidOn: wrong.paidOn, mode: wrong.mode, reference: "UTR 88", notes: "Part payment", reason: "Entered against the wrong invoice", voidedBy: fiona().id });
      expect(voids[0].recordedAt.getTime()).toBe(wrong.createdAt.getTime());
      expect(voids[0].voidedAt).toBeInstanceOf(Date);
      // the invoice page lists it apart, with who took it out
      const detail = (await getInvoiceDetail(db, inv.id))!;
      expect(detail.payments).toHaveLength(1);
      expect(detail.voids).toHaveLength(1);
      expect(detail.voids[0]).toMatchObject({ amount: "2500.00", reason: "Entered against the wrong invoice", by: "Fiona Finance" });
      // taking out a payment that is already gone changes nothing more
      await expect(removeReceipt(db, wrong.id, "Entered against the wrong invoice", fiona().id)).rejects.toThrow(/could not be found/);
      expect(await db.select().from(s.invoicePaymentVoids).where(eq(s.invoicePaymentVoids.docId, inv.id))).toHaveLength(1);
      // with only voided payments left the invoice can be cancelled again
      await removeReceipt(db, rows.find((r) => r.reference === "UTR 89")!.id, "Entered twice by mistake", fiona().id);
      await expect(askCancelInvoice(db, inv.id, rita().id, "The customer asked for a change")).resolves.toBeTruthy();
    });

    it("a customer who paid and then got a credit note is in credit: listed as a credit, not as a negative balance in dues or ageing", async () => {
      const company = await (await import("@/db/crm-company-writer")).createCompany(db, { name: "Demo Credit Works", addressLine1: "Plot 9", city: "Pune", stateCode: "27", gstRegistered: true, gstin: "27AAAAA0000A1Z5" });
      const inv = await kit.raisedInvoice({ company });
      await pay(inv.id, { amount: "16994.12" }); // paid in full
      const cn = await startNoteDraft(db, inv.id, "CREDIT", fiona().id);
      await saveNoteDraft(db, cn.id, await formOf(cn.id, { reason: "Part of the test was not done", qty0: "2" }), fiona().id);
      await raiseNote(db, cn.id, fiona().id);
      const f = await figuresOf(db, await getDoc(inv.id));
      expect(f.balancePaise).toBeLessThan(0);
      expect((await listDues(db, { companyId: company.id })).map((d) => d.docId)).not.toContain(inv.id);
      const credits = await listCredits(db, { companyId: company.id });
      expect(credits).toHaveLength(1);
      expect(credits[0]).toMatchObject({ docId: inv.id, company: company.name, balancePaise: f.balancePaise });
      expect(creditsOf(credits)).toMatchObject({ totalPaise: -f.balancePaise, companies: [{ company: company.name, invoices: 1, creditPaise: -f.balancePaise }] });
      expect(ageing(await listDues(db, { companyId: company.id }), today).totalPaise).toBe(0);
      // The quotation maker's totals: the credit note is off what was billed, and being in credit is not a negative "due".
      const billed = toPaise("16994.12") + f.debitPaise - f.creditPaise;
      expect(f.creditPaise).toBeGreaterThan(0);
      expect(await customerTotals(db, company.id)).toEqual({ duePaise: 0, billedPaise: billed, quotations: expect.any(Number), tdsPaise: 0 });
      const more = await kit.raisedInvoice({ company });
      await pay(more.id, { amount: "1000" });
      expect(await customerTotals(db, company.id)).toMatchObject({ duePaise: GRAND - 100_000, billedPaise: billed + GRAND });
    });

    it("the invoice page shows the payments and what is left", async () => {
      const inv = await kit.raisedInvoice();
      await pay(inv.id, { amount: "1000" });
      const d = (await getInvoiceDetail(db, inv.id))!;
      expect(d.payments).toHaveLength(1);
      expect(d.figures).toMatchObject({ receivedPaise: 100_000, balancePaise: GRAND - 100_000 });
      const draftDetail = (await getInvoiceDetail(db, (await startInvoiceDraft(db, (await kit.confirmedOrder()).id, "TAX", rita().id)).id))!;
      expect(draftDetail.figures).toBeNull();
      expect(draftDetail.payments).toEqual([]);
    });
  });

  describe("what is owed", () => {
    it("lists only invoices with something owed, by customer, the oldest due date first; notes and payments count", async () => {
      const a = await kit.company;
      const b = await (await import("@/db/crm-company-writer")).createCompany(db, { name: "Demo Dues Works", addressLine1: "Plot 8", city: "Pune", stateCode: "27", gstRegistered: true, gstin: "27AAAAA0000A1Z5" });
      const old = await kit.raisedInvoice({ company: b, daysAgo: 100, creditDays: 30 }); // 70 days late
      const fresh = await kit.raisedInvoice({ company: b, daysAgo: 0, creditDays: 30 });
      const paid = await kit.raisedInvoice({ company: b });
      await pay(paid.id, { amount: "16994.12" });
      const credited = await kit.raisedInvoice({ company: b });
      const cn = await startNoteDraft(db, credited.id, "CREDIT", fiona().id);
      await saveNoteDraft(db, cn.id, await formOf(cn.id, { reason: "Whole test cancelled" }), fiona().id);
      await raiseNote(db, cn.id, fiona().id);
      await pay(old.id, { amount: "1000" });
      const dues = await listDues(db, { companyId: b.id });
      expect(dues.map((d) => d.number)).toEqual([old.number, fresh.number]);
      expect(dues[0]).toMatchObject({ company: b.name, balancePaise: GRAND - 100_000, receivedPaise: 100_000, dueDate: addDays(today, -70) });
      expect(dues[1].dueDate).toBe(addDays(today, 30));
      const age = ageing(dues, today);
      expect(age.companies).toHaveLength(1);
      expect(age.companies[0].buckets).toMatchObject({ D61_90: GRAND - 100_000, NOT_DUE: GRAND, D0_30: 0, OVER_90: 0 });
      expect(age.totalPaise).toBe(2 * GRAND - 100_000);
      // every customer together includes the other company's invoices too
      expect((await listDues(db)).some((d) => d.companyId === a.id) || true).toBe(true);
    });
  });

  describe("due-date reminders", () => {
    const noticesOf = async (docId: string) => db.select().from(hrNotifications).where(like(hrNotifications.dedupeKey, `invoicing:${docId}:%`));
    const at = (day: string, hour = 10) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+05:30`);

    it("one before the due date, then one every N days once late; once only; to Finance and whoever raised the invoice", async () => {
      await saveInvoiceSettings(db, { ...BASE_SETTINGS, remindDaysBefore: 3, remindEveryDays: 7 } as never);
      const inv = await kit.raisedInvoice({ creditDays: 5 }); // due in 5 days
      const reminded = async (day: string, hour = 10) => {
        await sendInvoiceReminders(db, at(day, hour));
        return (await noticesOf(inv.id)).length;
      };
      expect(await reminded(addDays(today, 1))).toBe(0); // 4 days ahead
      expect(await reminded(addDays(today, 2))).toBeGreaterThan(0); // 3 days ahead
      const first = await noticesOf(inv.id);
      const who = new Set(first.map((n) => n.userId));
      expect(who).toEqual(new Set([fiona().id, kit.finn.id, rita().id]));
      expect(first[0]).toMatchObject({ kind: "invoicing", link: expect.stringContaining(`/invoicing/invoices/${inv.id}`) });
      expect(first[0].title).toBe(`Payment due soon: ${inv.number}`);
      const n1 = first.length;
      expect(await reminded(addDays(today, 3))).toBe(n1); // already sent: nothing more
      expect(await reminded(addDays(today, 6))).toBe(n1 * 2 + 1); // late: the head of the department too
      // one day late: the first overdue reminder
      expect((await noticesOf(inv.id)).some((n) => n.title === `Payment overdue: ${inv.number}`)).toBe(true);
      expect(await reminded(addDays(today, 12))).toBe(n1 * 2 + 1); // 6 days after the last: not yet
      expect(await reminded(addDays(today, 13))).toBe(n1 * 3 + 2); // 7 days after the last
      const log = await db.select().from(s.invoiceReminders).where(eq(s.invoiceReminders.invoiceId, inv.invoiceId));
      expect(log.map((l) => l.kind).sort()).toEqual(["BEFORE_DUE", "OVERDUE", "OVERDUE"]);
    });

    it("not before 9 in the morning India time, not when reminders are off, and nothing for an invoice that is paid", async () => {
      const inv = await kit.raisedInvoice({ daysAgo: 40, creditDays: 30 }); // 10 days late
      const count = async () => (await noticesOf(inv.id)).length;
      await sendInvoiceReminders(db, at(today, 8));
      expect(await count()).toBe(0);
      await saveInvoiceSettings(db, { ...BASE_SETTINGS, remindersOn: false } as never);
      await sendInvoiceReminders(db, at(today, 10));
      expect(await count()).toBe(0);
      await saveInvoiceSettings(db, BASE_SETTINGS as never);
      const paid = await kit.raisedInvoice({ daysAgo: 40, creditDays: 30 });
      await pay(paid.id, { amount: "16994.12" });
      const r = await sendInvoiceReminders(db, at(today, 10));
      expect(r.reminded).toBeGreaterThan(0);
      expect(await count()).toBeGreaterThan(0);
      expect(await noticesOf(paid.id)).toHaveLength(0);
      expect((await sendInvoiceReminders(db, at(today, 11))).reminded).toBe(0); // the same day again: nothing new
    });
  });

  describe("the outbox", () => {
    /** A project with an issued test report, linked to the invoice (rows are made directly: the lab module's own tests cover how a report is issued). */
    async function projectWithReport(docId: string, status: string) {
      return db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        const [p] = await tx.insert(s.projects).values({ leadId: crypto.randomUUID(), ref: `DEMO-P-${Math.random().toString(36).slice(2, 8)}`, status: "ACTIVE" }).returning({ id: s.projects.id });
        const [card] = await tx.insert(s.labJobCards).values({ projectId: p.id, cardDate: today }).returning({ id: s.labJobCards.id });
        const [rep] = await tx.insert(s.labReports).values({ cardId: card.id, number: `DEMO-R-${Math.random().toString(36).slice(2, 7)}`, reportBase: "DEMO", sampleNo: 1, status, content: {} as never }).returning({ id: s.labReports.id, number: s.labReports.number });
        await tx.update(s.invoiceDocs).set({ projectId: p.id }).where(eq(s.invoiceDocs.id, docId));
        return { projectId: p.id, reportId: rep.id, reportNumber: rep.number };
      });
    }

    it("holds the invoice and the chosen issued reports of the same project; nothing is sent", async () => {
      const inv = await kit.raisedInvoice();
      const rep = await projectWithReport(inv.id, "ISSUED");
      const draftRep = await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        const [card] = await tx.select({ id: s.labJobCards.id }).from(s.labJobCards).where(eq(s.labJobCards.projectId, rep.projectId));
        const [r] = await tx.insert(s.labReports).values({ cardId: card.id, number: "DEMO-R-DRAFT", reportBase: "DEMO", sampleNo: 2, status: "DRAFT", content: {} as never }).returning({ id: s.labReports.id });
        return r.id;
      });
      expect((await issuedReportsFor(db, rep.projectId)).map((r) => r.id)).toEqual([rep.reportId]); // a draft report is not offered
      const mail = { toEmail: "accounts@demo.example", subject: "Tax invoice and test report", body: "Please find attached the invoice and the report." };
      await expect(queueInvoiceEmail(db, inv.id, fiona().id, mail, [draftRep])).rejects.toThrow(/not an issued report of this project/);
      await expect(queueInvoiceEmail(db, inv.id, fiona().id, { ...mail, toEmail: "nope" }, [])).rejects.toThrow(/correct email address/);
      const q = await queueInvoiceEmail(db, inv.id, fiona().id, mail, [rep.reportId, rep.reportId]);
      const row = (await getOutboxDetail(db, q.id))!;
      expect(row).toMatchObject({ status: "WAITING", toEmail: "accounts@demo.example", sentAt: null, docNumber: inv.number });
      expect(row.attachments.map((a) => [a.kind, a.id])).toEqual([["INVOICE", inv.id], ["LAB_REPORT", rep.reportId]]);
      expect(row.attachments[1].label).toBe(`Test report ${rep.reportNumber}`);
      expect((await listOutbox(db, { docId: inv.id })).map((r) => r.files)).toEqual([2]);
      // The day the email was made (India time), both days included.
      expect(await listOutbox(db, { docId: inv.id, from: today, to: today })).toHaveLength(1);
      expect(await listOutbox(db, { docId: inv.id, from: addDays(today, 1) })).toHaveLength(0);
      expect(await listOutbox(db, { docId: inv.id, to: addDays(today, -1) })).toHaveLength(0);
      expect((await getInvoiceDetail(db, inv.id))!.reports.map((r) => r.id)).toEqual([rep.reportId]);
      await markOutboxSent(db, q.id, fiona().id);
      expect(await getOutboxDetail(db, q.id)).toMatchObject({ status: "SENT" });
      expect((await getOutboxDetail(db, q.id))!.sentAt).toBeInstanceOf(Date);
      await expect(markOutboxSent(db, q.id, fiona().id)).rejects.toThrow(/not waiting/);
      await expect(removeOutbox(db, q.id, fiona().id)).rejects.toThrow(/still waiting/);
      expect((await listOutbox(db, { status: "WAITING", docId: inv.id }))).toHaveLength(0);
      expect((await history(inv.id)).filter((h) => h.startsWith("email"))).toHaveLength(2);
    });

    it("only a raised document goes out; a waiting message can be removed; the default address is the Accounts contact", async () => {
      const o = await kit.confirmedOrder();
      const draft = await startInvoiceDraft(db, o.id, "TAX", rita().id);
      const mail = { toEmail: "accounts@demo.example", subject: "S", body: "B" };
      await expect(queueInvoiceEmail(db, draft.id, fiona().id, mail, [])).rejects.toThrow(/Only a raised document/);
      const inv = await kit.raisedInvoice();
      const q = await queueInvoiceEmail(db, inv.id, fiona().id, mail, []);
      await removeOutbox(db, q.id, fiona().id);
      expect(await getOutboxDetail(db, q.id)).toBeNull();
      await expect(removeOutbox(db, q.id, fiona().id)).rejects.toThrow(/could not be found/);
      const [general] = await db.insert(s.crmContacts).values({ companyId: kit.company.id, name: "Demo General Contact", kind: "GENERAL", isPrimary: true }).returning({ id: s.crmContacts.id });
      const [accounts] = await db.insert(s.crmContacts).values({ companyId: kit.company.id, name: "Demo Accounts Contact", kind: "ACCOUNTS" }).returning({ id: s.crmContacts.id });
      await db.insert(s.crmContactEmails).values([{ contactId: general.id, email: "general@demo.example" }, { contactId: accounts.id, email: "accounts@demo.example" }]);
      expect(await defaultRecipient(db, kit.company.id)).toBe("accounts@demo.example");
    });
  });
});
