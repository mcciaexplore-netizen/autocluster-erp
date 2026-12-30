/**
 * What is left of the saved amounts of the sales orders an invoice bills (lib/invoicing/order-rest.ts says what for). Kept free of Next.js imports.
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { toPaise, type TaxMode } from "@/lib/invoicing/calc";
import { lineKey, type Rest } from "@/lib/invoicing/order-rest";
import type { DB, Tx } from "./client";
import { invoiceDocLines, invoiceDocs, salesOrderLines, salesOrders, type InvoiceDoc, type InvoiceDocLine } from "./schema";

type Money = Pick<InvoiceDoc, "subtotal" | "discountTotal" | "cgst" | "sgst" | "igst" | "grandTotal">;
const amountsOf = (m: Money): Rest["amounts"] => ({ subtotalPaise: toPaise(m.subtotal), discountPaise: toPaise(m.discountTotal), cgstPaise: toPaise(m.cgst), sgstPaise: toPaise(m.sgst), igstPaise: toPaise(m.igst), grandPaise: toPaise(m.grandTotal) });
const add = (a: Rest["amounts"], b: Rest["amounts"], sign: 1 | -1): Rest["amounts"] => Object.fromEntries((Object.keys(a) as (keyof Rest["amounts"])[]).map((k) => [k, a[k] + sign * b[k]])) as Rest["amounts"];
const NOTHING: Rest["amounts"] = { subtotalPaise: 0, discountPaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, grandPaise: 0 };

/**
 * For the sales order lines on an invoice: what the raised tax invoices have not billed yet of their orders, in quantity and in money. An earlier
 * invoice that also billed another order of the same PO brings that order in, because its amounts cannot be told apart. Null when an earlier invoice
 * was not at the order's own prices, discount or tax: then the difference is somebody's decision, not rounding, and is not put on the last invoice.
 */
export async function orderRest(tx: DB | Tx, soLineIds: (string | null)[], exceptDocId?: string): Promise<Rest | null> {
  const ids = [...new Set(soLineIds.filter((x): x is string => !!x))];
  if (!ids.length) return null;
  const orderIds = new Set((await tx.select({ so: salesOrderLines.salesOrderId }).from(salesOrderLines).where(inArray(salesOrderLines.id, ids))).map((r) => r.so));
  let docIds: string[] = [];
  for (;;) {
    const found = await tx
      .selectDistinct({ id: invoiceDocs.id })
      .from(invoiceDocLines)
      .innerJoin(invoiceDocs, eq(invoiceDocs.id, invoiceDocLines.docId))
      .innerJoin(salesOrderLines, eq(salesOrderLines.id, invoiceDocLines.salesOrderLineId))
      .where(and(inArray(salesOrderLines.salesOrderId, [...orderIds]), eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), ...(exceptDocId ? [ne(invoiceDocs.id, exceptDocId)] : [])));
    docIds = found.map((f) => f.id);
    if (!docIds.length) break;
    const theirs = await tx.selectDistinct({ so: salesOrderLines.salesOrderId }).from(invoiceDocLines).innerJoin(salesOrderLines, eq(salesOrderLines.id, invoiceDocLines.salesOrderLineId)).where(inArray(invoiceDocLines.docId, docIds));
    const before = orderIds.size;
    theirs.forEach((r) => orderIds.add(r.so));
    if (orderIds.size === before) break;
  }
  const orders = await tx.select().from(salesOrders).where(inArray(salesOrders.id, [...orderIds]));
  const soLines = await tx.select().from(salesOrderLines).where(inArray(salesOrderLines.salesOrderId, [...orderIds]));
  const docs = docIds.length ? await tx.select().from(invoiceDocs).where(inArray(invoiceDocs.id, docIds)) : [];
  const docLines = docIds.length ? await tx.select().from(invoiceDocLines).where(inArray(invoiceDocLines.docId, docIds)) : [];
  const mode = orders[0]?.taxMode as TaxMode | undefined;
  if (!mode || [...orders, ...docs].some((x) => x.taxMode !== mode)) return null;

  const lines: Rest["lines"] = {};
  for (const l of soLines) lines[l.id] = { left: Number(l.qty), unitPricePaise: toPaise(l.unitPrice), discountPct: Number(l.discountPct), gstPct: Number(l.gstPct) };
  for (const l of docLines) {
    const o = l.salesOrderLineId ? lines[l.salesOrderLineId] : undefined;
    if (!o || o.unitPricePaise !== toPaise(l.unitPrice) || o.discountPct !== Number(l.discountPct) || o.gstPct !== Number(l.gstPct)) return null;
    o.left = Math.round((o.left - Number(l.qty)) * 1000) / 1000;
  }
  const done = docs.reduce((a, d) => add(a, amountsOf(d), 1), NOTHING);
  const amounts = add(orders.reduce((a, o) => add(a, amountsOf(o), 1), NOTHING), done, -1);
  return { mode, lines, amounts, billed: { exactPaise: done.subtotalPaise - done.discountPaise + done.cgstPaise + done.sgstPaise + done.igstPaise, grandPaise: done.grandPaise } };
}

/** For a credit or debit note: the whole of the invoice it is against. */
export function invoiceRest(ref: InvoiceDoc, refLines: readonly InvoiceDocLine[]): Rest {
  return {
    mode: ref.taxMode as TaxMode,
    lines: Object.fromEntries(refLines.map((l, i) => [lineKey(null, i), { left: Number(l.qty), unitPricePaise: toPaise(l.unitPrice), discountPct: Number(l.discountPct), gstPct: Number(l.gstPct) }])),
    amounts: amountsOf(ref),
  };
}

export async function restOfInvoice(tx: DB | Tx, refDocId: string): Promise<Rest | null> {
  const [ref] = await tx.select().from(invoiceDocs).where(eq(invoiceDocs.id, refDocId));
  return ref ? invoiceRest(ref, await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, refDocId)).orderBy(asc(invoiceDocLines.lineNo))) : null;
}
