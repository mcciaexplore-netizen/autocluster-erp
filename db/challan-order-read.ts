/**
 * The vendor's purchase order behind a returnable challan: which approved orders a project's challan can be tied to, and whether the goods
 * receipt (GRN) that closes the challan is accepted. Numbers and names only, never a price. Kept free of Next.js imports.
 */
import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { vendors } from "./schema";
import { purGrns, purOrders, purPcs, purRequests } from "./schema-purchase";

export interface ChallanOrder {
  id: string;
  poNo: string;
  vendorId: string;
  vendorName: string;
  pcsId: string | null;
  pcsNo: string | null;
}

/** Approved orders to a vendor for this project, or for the enquiry it came from. */
export async function ordersForChallan(db: DB | Tx, p: { id: string; leadId: string }, orderId?: string): Promise<ChallanOrder[]> {
  return db
    .select({ id: purOrders.id, poNo: purOrders.poNo, vendorId: purOrders.vendorId, vendorName: vendors.name, pcsId: purOrders.pcsId, pcsNo: purPcs.pcsNo })
    .from(purOrders)
    .innerJoin(purRequests, eq(purRequests.id, purOrders.requestId))
    .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
    .leftJoin(purPcs, eq(purPcs.id, purOrders.pcsId))
    .where(and(eq(purOrders.status, "APPROVED"), or(eq(purRequests.projectId, p.id), eq(purRequests.leadId, p.leadId)), orderId ? eq(purOrders.id, orderId) : undefined))
    .orderBy(asc(purOrders.poNo));
}

export interface ChallanLink {
  poNo: string | null;
  pcsNo: string | null;
  /** The accepted goods receipt against the order, on or after the challan's date. */
  grnNo: string | null;
}

/** The order, PCS and goods receipt of each of these challans out. */
export async function challanLinks(db: DB | Tx, challans: { id: string; orderId: string | null; pcsId: string | null; challanDate: string }[]): Promise<Map<string, ChallanLink>> {
  const linked = challans.filter((c) => c.orderId);
  if (!linked.length) return new Map();
  const orderIds = [...new Set(linked.map((c) => c.orderId!))];
  const pcsIds = [...new Set(linked.flatMap((c) => (c.pcsId ? [c.pcsId] : [])))];
  const [orders, pcs, grns] = await Promise.all([
    db.select({ id: purOrders.id, no: purOrders.poNo }).from(purOrders).where(inArray(purOrders.id, orderIds)),
    pcsIds.length ? db.select({ id: purPcs.id, no: purPcs.pcsNo }).from(purPcs).where(inArray(purPcs.id, pcsIds)) : Promise.resolve([]),
    db.select({ orderId: purGrns.orderId, no: purGrns.grnNo, on: purGrns.receivedOn }).from(purGrns).where(and(inArray(purGrns.orderId, orderIds), inArray(purGrns.status, ["ACCEPTED", "REVERSAL_ASKED"]))).orderBy(asc(purGrns.receivedOn), asc(purGrns.grnNo)),
  ]);
  const poNo = new Map(orders.map((o) => [o.id, o.no]));
  const pcsNo = new Map(pcs.map((o) => [o.id, o.no]));
  return new Map(linked.map((c) => [c.id, { poNo: poNo.get(c.orderId!) ?? null, pcsNo: c.pcsId ? pcsNo.get(c.pcsId) ?? null : null, grnNo: grns.find((g) => g.orderId === c.orderId && g.on >= c.challanDate)?.no ?? null }]));
}
