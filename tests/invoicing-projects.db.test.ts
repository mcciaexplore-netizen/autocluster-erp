/**
 * Invoicing and the Projects board (Module 7, stage 3): what Invoicing knows about a project (its sales orders, invoices and what is
 * still owed), and the three steps that tick themselves once the whole order is confirmed, billed and paid (Sales Order, Invoice, Payment
 * Follow-up). The step's owner can untick one, and then ticks it by hand: only when the work is really done, and nobody but the owner.
 *
 * Runs on a private local database: set TEST_DATABASE_URL (and DATABASE_URL, DATABASE_URL_UNPOOLED) to a scratch database, never the shared one.
 * Everything is made up ("Demo ..." names, phone numbers in the 90001 block, .example emails).
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import "@/db/flow-hooks";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import { applyInvoiceCancel, raiseInvoiceDoc, startInvoiceDraft } from "@/db/invoicing-doc-writer";
import { projectInvoicingFacts } from "@/db/invoicing-read";
import { recordReceipt, removeReceipt } from "@/db/invoicing-pay-writer";
import { confirmSalesOrder, startSalesOrder } from "@/db/invoicing-so-writer";
import { markInvoicingStep } from "@/db/invoicing-step-writer";
import { createLead } from "@/db/lead-writer";
import { holdProject, openProject, orderedStepsOf, resumeProject, untickStep } from "@/db/project-writer";
import * as s from "@/db/schema";
import { stepReadiness } from "@/lib/invoicing/steps";
import { makeKit, today } from "./invoicing-fixtures";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

describe.skipIf(skip)("Invoicing on the Projects board (database)", () => {
  let kit: Awaited<ReturnType<typeof makeKit>>;
  let projectId = "";
  let quotationId = "";
  let orderId = "";
  let docId = "";

  const step = async (key: string) => {
    const [p] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
    return (await orderedStepsOf(db, p)).find((x) => x.key === key)!;
  };
  const facts = () => projectInvoicingFacts(db, projectId, quotationId || null);
  const automatic = async (key: string) => {
    const x = await step(key);
    return x.status === "DONE" && x.step?.doneBy === null && x.step.doneByName === "Automatic";
  };
  const untick = async (key: string, who: string) => untickStep(db, projectId, (await step(key)).stageId, who, "Checking this once more.");
  const events = () => db.select().from(s.projectEvents).where(eq(s.projectEvents.projectId, projectId)).orderBy(s.projectEvents.id);
  const tick = (key: string, who: string) => markInvoicingStep(db, projectId, key, who, "");

  beforeAll(async () => {
    kit = await makeKit(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    const lead = await createLead(db, { title: "Demo salt spray job", companyId: kit.company.id, companyName: kit.company.name, contactName: "Asha Demo", phone: "9000100001", email: "asha@invoicing-steps.example", deptCodes: ["ENV"] });
    await db.update(s.leads).set({ confirmedAt: new Date(), confirmationKind: "EMAIL", confirmationNote: "Email accepting the quotation" }).where(eq(s.leads.id, lead.id));
    projectId = (await openProject(db, lead.id, kit.rita.id)).id;
  }, 240_000);
  afterAll(() => pool.end());

  it("knows nothing about a project that has no sales order yet, and refuses to tick any of the three steps", async () => {
    expect(await facts()).toMatchObject({ orders: [], docs: [], confirmedOrders: 0, taxRaised: 0, owedPaise: 0 });
    expect((await step("sales_order")).status).toBe("PENDING");
    for (const key of ["sales_order", "invoice", "payment_followup"]) {
      await expect(tick(key, kit.rita.id)).rejects.toThrow(/cannot be ticked yet/);
      expect((await step(key)).status).not.toBe("DONE");
    }
  });

  it("refuses a step that is not one of the three, and a project that does not exist", async () => {
    await expect(markInvoicingStep(db, projectId, "material_in", kit.rita.id)).rejects.toThrow(/not one that Invoicing can tick/);
    await expect(markInvoicingStep(db, projectId, "toString", kit.rita.id)).rejects.toThrow(/not one that Invoicing can tick/);
    await expect(markInvoicingStep(db, "00000000-0000-4000-8000-000000000000", "invoice", kit.rita.id)).rejects.toThrow(/could not be found/);
  });

  it("a draft sales order is not enough; a confirmed one ticks Sales Order by itself, and only the step's owner (Level 3) can untick it and tick it again", async () => {
    const q = await kit.acceptedQuotation();
    quotationId = q.id;
    await db.update(s.projects).set({ quotationId }).where(eq(s.projects.id, projectId));
    const made = await startSalesOrder(db, q.id, kit.rita.id);
    orderId = made.id;
    const draft = await facts();
    expect(draft.orders).toHaveLength(1);
    expect(draft.confirmedOrders).toBe(0);
    await expect(tick("sales_order", kit.rita.id)).rejects.toThrow(/No sales order has been confirmed/);
    await confirmSalesOrder(db, orderId, kit.rita.id);
    expect(stepReadiness("sales_order", await facts()).ready).toBe(true);
    expect(await automatic("sales_order")).toBe(true);
    expect((await events()).at(-1)).toMatchObject({ kind: "STEP_DONE", byUserId: null, byName: "Automatic", summary: expect.stringMatching(/^Sales Order was ticked automatically\. Sales order .+ confirmed\.$/) });
    await expect(untick("sales_order", kit.fiona.id)).rejects.toThrow(/belongs to someone else/);
    await untick("sales_order", kit.rita.id);
    expect((await events()).at(-1)).toMatchObject({ kind: "STEP_UNTICKED", byName: kit.rita.name, reason: "Checking this once more." });
    await expect(tick("sales_order", kit.fiona.id)).rejects.toThrow(/belongs to someone else/); // Finance does not own the Sales Order step
    expect((await step("sales_order")).status).not.toBe("DONE");
    await tick("sales_order", kit.rita.id);
    const done = await step("sales_order");
    expect(done.status).toBe("DONE");
    expect(done.step?.doneBy).toBe(kit.rita.id);
    await expect(tick("sales_order", kit.rita.id)).rejects.toThrow(/already done/);
  });

  it("the timeline of the project says who ticked the step", async () => {
    const events = await db.select().from(s.projectEvents).where(eq(s.projectEvents.projectId, projectId));
    expect(events.some((e) => e.kind === "STEP_DONE" && /Sales Order/i.test(e.summary) && e.byName === kit.rita.name)).toBe(true);
  });

  it("a draft invoice does not count; once the tax invoice is raised Invoice ticks itself; its owners (Level 3 and Level 11) untick and tick it, nobody else (issue #107)", async () => {
    const draft = await startInvoiceDraft(db, orderId, "TAX", kit.rita.id);
    docId = draft.id;
    expect((await facts()).taxRaised).toBe(0);
    await expect(tick("invoice", kit.rita.id)).rejects.toThrow(/No tax invoice has been raised/);
    await raiseInvoiceDoc(db, docId, kit.rita.id);
    const f = await facts();
    expect(f.taxRaised).toBe(1);
    expect(f.owedPaise).toBe(1_699_412);
    expect(f.docs.map((d) => d.kind)).toEqual(["TAX"]);
    expect(await automatic("invoice")).toBe(true);
    expect((await step("sales_order")).step?.doneBy).toBe(kit.rita.id); // a person's tick is left alone
    await untick("invoice", kit.rita.id);
    await expect(tick("invoice", kit.hod.id)).rejects.toThrow(/belongs to someone else/); // a HOD is neither Level 3 nor Level 11
    await tick("invoice", kit.fiona.id); // Finance (Level 11) owns the Invoice step together with Level 3
    expect((await step("invoice")).status).toBe("DONE");
  });

  it("Payment Follow-up stays refused while anything is owed, and ticks itself once the invoice is paid in full; a removed payment takes the tick away again", async () => {
    await expect(tick("payment_followup", kit.fiona.id)).rejects.toThrow(/Something is still owed/);
    await recordReceipt(db, docId, { amount: "10000", tds: "", paidOn: today, mode: "BANK", reference: "UTR-DEMO-1", notes: "" }, kit.fiona.id);
    expect((await facts()).owedPaise).toBe(699_412);
    await expect(tick("payment_followup", kit.fiona.id)).rejects.toThrow(/Something is still owed/);
    await recordReceipt(db, docId, { amount: "6994.12", tds: "", paidOn: today, mode: "BANK", reference: "UTR-DEMO-2", notes: "" }, kit.fiona.id);
    expect((await facts()).owedPaise).toBe(0);
    expect(stepReadiness("payment_followup", await facts()).ready).toBe(true);
    expect(await automatic("payment_followup")).toBe(true);
    const [last] = await db.select().from(s.payments).where(eq(s.payments.reference, "UTR-DEMO-2"));
    await removeReceipt(db, last.id, "Entered on the wrong invoice.", kit.fiona.id);
    expect((await step("payment_followup")).status).toBe("PENDING");
    expect((await events()).at(-1)).toMatchObject({ kind: "STEP_UNTICKED", byName: "Automatic", summary: expect.stringContaining("no longer complete") });
    await recordReceipt(db, docId, { amount: "6994.12", tds: "", paidOn: today, mode: "BANK", reference: "UTR-DEMO-3", notes: "" }, kit.fiona.id);
    expect(await automatic("payment_followup")).toBe(true);
    await untick("payment_followup", kit.fiona.id);
    await expect(tick("payment_followup", kit.rita.id)).rejects.toThrow(/belongs to someone else/); // the step belongs to Finance (Level 11)
    await tick("payment_followup", kit.fiona.id);
    expect((await step("payment_followup")).status).toBe("DONE");
  });

  it("a part invoice ticks nothing: Invoice waits for the whole order and Payment for all of it; a step the owner unticked is left alone; a cancelled invoice opens both", async () => {
    const before = { projectId, quotationId };
    try {
      const lead = await createLead(db, { title: "Demo part billing job", companyId: kit.company.id, companyName: kit.company.name, contactName: "Asha Demo", phone: "9000100002", email: "part@invoicing-steps.example", deptCodes: ["ENV"] });
      await db.update(s.leads).set({ confirmedAt: new Date(), confirmationKind: "EMAIL", confirmationNote: "Email" }).where(eq(s.leads.id, lead.id));
      projectId = (await openProject(db, lead.id, kit.rita.id)).id;
      const q = await kit.acceptedQuotation();
      quotationId = q.id;
      await db.update(s.projects).set({ quotationId }).where(eq(s.projects.id, projectId));
      const so = await startSalesOrder(db, q.id, kit.rita.id);
      await holdProject(db, projectId, kit.rita.id, "The customer asked to wait.");
      await confirmSalesOrder(db, so.id, kit.rita.id);
      expect((await step("sales_order")).status).toBe("PENDING"); // on hold: nothing moves
      await resumeProject(db, projectId, kit.rita.id, "The customer is ready.");
      expect(await automatic("sales_order")).toBe(true); // caught up
      const part = await startInvoiceDraft(db, so.id, "TAX", kit.rita.id);
      const [line] = await db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, part.id)).orderBy(s.invoiceDocLines.lineNo);
      await db.update(s.invoiceDocLines).set({ qty: "1" }).where(eq(s.invoiceDocLines.id, line.id));
      await raiseInvoiceDoc(db, part.id, kit.rita.id);
      const pay = async (ref: string) => recordReceipt(db, ref === "PART" ? part.id : rest.id, { amount: ((await facts()).owedPaise / 100).toFixed(2), tds: "", paidOn: today, mode: "BANK", reference: `UTR-${ref}`, notes: "" }, kit.fiona.id);
      let rest = { id: "" };
      await pay("PART");
      expect((await facts()).owedPaise).toBe(0);
      expect([(await step("invoice")).status, (await step("payment_followup")).status]).toEqual(["PENDING", "PENDING"]);
      rest = await startInvoiceDraft(db, so.id, "TAX", kit.rita.id);
      await raiseInvoiceDoc(db, rest.id, kit.rita.id);
      expect([await automatic("invoice"), (await step("payment_followup")).status]).toEqual([true, "PENDING"]);
      await untick("invoice", kit.rita.id);
      await pay("REST");
      expect([(await step("invoice")).status, await automatic("payment_followup")]).toEqual(["PENDING", true]); // the owner's untick stands
      await db.transaction(async (tx) => {
        await tx.delete(s.payments).where(eq(s.payments.reference, "UTR-REST"));
        await applyInvoiceCancel(tx, rest.id, "Made out to the wrong plant.", kit.rita.id);
      });
      expect([(await step("invoice")).status, (await step("payment_followup")).status]).toEqual(["PENDING", "PENDING"]);
    } finally {
      ({ projectId, quotationId } = before);
    }
  });

  it("the HSN / SAC code fills in by itself: the quotation's own, else the usual one in Settings; an invoice without one is refused, never filled with the usual code", async () => {
    await db.update(s.settings).set({ quoteSacCode: "998399" }).where(eq(s.settings.id, 1));
    try {
      const codes = async (id: string) => [...new Set((await db.select().from(s.salesOrderLines).where(eq(s.salesOrderLines.salesOrderId, id))).map((l) => l.hsnSac))];
      const own = await kit.acceptedQuotation();
      expect(await codes((await startSalesOrder(db, own.id, kit.rita.id)).id)).toEqual(["998346"]);
      const none = await kit.acceptedQuotation();
      await db.update(s.quotations).set({ sacCode: "" }).where(eq(s.quotations.id, none.id));
      const so = await startSalesOrder(db, none.id, kit.rita.id);
      expect(await codes(so.id)).toEqual(["998399"]);
      await confirmSalesOrder(db, so.id, kit.rita.id);
      await db.update(s.salesOrderLines).set({ hsnSac: "" }).where(eq(s.salesOrderLines.salesOrderId, so.id));
      const inv = await startInvoiceDraft(db, so.id, "TAX", kit.rita.id);
      expect([...new Set((await db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, inv.id))).map((l) => l.hsnSac))]).toEqual([""]);
      await expect(raiseInvoiceDoc(db, inv.id, kit.rita.id)).rejects.toThrow(/HSN\/SAC code needed/);
      await db.update(s.invoiceDocLines).set({ hsnSac: "998399" }).where(eq(s.invoiceDocLines.docId, inv.id));
      await expect(raiseInvoiceDoc(db, inv.id, kit.rita.id)).resolves.toMatchObject({ number: expect.any(String) });
    } finally {
      await db.update(s.settings).set({ quoteSacCode: "" }).where(eq(s.settings.id, 1));
    }
  });

  it("a project that is on hold refuses the tick like the board does", async () => {
    const [p] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
    await db.update(s.projects).set({ status: "ON_HOLD" }).where(eq(s.projects.id, projectId));
    try {
      await expect(tick("invoice", kit.rita.id)).rejects.toThrow(/on hold|already done/);
    } finally {
      await db.update(s.projects).set({ status: p.status }).where(eq(s.projects.id, projectId));
    }
  });
});
