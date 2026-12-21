/**
 * The test report's Invoice No. (Issue #52 follow-up): the tax invoices raised for the job, found through the project. Run it on its OWN
 * test database (database tests drop and rebuild the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invno npx vitest run --project db tests/lab-report-invoice-no.db.test.ts
 *
 * - only raised TAX invoices: not proformas, credit or debit notes, not cancelled ones, not drafts;
 * - an invoice that names the project, or one made on a sales order of the project or of its quotation, counts; another project's does not;
 * - several are listed oldest first, each once; none gives an empty list (the report prints "-").
 */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { taxInvoiceNumbersOf } from "@/db/invoicing-read";
import * as s from "@/db/schema";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

const party = { name: "Demo customer" } as never;
let projectA = "";
let projectB = "";
let projectNone = "";
let quotationA = "";
let orderOfA = "";
let orderOfQuotation = "";
const company = crypto.randomUUID();

async function doc(over: { kind?: string; status?: string; number?: string | null; projectId?: string | null; salesOrderId?: string | null; raisedAt?: string }) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.insert(s.invoiceDocs).values({
    kind: over.kind ?? "TAX",
    status: over.status ?? "RAISED",
    number: over.number === undefined ? null : over.number,
    docDate: "2026-12-10",
    projectId: over.projectId ?? null,
    salesOrderId: over.salesOrderId ?? null,
    companyId: company,
    deptCode: "ENV",
    billTo: party,
    shipTo: party,
    raisedAt: over.raisedAt ? new Date(over.raisedAt) : null,
    });
  });
}

describe.skipIf(skip)("Test report: the Invoice No. comes from Invoicing", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`); // the made-up rows need no customer, quotation or lead behind them
      await tx.execute(sql`TRUNCATE invoice_docs, sales_orders CASCADE`);
      quotationA = crypto.randomUUID();
      const proj = async (ref: string, quotationId: string | null) => (await tx.insert(s.projects).values({ leadId: crypto.randomUUID(), ref, status: "ACTIVE", quotationId }).returning({ id: s.projects.id }))[0].id;
      projectA = await proj("DEMO-IV-A", quotationA);
      projectB = await proj("DEMO-IV-B", null);
      projectNone = await proj("DEMO-IV-NONE", null);
      const order = async (projectId: string | null, quotationId: string) =>
        (await tx.insert(s.salesOrders).values({ status: "CONFIRMED", number: `DEMO-SO-${Math.random().toString(36).slice(2, 6)}`, soDate: "2026-12-01", quotationId, projectId, companyId: company, deptCode: "ENV", billTo: party, shipTo: party }).returning({ id: s.salesOrders.id }))[0].id;
      orderOfA = await order(projectA, crypto.randomUUID());
      orderOfQuotation = await order(null, quotationA); // made from the project's quotation, before the project was attached
    });
    // Project A: the second invoice (by the project) is raised before the first (by a sales order), to check the order is by raising date.
    await doc({ number: "DEMO/INV/0002", projectId: projectA, raisedAt: "2026-12-12T10:00:00Z" });
    await doc({ number: "DEMO/INV/0001", salesOrderId: orderOfA, raisedAt: "2026-12-11T10:00:00Z" });
    await doc({ number: "DEMO/INV/0003", salesOrderId: orderOfQuotation, raisedAt: "2026-12-13T10:00:00Z" });
    // Never printed: proforma, credit note, debit note, cancelled, draft.
    await doc({ kind: "PROFORMA", number: "DEMO/PRO/0001", projectId: projectA, raisedAt: "2026-12-09T10:00:00Z" });
    await doc({ kind: "CREDIT", number: "DEMO/CN/0001", projectId: projectA, raisedAt: "2026-12-14T10:00:00Z" });
    await doc({ kind: "DEBIT", number: "DEMO/DN/0001", projectId: projectA, raisedAt: "2026-12-14T11:00:00Z" });
    await doc({ status: "CANCELLED", number: "DEMO/INV/0009", projectId: projectA, raisedAt: "2026-12-08T10:00:00Z" });
    await doc({ status: "DRAFT", number: null, projectId: projectA });
    // Another job's invoice.
    await doc({ number: "DEMO/INV/0050", projectId: projectB, raisedAt: "2026-12-15T10:00:00Z" });
  }, 240_000);
  afterAll(() => pool.end());

  it("lists the raised tax invoices of the job, oldest first, (one list, three invoices found three ways: by the project, by its sales order, by its quotation's sales order); nothing else", async () => {
    expect(await taxInvoiceNumbersOf(db, projectA, quotationA)).toEqual(["DEMO/INV/0001", "DEMO/INV/0002", "DEMO/INV/0003"]);
  });

  it("without the project's quotation it finds the invoices that name the project or its own sales orders (not the one on an order made from the quotation alone)", async () => {
    expect(await taxInvoiceNumbersOf(db, projectA, null)).toEqual(["DEMO/INV/0001", "DEMO/INV/0002"]);
  });

  it("another job's invoice is its own, and a job with none gives an empty list (the report prints a dash)", async () => {
    expect(await taxInvoiceNumbersOf(db, projectB, null)).toEqual(["DEMO/INV/0050"]);
    expect(await taxInvoiceNumbersOf(db, projectNone, null)).toEqual([]);
  });

  it("a cancelled invoice drops out and its replacement takes its place", async () => {
    await db.update(s.invoiceDocs).set({ status: "CANCELLED" }).where(sql`${s.invoiceDocs.number} = 'DEMO/INV/0002'`);
    await doc({ number: "DEMO/INV/0004", projectId: projectA, raisedAt: "2026-12-16T10:00:00Z" });
    expect(await taxInvoiceNumbersOf(db, projectA, quotationA)).toEqual(["DEMO/INV/0001", "DEMO/INV/0003", "DEMO/INV/0004"]);
  });
});
