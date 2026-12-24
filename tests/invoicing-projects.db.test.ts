/**
 * Invoicing and the Projects board (Module 7, stage 3): what Invoicing knows about a project (its sales orders, invoices and what is
 * still owed), and the three steps it can help to tick (Sales Order, Invoice, Payment Follow-up). A step is only ticked on a person's
 * press, only when the work behind it is really done, and by the step's own owner, exactly like the board's "Mark done".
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
import { raiseInvoiceDoc, startInvoiceDraft } from "@/db/invoicing-doc-writer";
import { projectInvoicingFacts } from "@/db/invoicing-read";
import { recordReceipt } from "@/db/invoicing-pay-writer";
import { confirmSalesOrder, startSalesOrder } from "@/db/invoicing-so-writer";
import { markInvoicingStep } from "@/db/invoicing-step-writer";
import { createLead } from "@/db/lead-writer";
import { openProject, orderedStepsOf } from "@/db/project-writer";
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

  it("a draft sales order is not enough; a confirmed one makes Sales Order ready, and only the step's owner (Level 3) can tick it", async () => {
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

  it("a draft invoice does not count; once the tax invoice is raised Invoice is ready, and its owners (Level 3 and Level 11) tick it, nobody else (issue #107)", async () => {
    const draft = await startInvoiceDraft(db, orderId, "TAX", kit.rita.id);
    docId = draft.id;
    expect((await facts()).taxRaised).toBe(0);
    await expect(tick("invoice", kit.rita.id)).rejects.toThrow(/No tax invoice has been raised/);
    await raiseInvoiceDoc(db, docId, kit.rita.id);
    const f = await facts();
    expect(f.taxRaised).toBe(1);
    expect(f.owedPaise).toBe(1_699_412);
    expect(f.docs.map((d) => d.kind)).toEqual(["TAX"]);
    await expect(tick("invoice", kit.hod.id)).rejects.toThrow(/belongs to someone else/); // a HOD is neither Level 3 nor Level 11
    await tick("invoice", kit.fiona.id); // Finance (Level 11) owns the Invoice step together with Level 3
    expect((await step("invoice")).status).toBe("DONE");
  });

  it("Payment Follow-up stays refused while anything is owed, and is ready (for Finance) once the invoice is paid in full", async () => {
    await expect(tick("payment_followup", kit.fiona.id)).rejects.toThrow(/Something is still owed/);
    await recordReceipt(db, docId, { amount: "10000", tds: "", paidOn: today, mode: "BANK", reference: "UTR-DEMO-1", notes: "" }, kit.fiona.id);
    expect((await facts()).owedPaise).toBe(699_412);
    await expect(tick("payment_followup", kit.fiona.id)).rejects.toThrow(/Something is still owed/);
    await recordReceipt(db, docId, { amount: "6994.12", tds: "", paidOn: today, mode: "BANK", reference: "UTR-DEMO-2", notes: "" }, kit.fiona.id);
    expect((await facts()).owedPaise).toBe(0);
    expect(stepReadiness("payment_followup", await facts()).ready).toBe(true);
    await expect(tick("payment_followup", kit.rita.id)).rejects.toThrow(/belongs to someone else/); // the step belongs to Finance (Level 11)
    await tick("payment_followup", kit.fiona.id);
    expect((await step("payment_followup")).status).toBe("DONE");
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
