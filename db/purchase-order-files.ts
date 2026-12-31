/** Files kept with a vendor's purchase order: the signed copy, the vendor's acceptance, a drawing. Free of Next.js imports. */
import { eq, inArray } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { checkLabFiles } from "./lab-common";
import { nameOf, needReason, purLog } from "./purchase-common";
import { UserFacingError } from "./quote-writer";
import { files } from "./schema";
import { purOrders } from "./schema-purchase";

const MAX = 20;
const ENTITY = "pur_order";

async function lock(tx: Tx, orderId: string) {
  const [o] = await tx.select({ id: purOrders.id, poNo: purOrders.poNo, status: purOrders.status, fileIds: purOrders.fileIds }).from(purOrders).where(eq(purOrders.id, orderId)).for("update");
  if (!o) throw new UserFacingError("This order could not be found.");
  if (o.status === "CANCELLED") throw new UserFacingError("This order is cancelled, so its files can't be changed.");
  return o;
}
const names = async (tx: Tx, ids: string[]) => (await tx.select({ n: files.fileName }).from(files).where(inArray(files.id, ids))).map((f) => f.n).join(", ");

export async function addOrderFiles(db: DB, orderId: string, ids: string[], userId: string): Promise<{ added: number }> {
  return db.transaction(async (tx) => {
    const o = await lock(tx, orderId);
    const fresh = [...new Set(ids)].filter((id) => !o.fileIds.includes(id));
    if (!fresh.length) throw new UserFacingError("Please choose a file to add.");
    if (o.fileIds.length + fresh.length > MAX) throw new UserFacingError(`An order keeps up to ${MAX} files.`);
    await checkLabFiles(tx, fresh, "The file could not be found. Please upload it again.");
    await tx.update(purOrders).set({ fileIds: [...o.fileIds, ...fresh] }).where(eq(purOrders.id, orderId));
    await purLog(tx, { type: ENTITY, id: orderId }, "file added", `${await nameOf(tx, userId)} added to order ${o.poNo}: ${await names(tx, fresh)}`);
    return { added: fresh.length };
  });
}

export async function removeOrderFile(db: DB, orderId: string, fileId: string, reason: string, userId: string): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const o = await lock(tx, orderId);
    if (!o.fileIds.includes(fileId)) throw new UserFacingError("This file is not with the order any more.");
    await tx.update(purOrders).set({ fileIds: o.fileIds.filter((x) => x !== fileId) }).where(eq(purOrders.id, orderId));
    await purLog(tx, { type: ENTITY, id: orderId }, "file removed", `${await nameOf(tx, userId)} took ${await names(tx, [fileId])} off order ${o.poNo}`, why);
  });
}
