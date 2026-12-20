/**
 * The purchase order (PO) limits of Invoicing: what is left on a PO, and going past a limit with invoicing.override and a reason.
 * The PO row is locked for the length of the transaction so two people raising invoices (or confirming orders) on one PO at the same
 * moment cannot both fit in what is left. Always taken after the document's own row, so there is one order of locks. Kept free of Next.js imports.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { toPaise } from "@/lib/invoicing/calc";
import { cleanReason } from "@/lib/reason";
import type { Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { purchaseOrders, salesOrders } from "./schema";

/** Someone with invoicing.override going past a limit: the reason is needed and is kept with who and when. */
export interface Override {
  reason: string;
}

/** Checks the reason typed for an override (the action has already checked the permission). */
export function cleanOverride(reason: string | null | undefined): Override | null {
  if (reason == null || !reason.trim()) return null;
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return { reason: why.reason };
}

export const overrideColumns = (o: Override, userId: string) => ({ overrideReason: o.reason, overrideBy: userId, overrideAt: new Date() });

export interface LockedPo {
  id: string;
  poNumber: string;
  poAmountPaise: number;
}

export async function lockPurchaseOrder(tx: Tx, purchaseOrderId: string): Promise<LockedPo> {
  const [po] = await tx.select({ id: purchaseOrders.id, poNumber: purchaseOrders.poNumber, poAmount: purchaseOrders.poAmount }).from(purchaseOrders).where(eq(purchaseOrders.id, purchaseOrderId)).for("update");
  if (!po) throw new UserFacingError("The purchase order of this document could not be found.");
  return { id: po.id, poNumber: po.poNumber, poAmountPaise: toPaise(po.poAmount) };
}

/** The tax invoices already raised on the orders of this PO (a draft, a proforma and a cancelled invoice do not count). */
export async function raisedOnPoPaise(tx: Tx, purchaseOrderId: string): Promise<number> {
  const r = await tx.execute<{ s: string }>(
    sql`select coalesce(sum(d.grand_total), 0)::text as s from invoice_docs d join sales_orders s on s.id = d.sales_order_id where s.purchase_order_id = ${purchaseOrderId} and d.kind = 'TAX' and d.status = 'RAISED'`,
  );
  return toPaise(r.rows[0]?.s ?? "0");
}

/** The other confirmed sales orders on this PO. */
export async function otherOrdersOnPoPaise(tx: Tx, purchaseOrderId: string, exceptSalesOrderId: string): Promise<number> {
  const [r] = await tx
    .select({ s: sql<string>`coalesce(sum(${salesOrders.grandTotal}), 0)::text` })
    .from(salesOrders)
    .where(and(eq(salesOrders.purchaseOrderId, purchaseOrderId), eq(salesOrders.status, "CONFIRMED"), ne(salesOrders.id, exceptSalesOrderId)));
  return toPaise(r?.s ?? "0");
}
