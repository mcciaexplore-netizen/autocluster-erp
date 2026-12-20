/**
 * Which sales orders one invoice may bill. An invoice starts from one sales order (its main order); while it is a draft it can also take
 * lines from other CONFIRMED sales orders of the same company and department that came on the SAME customer PO, for example two accepted
 * quotations that the customer ordered under one PO number. How much of each sales order line is billed is always counted by the sales
 * order line, never by which invoice happens to be the main one. Kept free of Next.js imports.
 */
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { invoiceDocLines, invoiceDocs, quotations, salesOrderLines, salesOrders } from "./schema";

/** The condition "this document is on that sales order": it started from it, or one of its lines is a line of that order. */
export const docOnOrder = (soId: string) =>
  or(
    eq(invoiceDocs.salesOrderId, soId),
    sql`exists (select 1 from invoice_doc_lines l join sales_order_lines sl on sl.id = l.sales_order_line_id where l.doc_id = ${invoiceDocs.id} and sl.sales_order_id = ${soId})`,
  )!;

/** The same, for several orders at once. */
export const docOnAnyOrder = (soIds: string[]) =>
  or(
    inArray(invoiceDocs.salesOrderId, soIds),
    sql`exists (select 1 from invoice_doc_lines l join sales_order_lines sl on sl.id = l.sales_order_line_id where l.doc_id = ${invoiceDocs.id} and sl.sales_order_id in (${sql.join(soIds.map((i) => sql`${i}`), sql`, `)}))`,
  )!;

/** A PO number as it is compared: without the case of the letters and without extra spaces. */
export const poKey = (n: string | null | undefined) => (n ?? "").replace(/\s+/g, " ").trim().toLowerCase();

interface OrderFacts {
  id: string;
  number: string | null;
  status: string;
  companyId: string;
  deptCode: string;
  poNumber: string;
}

/** Why `other` cannot go on an invoice that started from `main`, in plain words; null when it can. */
export function sameOrderGroupProblem(main: OrderFacts, other: OrderFacts): string | null {
  const name = `Sales order ${other.number ?? ""}`.trim();
  if (other.status !== "CONFIRMED") return `${name} is not confirmed, so it cannot be billed.`;
  if (other.companyId !== main.companyId) return `${name} is for another company.`;
  if (other.deptCode !== main.deptCode) return `${name} is for another department. An invoice has one department, because the invoice number counts for each department.`;
  if (!poKey(main.poNumber)) return `The sales order this invoice started from has no PO number, so no other sales order can be put on it. Record the PO on that sales order first.`;
  if (poKey(other.poNumber) !== poKey(main.poNumber)) return `${name} is not on the same PO (${main.poNumber}) as the invoice.`;
  return null;
}

const factsOf = {
  id: salesOrders.id,
  number: salesOrders.number,
  status: salesOrders.status,
  companyId: salesOrders.companyId,
  deptCode: salesOrders.deptCode,
  poNumber: salesOrders.poNumber,
};

/** Locks the sales orders (always in the same order) so two invoices cannot both bill what is left on one line. Returns them. */
export async function lockOrders(tx: Tx, ids: string[]): Promise<OrderFacts[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  return tx.select(factsOf).from(salesOrders).where(inArray(salesOrders.id, unique)).orderBy(asc(salesOrders.id)).for("update");
}

/**
 * Checks the sales order lines an invoice points to: each belongs to its main order or to an order that may share the invoice. Returns the
 * orders involved, or the first problem (naming the line).
 */
export async function orderScope(tx: DB | Tx, doc: { salesOrderId: string | null }, soLineIds: (string | null)[]): Promise<{ ok: true; orderIds: string[] } | { ok: false; message: string }> {
  const ids = [...new Set(soLineIds.filter((x): x is string => !!x))];
  if (!ids.length) return { ok: true, orderIds: doc.salesOrderId ? [doc.salesOrderId] : [] };
  const found = await tx.select({ id: salesOrderLines.id, soId: salesOrderLines.salesOrderId }).from(salesOrderLines).where(inArray(salesOrderLines.id, ids));
  const soOf = new Map(found.map((f) => [f.id, f.soId]));
  const orderIds = [...new Set([...(doc.salesOrderId ? [doc.salesOrderId] : []), ...found.map((f) => f.soId)])];
  const facts = new Map((await tx.select(factsOf).from(salesOrders).where(inArray(salesOrders.id, orderIds))).map((f) => [f.id, f]));
  const main = doc.salesOrderId ? facts.get(doc.salesOrderId) : undefined;
  for (let i = 0; i < soLineIds.length; i++) {
    const lineId = soLineIds[i];
    if (!lineId) continue;
    const so = soOf.get(lineId);
    if (!so) return { ok: false, message: `Line ${i + 1}: the sales order line it came from could not be found.` };
    if (so === doc.salesOrderId) continue;
    const other = facts.get(so);
    if (!main || !other) return { ok: false, message: `Line ${i + 1}: this line is from a sales order that does not belong on this invoice.` };
    const problem = sameOrderGroupProblem(main, other);
    if (problem) return { ok: false, message: `Line ${i + 1}: ${problem}` };
  }
  return { ok: true, orderIds };
}

export interface AddableOrder {
  id: string;
  number: string;
  quotationNo: string;
  /** How many of its lines still have something left to bill. */
  linesLeft: number;
}

/** The orders a draft invoice could still take lines from: same company, department and PO as its main order, not already on it, with something left. */
export async function addableOrders(tx: DB | Tx, doc: { id: string; salesOrderId: string | null }): Promise<AddableOrder[]> {
  if (!doc.salesOrderId) return [];
  const [main] = await tx.select(factsOf).from(salesOrders).where(eq(salesOrders.id, doc.salesOrderId));
  if (!main || !poKey(main.poNumber)) return [];
  const rows = await tx
    .select({ ...factsOf, quotationNo: quotations.quoteNo })
    .from(salesOrders)
    .innerJoin(quotations, eq(quotations.id, salesOrders.quotationId))
    .where(and(eq(salesOrders.status, "CONFIRMED"), eq(salesOrders.companyId, main.companyId), eq(salesOrders.deptCode, main.deptCode)))
    .orderBy(asc(salesOrders.createdAt));
  const already = new Set(
    (await tx.select({ so: salesOrderLines.salesOrderId }).from(invoiceDocLines).innerJoin(salesOrderLines, eq(salesOrderLines.id, invoiceDocLines.salesOrderLineId)).where(eq(invoiceDocLines.docId, doc.id))).map((r) => r.so),
  );
  const out: AddableOrder[] = [];
  for (const r of rows) {
    if (r.id === main.id || already.has(r.id) || sameOrderGroupProblem(main, r)) continue;
    const left = await leftLinesOf(tx, r.id);
    if (left > 0) out.push({ id: r.id, number: r.number ?? "", quotationNo: r.quotationNo, linesLeft: left });
  }
  return out;
}

async function leftLinesOf(tx: DB | Tx, soId: string): Promise<number> {
  const r = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from sales_order_lines sl
    where sl.sales_order_id = ${soId}
      and sl.qty > coalesce((select sum(l.qty) from invoice_doc_lines l join invoice_docs d on d.id = l.doc_id where l.sales_order_line_id = sl.id and d.kind = 'TAX' and d.status = 'RAISED'), 0) + 0.0005`);
  return r.rows[0]?.n ?? 0;
}

/** The other orders (not the main one) whose lines are on this document, in the order of the lines. */
export async function otherOrdersOfDoc(tx: DB | Tx, doc: { id: string; salesOrderId: string | null }): Promise<{ id: string; number: string | null }[]> {
  const rows = await tx
    .selectDistinct({ id: salesOrders.id, number: salesOrders.number, createdAt: salesOrders.createdAt })
    .from(invoiceDocLines)
    .innerJoin(salesOrderLines, eq(salesOrderLines.id, invoiceDocLines.salesOrderLineId))
    .innerJoin(salesOrders, eq(salesOrders.id, salesOrderLines.salesOrderId))
    .where(eq(invoiceDocLines.docId, doc.id))
    .orderBy(asc(salesOrders.createdAt));
  return rows.filter((r) => r.id !== doc.salesOrderId).map((r) => ({ id: r.id, number: r.number }));
}
