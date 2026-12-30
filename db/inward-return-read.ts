/** The customer's returnable material (Issue #133): how much of each inward item has gone back with a delivery. Kept free of Next.js imports. */
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { inwardReturns, projectDeliveries } from "./schema";

const milli = (n: number) => Math.round(n * 1000) / 1000;
/** What is still here of a line: 3 received, 1 sent back = 2. */
export const stillHere = (quantity: string | number, returned: number) => Math.max(0, milli(Number(quantity) - returned));

export interface ReturnedItem {
  quantity: number;
  /** The delivery challans it went back with, first to last. */
  deliveries: { number: string; on: string }[];
}

export async function returnedInward(db: DB | Tx, itemIds: string[]): Promise<Map<string, ReturnedItem>> {
  const out = new Map<string, ReturnedItem>();
  if (!itemIds.length) return out;
  const rows = await db
    .select({ itemId: inwardReturns.inwardItemId, quantity: inwardReturns.quantity, number: projectDeliveries.number, on: projectDeliveries.deliveredOn })
    .from(inwardReturns)
    .innerJoin(projectDeliveries, eq(projectDeliveries.id, inwardReturns.deliveryId))
    .where(and(inArray(inwardReturns.inwardItemId, itemIds), isNull(inwardReturns.cancelledAt)))
    .orderBy(projectDeliveries.deliveredOn, projectDeliveries.number);
  for (const r of rows) {
    const was = out.get(r.itemId) ?? { quantity: 0, deliveries: [] };
    out.set(r.itemId, { quantity: milli(was.quantity + Number(r.quantity)), deliveries: [...was.deliveries, { number: r.number, on: r.on }] });
  }
  return out;
}
