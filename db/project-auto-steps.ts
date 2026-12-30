/**
 * Project steps that tick themselves when the work behind them is done in another module: the vendor's purchase order, the work at the
 * vendor and the GRN (Purchase), the sales order, the invoice and the payment (Invoicing).
 *
 * - `syncProjectSteps` looks at the facts and brings the steps in line, so it is safe to call after any change and as often as needed.
 * - It only ever unticks a step it ticked itself (an invoice cancelled, a payment removed, a receipt reversed). A person's tick stays.
 * - A step its owner unticked is left to the owner: it is not ticked again by itself.
 * - Invoice waits until everything on the confirmed orders is billed, and Payment until all of that is paid, so a part invoice never closes a project.
 *
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { billedQtyByLine } from "./invoicing-doc-writer";
import { projectInvoicingFacts } from "./invoicing-read";
import { AUTO_DOER, completeStepsByKey, orderedStepsOf, untickAutoStep } from "./project-writer";
import { invoiceDocLines, invoiceDocs, projectEvents, projects, salesOrderLines, salesOrders, type Project } from "./schema";
import { purGrns, purOrders, purRequests } from "./schema-purchase";

type Fact = { ready: boolean; note: string };
const list = (nos: (string | null)[]) => nos.filter(Boolean).join(", ");

async function purchaseFacts(tx: Tx, p: Project): Promise<Record<string, Fact>> {
  const orders = await tx
    .select({ id: purOrders.id, no: purOrders.poNo, status: purOrders.status })
    .from(purOrders)
    .innerJoin(purRequests, eq(purRequests.id, purOrders.requestId))
    .where(or(eq(purRequests.projectId, p.id), eq(purRequests.leadId, p.leadId)))
    .orderBy(asc(purOrders.createdAt));
  const placed = orders.filter((o) => o.status === "APPROVED" || o.status === "CLOSED");
  const waiting = orders.some((o) => o.status === "DRAFT" || o.status === "ASKED");
  const grns = placed.length
    ? await tx.select({ no: purGrns.grnNo }).from(purGrns).where(and(inArray(purGrns.orderId, placed.map((o) => o.id)), inArray(purGrns.status, ["ACCEPTED", "REVERSAL_ASKED"]))).orderBy(asc(purGrns.createdAt))
    : [];
  const ordered = placed.length > 0 && !waiting;
  const received = ordered && grns.length > 0 && placed.every((o) => o.status === "CLOSED");
  const grnNote = `Goods receipt ${list(grns.map((g) => g.no))} accepted.`;
  return {
    os_vendor_po: { ready: ordered, note: `Purchase order ${list(placed.map((o) => o.no))} approved.` },
    os_work_at_vendor: { ready: received, note: grnNote },
    os_grn: { ready: received, note: grnNote },
  };
}

async function invoicingFacts(tx: Tx, p: Project): Promise<Record<string, Fact>> {
  const f = await projectInvoicingFacts(tx, p.id, p.quotationId);
  const confirmed = f.orders.filter((o) => o.status === "CONFIRMED");
  let billed = confirmed.length > 0;
  for (const o of confirmed) {
    const lines = await tx.select({ id: salesOrderLines.id, qty: salesOrderLines.qty }).from(salesOrderLines).where(eq(salesOrderLines.salesOrderId, o.id));
    const done = await billedQtyByLine(tx, o.id);
    if (lines.some((l) => Number(l.qty) - (done.get(l.id) ?? 0) > 0.0005)) billed = false;
  }
  const raised = f.docs.filter((d) => d.kind === "TAX" && d.status === "RAISED");
  return {
    sales_order: { ready: confirmed.length > 0, note: `Sales order ${list(confirmed.map((o) => o.number))} confirmed.` },
    invoice: { ready: billed, note: `Tax invoice ${list(raised.map((d) => d.number))} raised for the whole order.` },
    payment_followup: { ready: billed && raised.length > 0 && f.owedPaise <= 0, note: "Every invoice is paid in full." },
  };
}

/** The steps whose owner unticked them, with no tick by a person since: the ERP leaves those alone. */
async function leftToOwner(tx: Tx, projectId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ kind: projectEvents.kind, by: projectEvents.byUserId, name: projectEvents.byName, data: projectEvents.data })
    .from(projectEvents)
    .where(and(eq(projectEvents.projectId, projectId), inArray(projectEvents.kind, ["STEP_DONE", "STEP_UNTICKED"])))
    .orderBy(asc(projectEvents.id));
  const out = new Set<string>();
  for (const r of rows) {
    const stage = typeof r.data?.stageId === "string" ? r.data.stageId : null;
    if (!stage) continue;
    if (r.kind === "STEP_UNTICKED" && r.name !== AUTO_DOER.name) out.add(stage);
    else out.delete(stage);
  }
  return out;
}

export async function syncProjectSteps(tx: Tx, projectId: string): Promise<void> {
  const [p] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
  if (!p || (p.status !== "ACTIVE" && p.status !== "CLOSED")) return;
  const facts: Record<string, Fact> = { ...(p.isOutsourced ? await purchaseFacts(tx, p) : {}), ...(await invoicingFacts(tx, p)) };
  const steps = (await orderedStepsOf(tx, p)).filter((s) => s.key && facts[s.key]);
  const owners = await leftToOwner(tx, projectId);
  for (const s of steps) {
    const f = facts[s.key!];
    const byItself = s.status === "DONE" && !s.step?.doneBy && s.step?.doneByName === AUTO_DOER.name;
    if (f.ready && s.status !== "DONE" && !owners.has(s.stageId)) await completeStepsByKey(tx, projectId, [s.key!], AUTO_DOER, f.note);
    else if (!f.ready && byItself) await untickAutoStep(tx, projectId, s);
  }
}

const each = async (tx: Tx, ids: Iterable<string>) => {
  for (const id of [...new Set(ids)].sort()) await syncProjectSteps(tx, id);
};

/** After a purchase order or its goods receipt changed. */
export async function syncStepsOfPurchaseOrder(tx: Tx, orderId: string | null): Promise<void> {
  if (!orderId) return;
  const [o] = await tx.select({ projectId: purRequests.projectId, leadId: purRequests.leadId }).from(purOrders).innerJoin(purRequests, eq(purRequests.id, purOrders.requestId)).where(eq(purOrders.id, orderId));
  if (!o || (!o.projectId && !o.leadId)) return;
  const rows = await tx.select({ id: projects.id }).from(projects).where(or(...(o.projectId ? [eq(projects.id, o.projectId)] : []), ...(o.leadId ? [eq(projects.leadId, o.leadId)] : [])));
  await each(tx, rows.map((r) => r.id));
}

async function projectsOfSalesOrders(tx: DB | Tx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const orders = await tx.select({ projectId: salesOrders.projectId, quotationId: salesOrders.quotationId }).from(salesOrders).where(inArray(salesOrders.id, ids));
  const direct = orders.flatMap((o) => (o.projectId ? [o.projectId] : []));
  const quotes = orders.flatMap((o) => (o.quotationId ? [o.quotationId] : []));
  const byQuote = quotes.length ? await tx.select({ id: projects.id }).from(projects).where(inArray(projects.quotationId, quotes)) : [];
  return [...direct, ...byQuote.map((r) => r.id)];
}

/** After a sales order was confirmed or cancelled. */
export async function syncStepsOfSalesOrder(tx: Tx, salesOrderId: string): Promise<void> {
  await each(tx, await projectsOfSalesOrders(tx, [salesOrderId]));
}

/** After an invoice, a note on it, or a payment changed. An invoice can take lines from other orders of the same PO, so those count too. */
export async function syncStepsOfInvoice(tx: Tx, docId: string): Promise<void> {
  const [d] = await tx.select({ projectId: invoiceDocs.projectId, salesOrderId: invoiceDocs.salesOrderId }).from(invoiceDocs).where(eq(invoiceDocs.id, docId));
  if (!d) return;
  const lines = await tx.selectDistinct({ id: salesOrderLines.salesOrderId }).from(invoiceDocLines).innerJoin(salesOrderLines, eq(salesOrderLines.id, invoiceDocLines.salesOrderLineId)).where(eq(invoiceDocLines.docId, docId));
  const orders = [...new Set([...(d.salesOrderId ? [d.salesOrderId] : []), ...lines.map((l) => l.id)])];
  await each(tx, [...(d.projectId ? [d.projectId] : []), ...(await projectsOfSalesOrders(tx, orders))]);
}
