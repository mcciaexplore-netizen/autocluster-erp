/**
 * Invoicing (Module 7), correction pass, stage 4: one invoice over several quotations on the same PO, a proforma turned into a tax
 * invoice, follow-up notes, the module switch on downloads, files and reminders, and the rules the spec names that had no test of their
 * own (two payments at once, a cancelled invoice, the same customer twice, a buyer without a state), against a real database. Run it on
 * its OWN test database, because database tests drop and rebuild the one they use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invoicing_s4 npx vitest run tests/invoicing-workflow.db.test.ts
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook, which History reads
import "@/db/flow-hooks";
import { createCompany } from "@/db/crm-company-writer";
import { addOrderToDraft, applyInvoiceCancel, billedQtyByLine, docForm, raiseInvoiceDoc, saveInvoiceDraft, startInvoiceDraft, startTaxFromProforma } from "@/db/invoicing-doc-writer";
import { addFollowUp, followUpsOf } from "@/db/invoicing-followups";
import { addableOrders } from "@/db/invoicing-orders";
import { getInvoiceDetail, getSalesOrderDetail, listSalesOrders, projectInvoicingFacts } from "@/db/invoicing-read";
import { recordReceipt, sendInvoiceReminders } from "@/db/invoicing-pay-writer";
import { saveInvoiceSettings } from "@/db/invoicing-settings-writer";
import { askCancelSalesOrder, confirmSalesOrder, startSalesOrder } from "@/db/invoicing-so-writer";
import { ensureCustomerForCompany } from "@/db/quote-acdri-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { mayOpenFile } from "@/lib/file-access";
import { addDays } from "@/lib/tickets";
import { BASE_SETTINGS, makeKit, today } from "./invoicing-fixtures";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const GRAND = 1_699_412; // 16,994.12 in paise: what every fixture order comes to
const userAs = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const scope = { allDepartments: true, departments: [] as string[] };
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope);
  return { id: "00000000-0000-4000-8000-0000000000ee", authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: role }], grants } as unknown as CurrentUser;
};
/** Someone who holds exactly these permissions (every department). */
const userWith = (perms: string[], id: string): CurrentUser => ({ ...userAs("Admin"), id, grants: buildGrants([{ scopeOwnDepartments: false, permissions: perms }], { allDepartments: true, departments: [] }) });
const switchOff = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["invoicing"] }).where(eq(s.settings.id, 1));
const history = async (id: string) => (await db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, "invoice_doc"), eq(s.activityLog.entityId, id))).orderBy(s.activityLog.id)).map((r) => `${r.action}: ${r.summary}`);

describe.skipIf(skip)("Invoicing correction, stage 4: orders on one PO, proforma, follow-ups, module switch (database)", () => {
  let kit: Awaited<ReturnType<typeof makeKit>>;
  const rita = () => kit.rita;
  const lines = async (docId: string) => db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, docId)).orderBy(s.invoiceDocLines.lineNo);
  const getDoc = async (id: string) => (await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, id)))[0];
  /** A confirmed sales order (from a fresh accepted quotation) that carries the customer's PO number. */
  const orderOnPo = async (poNumber: string, c: { id: string; name: string } = kit.company) => {
    const q = await kit.acceptedQuotation(c);
    const { id } = await startSalesOrder(db, q.id, rita().id);
    await db.update(s.salesOrders).set({ poNumber }).where(eq(s.salesOrders.id, id));
    const { number } = await confirmSalesOrder(db, id, rita().id);
    return { id, number, quotationId: q.id };
  };

  beforeAll(async () => {
    kit = await makeKit(db);
  }, 240_000);
  afterAll(() => pool.end());

  describe("one invoice over the quotations of one PO", () => {
    it("lines of a second sales order on the same PO go on the draft; the invoice, the order lines and both orders add up", async () => {
      const a = await orderOnPo("PO-DEMO-1");
      const b = await orderOnPo("po-demo-1"); // the same PO, typed in another case
      const { id } = await startInvoiceDraft(db, a.id, "TAX", rita().id);
      const draft = await getInvoiceDetail(db, id);
      expect(draft!.addable.map((o) => o.number)).toContain(b.number);
      expect(draft!.addable.find((o) => o.id === b.id)).toMatchObject({ linesLeft: 2 });
      expect((await addOrderToDraft(db, id, b.id, rita().id)).added).toBe(2);
      const after = await getInvoiceDetail(db, id);
      expect(after!.lines).toHaveLength(4);
      expect(after!.otherOrders.map((o) => o.id)).toEqual([b.id]);
      expect(after!.addable.map((o) => o.id)).not.toContain(b.id);
      expect(Number(after!.doc.grandTotal) * 100).toBe(2 * GRAND);
      expect(after!.doc.internalRef).toBe(`${a.number}, ${b.number}`);
      expect(Object.keys(after!.leftBySoLine)).toHaveLength(4); // what is left to bill is shown for the lines of both orders

      await raiseInvoiceDoc(db, id, rita().id);
      for (const o of [a, b]) {
        const billed = await billedQtyByLine(db, o.id);
        expect([...billed.values()].sort((x, y) => x - y)).toEqual([4, 10]);
        await expect(startInvoiceDraft(db, o.id, "TAX", rita().id)).rejects.toThrow(/Everything on this sales order has already been billed/);
        expect((await getSalesOrderDetail(db, o.id))!.docs.map((d) => d.id)).toContain(id); // each order shows the invoice
      }
      const rows = (await listSalesOrders(db, { q: "PO-DEMO-1" })).rows;
      const invoicedOf = (soId: string) => rows.find((r) => r.id === soId)!.invoiced;
      expect(invoicedOf(a.id)).toBe("33988.24"); // the invoice started from this order: its whole total
      expect(invoicedOf(b.id)).toBe("16994.12"); // the other order: its share
      expect(await history(id)).toEqual(expect.arrayContaining([expect.stringMatching(/added what is left to bill on sales order .* \(the same PO\)/)]));
      const facts = await projectInvoicingFacts(db, (await db.select({ id: s.salesOrders.projectId }).from(s.salesOrders).where(eq(s.salesOrders.id, b.id)))[0].id ?? "00000000-0000-4000-8000-000000000000", b.quotationId);
      expect(facts.docs.map((d) => d.id)).toContain(id);
    });

    it("an order that is on the invoice cannot be cancelled while the invoice stands, and nothing can be billed twice over", async () => {
      const [a, b] = [await orderOnPo("PO-DEMO-2"), await orderOnPo("PO-DEMO-2")];
      const { id } = await startInvoiceDraft(db, a.id, "TAX", rita().id);
      await addOrderToDraft(db, id, b.id, rita().id);
      await expect(askCancelSalesOrder(db, a.id, rita().id, "Wrong order")).resolves.toBeDefined(); // only a draft invoice so far: a draft of its own is dropped
      await db.delete(s.flowRequests).where(eq(s.flowRequests.subjectId, a.id)); // withdrawn: the test goes on with the order as it was
      await db.update(s.salesOrders).set({ cancelRequestId: null }).where(eq(s.salesOrders.id, a.id));
      // the other order's lines are on a draft of A: B cannot be cancelled until they are taken out
      await expect(askCancelSalesOrder(db, b.id, rita().id, "Wrong order")).rejects.toThrow(/take those lines out of that draft first/);
      await raiseInvoiceDoc(db, id, rita().id);
      await expect(askCancelSalesOrder(db, b.id, rita().id, "Wrong order")).rejects.toThrow(/have been raised on this sales order/);
      // a second invoice for what has been billed: nothing is left to take
      const c = await orderOnPo("PO-DEMO-2");
      const second = await startInvoiceDraft(db, c.id, "TAX", rita().id);
      await expect(addOrderToDraft(db, second.id, b.id, rita().id)).rejects.toThrow(/has already been billed/);
    });

    it("only an order of the same company, department and PO number can share an invoice; each refusal says why", async () => {
      const a = await orderOnPo("PO-DEMO-3");
      const other = await orderOnPo("PO-DEMO-OTHER");
      const { id } = await startInvoiceDraft(db, a.id, "TAX", rita().id);
      await expect(addOrderToDraft(db, id, other.id, rita().id)).rejects.toThrow(/not on the same PO \(PO-DEMO-3\)/);
      await expect(addOrderToDraft(db, id, a.id, rita().id)).rejects.toThrow(/already started from this sales order/);
      const company2 = await createCompany(db, { name: "Demo Other Buyer Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", stateCode: "27", pincode: "411019", gstRegistered: true, gstin: "27AAAAA0000A1Z5" });
      const foreign = await orderOnPo("PO-DEMO-3", company2);
      await expect(addOrderToDraft(db, id, foreign.id, rita().id)).rejects.toThrow(/for another company/);
      const otherDept = await orderOnPo("PO-DEMO-3");
      await db.update(s.salesOrders).set({ deptCode: "PPF" }).where(eq(s.salesOrders.id, otherDept.id));
      await expect(addOrderToDraft(db, id, otherDept.id, rita().id)).rejects.toThrow(/for another department/);
      const draftOnly = await kit.acceptedQuotation();
      const notConfirmed = await startSalesOrder(db, draftOnly.id, rita().id);
      await db.update(s.salesOrders).set({ poNumber: "PO-DEMO-3" }).where(eq(s.salesOrders.id, notConfirmed.id));
      await expect(addOrderToDraft(db, id, notConfirmed.id, rita().id)).rejects.toThrow(/is not confirmed/);
      // an invoice whose own order has no PO number cannot take another order at all
      const noPo = await kit.confirmedOrder();
      const bare = await startInvoiceDraft(db, noPo.id, "TAX", rita().id);
      await expect(addOrderToDraft(db, bare.id, a.id, rita().id)).rejects.toThrow(/has no PO number/);
      expect((await addableOrders(db, await getDoc(bare.id))).length).toBe(0);
      // a raised document is locked
      await expect(addOrderToDraft(db, (await kit.raisedInvoice()).id, a.id, rita().id)).rejects.toThrow(/draft only/);
    });

    it("a line from an order that does not belong on the invoice is refused when the draft is saved and again when it is raised", async () => {
      const a = await orderOnPo("PO-DEMO-4");
      const stranger = await orderOnPo("PO-DEMO-STRANGER");
      const { id } = await startInvoiceDraft(db, a.id, "TAX", rita().id);
      const d = await getDoc(id);
      const rows = await lines(id);
      const [strangerLine] = await db.select().from(s.salesOrderLines).where(eq(s.salesOrderLines.salesOrderId, stranger.id)).orderBy(s.salesOrderLines.lineNo);
      const form = docForm(d, rows);
      const bad = { ...form, lines: [...form.lines, { ...form.lines[0], salesOrderLineId: strangerLine.id, qty: "1" }] };
      await expect(saveInvoiceDraft(db, id, bad, rita().id)).rejects.toThrow(/Line 3: .*not on the same PO/);
      // written straight into the table, as a damaged draft would be: raising still refuses
      await db.insert(s.invoiceDocLines).values({ docId: id, lineNo: 3, salesOrderLineId: strangerLine.id, description: "x", hsnSac: "998346", uom: "Hours", qty: "1", unitPrice: "1.00", discountPct: "0", gstPct: "18", taxable: "1.00", tax: "0.18", total: "1.18" });
      await expect(raiseInvoiceDoc(db, id, rita().id)).rejects.toThrow(/Line 3: .*not on the same PO/);
    });

    it("two invoices that both want the same quantity cannot both be raised, even at the same moment", async () => {
      const o = await orderOnPo("PO-DEMO-5");
      const first = await startInvoiceDraft(db, o.id, "TAX", rita().id);
      const second = await startInvoiceDraft(db, o.id, "TAX", rita().id);
      const settled = await Promise.allSettled([raiseInvoiceDoc(db, first.id, rita().id), raiseInvoiceDoc(db, second.id, rita().id)]);
      expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = settled.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(String(lost.reason)).toMatch(/only .* is left to bill on the sales order/);
      expect([...(await billedQtyByLine(db, o.id)).values()].sort((x, y) => x - y)).toEqual([4, 10]);
    });
  });

  describe("a proforma invoice turned into a tax invoice", () => {
    it("the tax invoice starts as a draft with the proforma's lines and parties, points back at it, and the proforma stays as it was", async () => {
      const o = await kit.confirmedOrder();
      const pf = await startInvoiceDraft(db, o.id, "PROFORMA", rita().id);
      await expect(startTaxFromProforma(db, pf.id, rita().id)).rejects.toThrow(/raise the proforma invoice first/);
      await raiseInvoiceDoc(db, pf.id, rita().id);
      const made = await startTaxFromProforma(db, pf.id, rita().id);
      const [pi, ti] = [await getDoc(pf.id), await getDoc(made.id)];
      expect(ti).toMatchObject({ kind: "TAX", status: "DRAFT", number: null, proformaId: pi.id, salesOrderId: o.id, companyId: pi.companyId, grandTotal: pi.grandTotal });
      expect(pi.status).toBe("RAISED");
      expect((await lines(made.id)).map((l) => [l.description, l.qty, l.unitPrice])).toEqual((await lines(pf.id)).map((l) => [l.description, l.qty, l.unitPrice]));
      expect((await getInvoiceDetail(db, pf.id))!.turnedInto).toMatchObject({ id: made.id });
      expect((await getInvoiceDetail(db, made.id))!.madeFrom).toMatchObject({ id: pf.id, number: pi.number });
      await expect(startTaxFromProforma(db, pf.id, rita().id)).rejects.toThrow(/already been made from this proforma invoice and is still a draft/);
      const r = await raiseInvoiceDoc(db, made.id, rita().id);
      await expect(startTaxFromProforma(db, pf.id, rita().id)).rejects.toThrow(new RegExp(`already been made from this proforma invoice \\(${r.number.replace("/", "\\/")}\\)`));
      expect(await history(made.id)).toEqual(expect.arrayContaining([expect.stringContaining(`started a tax invoice from proforma invoice ${pi.number}`)]));
      expect(await history(pf.id)).toEqual(expect.arrayContaining([expect.stringContaining("turned into a tax invoice")]));
    });

    it("once that tax invoice is cancelled the proforma can be turned again; a tax invoice, a draft and a cancelled proforma cannot be turned", async () => {
      const o = await kit.confirmedOrder();
      const pf = await startInvoiceDraft(db, o.id, "PROFORMA", rita().id);
      await raiseInvoiceDoc(db, pf.id, rita().id);
      const first = await startTaxFromProforma(db, pf.id, rita().id);
      await raiseInvoiceDoc(db, first.id, rita().id);
      await db.transaction((tx) => applyInvoiceCancel(tx, first.id, "Wrong rate", rita().id));
      const again = await startTaxFromProforma(db, pf.id, rita().id);
      expect(again.id).not.toBe(first.id);
      await expect(startTaxFromProforma(db, first.id, rita().id)).rejects.toThrow(/Only a proforma invoice/);
      const draftPf = await startInvoiceDraft(db, (await kit.confirmedOrder()).id, "PROFORMA", rita().id);
      await expect(startTaxFromProforma(db, draftPf.id, rita().id)).rejects.toThrow(/raise the proforma invoice first/);
      const gone = await startInvoiceDraft(db, (await kit.confirmedOrder()).id, "PROFORMA", rita().id);
      await raiseInvoiceDoc(db, gone.id, rita().id);
      await db.update(s.invoiceDocs).set({ status: "CANCELLED" }).where(eq(s.invoiceDocs.id, gone.id));
      await expect(startTaxFromProforma(db, gone.id, rita().id)).rejects.toThrow(/was cancelled/);
    });
  });

  describe("follow-up notes", () => {
    it("are kept in follow_ups against the invoice, newest first, with what was promised, and each one is in History", async () => {
      const inv = await kit.raisedInvoice();
      await addFollowUp(db, inv.id, { method: "CALL", note: " Spoke to accounts; the payment is in process ", promisedDate: addDays(today, 5), nextFollowUpDate: addDays(today, 6) }, kit.fiona.id);
      await addFollowUp(db, inv.id, { method: "EMAIL", note: "Sent the statement", promisedDate: "", nextFollowUpDate: "" }, kit.fiona.id);
      const rows = await db.select().from(s.followUps).where(eq(s.followUps.invoiceId, inv.invoiceId));
      expect(rows.map((r) => r.method).sort()).toEqual(["CALL", "EMAIL"]);
      const list = (await getInvoiceDetail(db, inv.id))!.followUps;
      expect(list.map((f) => f.method)).toEqual(["EMAIL", "CALL"]);
      expect(list[1]).toMatchObject({ note: "Spoke to accounts; the payment is in process", promisedDate: addDays(today, 5), nextFollowUpDate: addDays(today, 6) });
      expect(await followUpsOf(db, null)).toEqual([]);
      expect((await history(inv.id)).filter((h) => h.startsWith("follow-up:"))).toHaveLength(2);
    });

    it("need a way and a note; dates must be real and the next one cannot be in the past; long notes are refused; draft, proforma and cancelled are refused", async () => {
      const inv = await kit.raisedInvoice();
      const ok = { method: "CALL", note: "Called", promisedDate: "", nextFollowUpDate: "" };
      const bad = (o: Partial<typeof ok>) => addFollowUp(db, inv.id, { ...ok, ...o }, kit.fiona.id);
      await expect(bad({ method: "SMOKE" })).rejects.toThrow(/how the customer was followed up/);
      await expect(bad({ note: "   " })).rejects.toThrow(/what was said/);
      await expect(bad({ note: "x".repeat(1001) })).rejects.toThrow(/under 1000 characters/);
      await expect(bad({ promisedDate: "2026-02-30" })).rejects.toThrow(/valid promised date/);
      await expect(bad({ nextFollowUpDate: "next week" })).rejects.toThrow(/valid next follow-up date/);
      await expect(bad({ nextFollowUpDate: addDays(today, -1) })).rejects.toThrow(/cannot be in the past/);
      await bad({ note: "x".repeat(1000), nextFollowUpDate: today }); // the longest note, for today: fine
      const draft = await startInvoiceDraft(db, (await kit.confirmedOrder()).id, "TAX", rita().id);
      await expect(addFollowUp(db, draft.id, ok, kit.fiona.id)).rejects.toThrow(/raise the invoice first/);
      const pf = await startInvoiceDraft(db, (await kit.confirmedOrder()).id, "PROFORMA", rita().id);
      await expect(addFollowUp(db, pf.id, ok, kit.fiona.id)).rejects.toThrow(/kept on a tax invoice/);
      const gone = await kit.raisedInvoice();
      await db.transaction((tx) => applyInvoiceCancel(tx, gone.id, "Wrong", rita().id));
      await expect(addFollowUp(db, gone.id, ok, kit.fiona.id)).rejects.toThrow(/was cancelled/);
      expect(await db.select().from(s.followUps).where(eq(s.followUps.invoiceId, gone.invoiceId))).toHaveLength(0); // its notes went with its older row
    });

    it("only people who record payments (invoicing.payments) can note one", async () => {
      const { addInvoiceFollowUpAction } = await import("@/lib/actions/invoicing");
      const inv = await kit.raisedInvoice();
      const input = { method: "CALL", note: "Called", promisedDate: "", nextFollowUpDate: "" };
      const may = new Set(DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes("invoicing.payments")).map((r) => r.name));
      expect(may.size).toBeGreaterThan(0);
      expect(may.size).toBeLessThan(DEFAULT_ROLES.length);
      for (const r of DEFAULT_ROLES) {
        current = userAs(r.name);
        const res = await addInvoiceFollowUpAction(inv.id, input);
        expect(res.ok, r.name).toBe(may.has(r.name));
      }
      current = null;
    });
  });

  describe("the outbox and the test reports", () => {
    it("a test report goes with the invoice only for someone who may open test reports as well; the invoice alone needs only Invoicing", async () => {
      const { queueInvoiceEmailAction } = await import("@/lib/actions/invoicing");
      const { getInvoicePage } = await import("@/lib/invoicing-docs-data");
      const inv = await kit.raisedInvoice();
      const rep = await db.transaction(async (tx) => {
        await tx.execute(sql`set local session_replication_role = replica`);
        const [p] = await tx.insert(s.projects).values({ leadId: crypto.randomUUID(), ref: `DEMO-P-${Math.random().toString(36).slice(2, 8)}`, status: "ACTIVE" }).returning({ id: s.projects.id });
        const [card] = await tx.insert(s.labJobCards).values({ projectId: p.id, cardDate: today }).returning({ id: s.labJobCards.id });
        const [r] = await tx.insert(s.labReports).values({ cardId: card.id, number: `DEMO-R-${Math.random().toString(36).slice(2, 7)}`, reportBase: "DEMO", sampleNo: 1, status: "ISSUED", content: {} as never }).returning({ id: s.labReports.id });
        await tx.update(s.invoiceDocs).set({ projectId: p.id }).where(eq(s.invoiceDocs.id, inv.id));
        return r.id;
      });
      const mail = { toEmail: "accounts@demo.example", subject: "Tax invoice and test report", body: "Please find the documents attached." };

      current = userWith(["invoicing.view", "invoicing.raise"], kit.fiona.id);
      const refused = await queueInvoiceEmailAction(inv.id, mail, [rep]);
      expect(refused.ok).toBe(false);
      expect(refused.ok ? "" : refused.message).toMatch(/not allowed|permission|access/i);
      expect((await getInvoicePage(inv.id))!.d.reports).toEqual([]); // the choice is not even offered
      const alone = await queueInvoiceEmailAction(inv.id, mail, []);
      expect(alone.ok ? "" : alone.message).toBe(""); // the invoice alone is fine

      current = userWith(["invoicing.view", "invoicing.raise", "lab.view"], kit.fiona.id);
      expect((await getInvoicePage(inv.id))!.d.reports.map((r) => r.id)).toEqual([rep]);
      expect((await queueInvoiceEmailAction(inv.id, mail, [rep])).ok).toBe(true);

      current = userWith(["invoicing.view", "lab.view"], kit.fiona.id); // may see both, but sends nothing
      expect((await queueInvoiceEmailAction(inv.id, mail, [])).ok).toBe(false);
      current = null;
    });
  });

  describe("the module switch on downloads, files and reminders", () => {
    it("the PDF downloads refuse in plain words while Invoicing is switched off, and work again when it is on", async () => {
      const inv = await kit.raisedInvoice();
      const { GET: invoicePdf } = await import("@/app/(app)/invoicing/invoices/[id]/pdf/route");
      const { GET: orderPdf } = await import("@/app/(app)/invoicing/sales-orders/[id]/pdf/route");
      const ask = (get: (r: Request, c: never) => Promise<Response>, id: string) => get(new Request("http://localhost/x/pdf"), { params: Promise.resolve({ id }) } as never);
      current = userAs("Accounts");
      const on = await ask(invoicePdf, inv.id);
      expect(on.status).toBe(200);
      expect(on.headers.get("content-type")).toBe("application/pdf");
      await switchOff(false);
      try {
        for (const [get, id] of [[invoicePdf as never, inv.id], [orderPdf as never, inv.orderId]] as [(r: Request, c: never) => Promise<Response>, string][]) {
          const off = await ask(get, id);
          expect(off.status).toBe(403);
          expect(((await off.json()) as { error: string }).error).toMatch(/switched off/);
        }
      } finally {
        await switchOff(true);
      }
      expect((await ask(orderPdf, inv.orderId)).status).toBe(200);
      current = null;
    });

    it("the logo, seal, signature and a customer's PO open through Invoicing only while it is on", async () => {
      const png = (await db.insert(s.files).values({ kind: "CRM", blobPath: "local/switch-seal.png", fileName: "switch-seal.png", size: 10, mime: "image/png" }).returning({ id: s.files.id }))[0].id;
      await saveInvoiceSettings(db, { ...(BASE_SETTINGS as never as Record<string, unknown>), sealFileId: png } as never);
      const accounts = userAs("Accounts");
      expect(await mayOpenFile(db, accounts, { id: png, kind: "CRM" })).toBe(true);
      await switchOff(false);
      try {
        expect(await mayOpenFile(db, accounts, { id: png, kind: "CRM" })).toBe(false);
      } finally {
        await switchOff(true);
      }
      expect(await mayOpenFile(db, accounts, { id: png, kind: "CRM" })).toBe(true);
      await saveInvoiceSettings(db, BASE_SETTINGS as never);
    });

    it("reminders are sent once for a late invoice, and none at all while the module is switched off", async () => {
      const inv = await kit.raisedInvoice({ daysAgo: 40, creditDays: 30 }); // 10 days late
      const now = new Date(`${today}T06:00:00Z`); // 11:30 in India
      const before = (await db.select().from(hrNotifications)).length;
      await switchOff(false);
      try {
        expect(await sendInvoiceReminders(db, now)).toEqual({ reminded: 0 });
      } finally {
        await switchOff(true);
      }
      expect((await db.select().from(hrNotifications)).length).toBe(before);
      expect((await sendInvoiceReminders(db, now)).reminded).toBeGreaterThan(0);
      expect((await db.select().from(hrNotifications)).length).toBeGreaterThan(before);
      expect(await history(inv.id)).toEqual(expect.arrayContaining([expect.stringContaining("reminder:")]));
    });
  });

  describe("rules the spec names, each with a test of its own", () => {
    it("two payments entered at the same moment cannot add up to more than the invoice: one is taken, the other is told what is left", async () => {
      const inv = await kit.raisedInvoice();
      const pay = (amount: string) => recordReceipt(db, inv.id, { amount, tds: "", paidOn: today, mode: "BANK", reference: "", notes: "" }, kit.fiona.id);
      const settled = await Promise.allSettled([pay("10000"), pay("10000")]);
      expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = settled.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(String(lost.reason)).toMatch(/6,994\.12|more than|left/);
      const paid = await db.select().from(s.payments).where(eq(s.payments.invoiceId, inv.invoiceId));
      expect(paid).toHaveLength(1);
      expect(Number(paid[0].amount)).toBe(10000);
    });

    it("a cancelled invoice leaves the balances and the ageing, and refuses a payment", async () => {
      const inv = await kit.raisedInvoice({ daysAgo: 40, creditDays: 30 });
      const { listDues } = await import("@/db/invoicing-pay-writer");
      expect((await listDues(db)).map((d) => d.docId)).toContain(inv.id);
      await db.transaction((tx) => applyInvoiceCancel(tx, inv.id, "Raised in error", rita().id));
      expect((await listDues(db)).map((d) => d.docId)).not.toContain(inv.id);
      await expect(recordReceipt(db, inv.id, { amount: "100", tds: "", paidOn: today, mode: "BANK", reference: "", notes: "" }, kit.fiona.id)).rejects.toThrow(/was cancelled/);
      expect(await db.select().from(s.invoices).where(eq(s.invoices.id, inv.invoiceId))).toHaveLength(0);
      expect(await getDoc(inv.id)).toMatchObject({ status: "CANCELLED", invoiceId: null });
    });

    it("making the customer for a company twice gives one customer, not two, and does not look at the Orders switch", async () => {
      const c = await createCompany(db, { name: "Demo Twice Customer Ltd", addressLine1: "Plot 3, Demo Estate", city: "Pune", stateCode: "27", pincode: "411019", gstRegistered: false });
      await db.update(s.settings).set({ disabledModules: ["orders", "invoicing"] }).where(eq(s.settings.id, 1));
      try {
        const [one, two] = [await db.transaction((tx) => ensureCustomerForCompany(tx, c.id)), await db.transaction((tx) => ensureCustomerForCompany(tx, c.id))];
        expect(two).toBe(one);
        expect((await db.select().from(s.customers).where(eq(s.customers.crmCompanyId, c.id))).length).toBe(1);
      } finally {
        await switchOff(true);
      }
    });

    it("a buyer with no GST number needs a state: the sales order cannot even start without one, and an invoice whose buyer lost it is refused with a plain notice", async () => {
      const nowhere = await createCompany(db, { name: "Demo Stateless Buyer", addressLine1: "Shop 7", city: "Pune", gstRegistered: false });
      await expect(kit.confirmedOrder(nowhere)).rejects.toThrow(/place of supply/);
      const c = await createCompany(db, { name: "Demo Unregistered Buyer Two", addressLine1: "Shop 8", city: "Pune", stateCode: "27", gstRegistered: false });
      const o = await kit.confirmedOrder(c);
      const draft = await startInvoiceDraft(db, o.id, "TAX", rita().id);
      const d = await getDoc(draft.id);
      await db.update(s.invoiceDocs).set({ billTo: { ...d.billTo, stateCode: "", stateName: "" } }).where(eq(s.invoiceDocs.id, draft.id));
      await expect(raiseInvoiceDoc(db, draft.id, rita().id)).rejects.toThrow(/needs the buyer's state/);
      await db.update(s.invoiceDocs).set({ billTo: d.billTo }).where(eq(s.invoiceDocs.id, draft.id));
      await raiseInvoiceDoc(db, draft.id, rita().id);
      expect(await getDoc(draft.id)).toMatchObject({ status: "RAISED", unregisteredBuyer: true });
    });
  });
});
