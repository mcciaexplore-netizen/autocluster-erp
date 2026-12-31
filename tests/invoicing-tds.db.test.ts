/** TDS on receipts, the Monday lists (AGM, open customer POs), who hears about a late invoice, and the PO typed once on the enquiry. Made-up data only. */
import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { customerPayments } from "@/db/invoicing-customer-read";
import { addFollowUp } from "@/db/invoicing-followups";
import { customerTotals } from "@/db/customer-totals";
import { listDues, listTds, recordReceipt, removeReceipt, saveTdsDetails, sendAgmOverdueList, sendInvoiceReminders } from "@/db/invoicing-pay-writer";
import { formFromQuotation } from "@/db/invoicing-so-writer";
import { openCustomerPos, sendOpenPoNotices } from "@/db/open-po-notices";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { setActivityHook, type WriterActivity } from "@/lib/auth/actor";
import { daysBetween, addDays } from "@/lib/tickets";
import { makeKit, today } from "./invoicing-fixtures";
import { testDb } from "./helpers";

const { db, pool } = testDb();
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));

const reported: WriterActivity[] = [];
/** The Monday on or after today, at this hour in India. */
const monday = (hour: number) => {
  let d = today;
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  return { day: d, at: new Date(`${d}T${String(hour).padStart(2, "0")}:10:00+05:30`) };
};
const told = async (userId: string, key: string) => (await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, userId), like(hrNotifications.dedupeKey, `%${key}%`)))).map((n) => `${n.title} ${n.body}`);

describe.skipIf(!!process.env.SKIP_DB_TESTS)("TDS and the weekly invoicing lists (database)", () => {
  let kit: Awaited<ReturnType<typeof makeKit>>;
  const pay = (doc: string, over = {}) => recordReceipt(db, doc, { amount: "", tds: "", paidOn: today, mode: "BANK", reference: "", notes: "", ...over }, kit.fiona.id);
  beforeAll(async () => { kit = await makeKit(db); setActivityHook(async (_c, e) => void reported.push(e)); });
  afterAll(async () => { await pool.end(); });

  it("settles an invoice with the payment and the TDS together, and keeps the section and the certificate that comes later", async () => {
    const inv = await kit.raisedInvoice();
    await expect(pay(inv.id, { amount: "15000", tds: "1994.12" })).rejects.toThrow(/section/);
    expect((await pay(inv.id, { amount: "15000", tds: "1994.12", tdsSection: "194J" })).balancePaise).toBe(0);
    expect((await listDues(db)).some((d) => d.docId === inv.id)).toBe(false);
    const row = async () => (await listTds(db, today, today)).find((r) => r.docId === inv.id)!;
    expect(await row()).toMatchObject({ tds: "1994.12", section: "194J", certificate: null });
    await expect(saveTdsDetails(db, (await row()).id, { section: "195", certificate: "X" }, kit.fiona.id)).rejects.toThrow(/section/);
    await saveTdsDetails(db, (await row()).id, { section: "194C", certificate: " DEMO  16A " }, kit.fiona.id);
    expect(await row()).toMatchObject({ section: "194C", certificate: "DEMO 16A", tds: "1994.12" });
    const log = reported.filter((e) => e.entityId === inv.id).map((e) => e.summary).join(" ");
    expect(log).toMatch(/TDS ₹?1,994\.12 \(194J\)/);
    expect(log).toMatch(/194J, certificate not received to 194C, certificate DEMO 16A/);
    expect(await listTds(db, addDays(today, 1), addDays(today, 90))).toEqual([]);
    expect(await customerTotals(db, kit.company.id)).toMatchObject({ tdsPaise: 199_412, duePaise: 0 });
    // Taken out as wrong: the copy keeps the section and certificate, the report no longer counts it.
    const id = (await row()).id;
    await removeReceipt(db, id, "Typed on the wrong invoice", kit.fiona.id);
    expect(await row()).toBeUndefined();
    expect((await db.select().from(s.invoicePaymentVoids).where(eq(s.invoicePaymentVoids.paymentId, id)))[0]).toMatchObject({ tdsSection: "194C", tdsCertificate: "DEMO 16A" });
  });

  it("refuses TDS details on a payment without TDS", async () => {
    const inv = await kit.raisedInvoice();
    await pay(inv.id, { amount: "100" });
    const [p] = await db.select().from(s.payments).where(eq(s.payments.invoiceId, inv.invoiceId));
    await expect(saveTdsDetails(db, p.id, { section: "194J", certificate: "" }, kit.fiona.id)).rejects.toThrow(/no TDS/);
  });

  it("tells the department's head and Customer Support about a late invoice, and only them and Accounts when it is not late yet", async () => {
    const support = await kit.person("Sana Support-Test");
    await kit.giveLevel(support.id, 1);
    const late = await kit.raisedInvoice({ daysAgo: 20, creditDays: 5 });
    const soon = await kit.raisedInvoice({ daysAgo: 0, creditDays: 2 });
    await sendInvoiceReminders(db, new Date(`${today}T10:00:00+05:30`));
    for (const who of [kit.hod.id, support.id]) {
      expect(await told(who, late.id), "late").toHaveLength(1);
      expect(await told(who, soon.id), "not due yet").toHaveLength(0);
    }
    expect(await told(kit.fiona.id, soon.id)).toHaveLength(1);
  });

  it("gives the AGM one list on Monday from 9, only of invoices more than 30 days late", async () => {
    const m = monday(9);
    // Late by exactly 30 and 31 days on that Monday.
    const ahead = daysBetween(today, m.day);
    const d30 = await kit.raisedInvoice({ daysAgo: 30 - ahead, creditDays: 0 });
    const d31 = await kit.raisedInvoice({ daysAgo: 31 - ahead, creditDays: 0 });
    expect(await sendAgmOverdueList(db, monday(8).at)).toEqual({ listed: 0 });
    expect(await sendAgmOverdueList(db, new Date(m.at.getTime() + 86_400_000))).toEqual({ listed: 0 }); // Tuesday
    expect(await sendAgmOverdueList(db, m.at)).toEqual({ listed: 1 });
    await sendAgmOverdueList(db, new Date(m.at.getTime() + 900_000));
    const got = await told(kit.agm.id, "agm-overdue");
    expect(got).toHaveLength(1);
    expect(got[0]).toContain(d31.number!);
    expect(got[0]).not.toContain(d30.number!);
  });

  it("starts the sales order with the PO recorded on the enquiry, and lists the PO every Monday until it is fully billed", async () => {
    const q = await kit.acceptedQuotation();
    const [lead] = await db.select().from(s.leads).limit(1);
    const [stage] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "po_received")).limit(1);
    const [f] = await db.insert(s.files).values({ kind: "CRM", fileName: "demo-po.pdf", mime: "application/pdf", size: 10, blobPath: "demo/po.pdf" }).returning();
    await db.update(s.leads).set({ poNumber: "DEMO-PO-77", poDate: today, poAmount: "16994.12", poFileId: f.id, poRecordedBy: kit.rita.id, ...(stage ? { stageId: stage.id } : {}) }).where(eq(s.leads.id, lead.id));
    await db.update(s.quotations).set({ leadId: lead.id }).where(eq(s.quotations.id, q.id));
    expect((await formFromQuotation(db, q.id)).form.po).toEqual({ number: "DEMO-PO-77", date: today, amount: "16994.12", fileId: f.id });
    const open = async () => (await openCustomerPos(db)).filter((o) => o.poNumber === "DEMO-PO-77");
    expect(await open()).toMatchObject([{ by: kit.rita.id }]); // recorded, no sales order yet

    const { startSalesOrder, confirmSalesOrder } = await import("@/db/invoicing-so-writer");
    const so = await startSalesOrder(db, q.id, kit.rita.id);
    await confirmSalesOrder(db, so.id, kit.rita.id);
    expect(await open()).toHaveLength(1); // on the order now, and counted once
    expect((await sendOpenPoNotices(db, monday(8).at)).openPos).toBe(0);
    expect((await sendOpenPoNotices(db, monday(9).at)).openPos).toBeGreaterThan(0);
    await sendOpenPoNotices(db, monday(10).at);
    for (const who of [kit.rita.id, kit.fiona.id]) {
      const got = await told(who, "open-pos");
      expect(got).toHaveLength(1);
      expect(got[0]).toContain("DEMO-PO-77");
    }
    const { startInvoiceDraft, raiseInvoiceDoc } = await import("@/db/invoicing-doc-writer");
    await raiseInvoiceDoc(db, (await startInvoiceDraft(db, so.id, "TAX", kit.rita.id)).id, kit.rita.id);
    expect(await open()).toEqual([]);
  });

  it("shows one customer's invoices, payments and follow-up notes together, only for the departments the person sees", async () => {
    const { createCompany } = await import("@/db/crm-company-writer");
    const other = await createCompany(db, { name: "Demo Window Works", addressLine1: "Plot 2, Demo Estate", city: "Pune", stateCode: "27", pincode: "411019", gstRegistered: true, gstin: "27AAAAA0000A1Z5" } as never);
    const paid = await kit.raisedInvoice({ company: other });
    const open = await kit.raisedInvoice({ company: other });
    await pay(paid.id, { amount: "16994.12" });
    await pay(open.id, { amount: "100", tds: "10", tdsSection: "194J" });
    await addFollowUp(db, paid.id, { method: "CALL", note: "Demo first call", promisedDate: "", nextFollowUpDate: "" }, kit.fiona.id);
    await addFollowUp(db, open.id, { method: "EMAIL", note: "Demo second note", promisedDate: addDays(today, 5), nextFollowUpDate: "" }, kit.fiona.id);
    const w = await customerPayments(db, other.id, null);
    const of = (id: string) => w.invoices.find((i) => i.docId === id)!;
    expect([of(paid.id).balancePaise, of(open.id).balancePaise]).toEqual([0, 1_699_412 - 11_000]);
    expect(w.payments.find((p) => p.docId === open.id)).toMatchObject({ amountPaise: 10_000, tdsPaise: 1_000 });
    expect(w.notes.slice(0, 2).map((n) => [n.note, n.docId])).toEqual([["Demo second note", open.id], ["Demo first call", paid.id]]);
    expect(await customerPayments(db, other.id, ["PPF"])).toEqual({ invoices: [], payments: [], notes: [] });
  });

  it("filters the dues by due soon, overdue and more than 30 days", async () => {
    const { showsDue, readShow } = await import("@/lib/invoicing/dues");
    const at = (d: number) => addDays(today, d);
    expect([-8, -7, 0, 1, 31].map((late) => (["soon", "overdue", "over30"] as const).map((k) => showsDue(k, at(-late), today)))).toEqual([
      [false, false, false], [true, false, false], [true, false, false], [false, true, false], [false, true, true],
    ]);
    expect(readShow("nonsense")).toBe("");
  });
});
