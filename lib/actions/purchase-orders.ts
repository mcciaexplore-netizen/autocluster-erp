"use server";

/**
 * Purchase, Purchase orders (Module 8): make an order from an approved request, send it for approval (row 14), cancel a draft, close an
 * approved order with a reason, put the email to the vendor in the outbox, and ask for a change to an approved order (row 15, asked by the
 * head of the department, so it is limited to their own departments).
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { askAmendment, askOrder, cancelOrder, closeOrder, createOrder, orderDept, queueOrderEmail, saveOrder } from "@/db/purchase-order-writer";
import { addOrderFiles, removeOrderFile } from "@/db/purchase-order-files";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { deptRefusal } from "@/lib/purchase/access";
import type { OrderInput } from "@/lib/purchase/orders";

const line = z.object({
  id: uuid.nullable().optional(),
  itemId: uuid.nullable().optional(),
  description: z.string().max(1000),
  quantity: z.string().max(30),
  unit: z.string().max(100),
  rate: z.string().max(30),
  taxPct: z.string().max(20),
  deliveryDate: z.string().max(20),
});
const orderInput = z.object({
  vendorId: z.string().max(60),
  deliveryDate: z.string().max(20),
  paymentTerms: z.string().max(4000),
  deliveryTerms: z.string().max(4000),
  notes: z.string().max(8000),
  lines: z.array(line).max(300),
});
const mail = z.object({ toEmail: z.string().max(400), subject: z.string().max(1000), body: z.string().max(8000) });
const why = z.string().max(2000);

/** Makes an order (a draft) from an approved request. */
export async function createOrderAction(requestId: string, input: z.input<typeof orderInput>) {
  return runAction("purchase.po", async (me) => createOrder(db, uuid.parse(requestId), orderInput.parse(input) as Partial<OrderInput>, me.id), { module: "purchase" });
}

/** Changes a draft or a rejected order. */
export async function saveOrderAction(id: string, input: z.input<typeof orderInput>) {
  return runAction("purchase.po", async (me) => saveOrder(db, uuid.parse(id), orderInput.parse(input) as Partial<OrderInput>, me.id), { module: "purchase" });
}

/** Files kept with the order: the signed copy, the vendor's acceptance, a drawing. */
export async function addOrderFilesAction(id: string, fileIds: string[]) {
  return runAction("purchase.po", async (me) => addOrderFiles(db, uuid.parse(id), z.array(uuid).max(20).parse(fileIds), me.id), { module: "purchase" });
}

export async function removeOrderFileAction(id: string, fileId: string, reason: string) {
  return runAction("purchase.po", async (me) => removeOrderFile(db, uuid.parse(id), uuid.parse(fileId), why.parse(reason), me.id), { module: "purchase" });
}

/** Sends a draft order for approval (row 14). */
export async function askOrderAction(id: string, reason: string) {
  return runAction("purchase.po", async (me) => askOrder(db, uuid.parse(id), me.id, why.parse(reason)), { module: "purchase" });
}

/** Cancels a draft or rejected order that is no longer needed. */
export async function cancelOrderAction(id: string, reason: string) {
  return runAction("purchase.po", async (me) => cancelOrder(db, uuid.parse(id), why.parse(reason), me.id), { module: "purchase" });
}

/** Closes an approved order with a reason (it will not be received in full). */
export async function closeOrderAction(id: string, reason: string) {
  return runAction("purchase.po", async (me) => closeOrder(db, uuid.parse(id), why.parse(reason), me.id), { module: "purchase" });
}

/** Puts the email to the vendor in the outbox (email is not connected yet). */
export async function queueOrderEmailAction(id: string, input: z.input<typeof mail>) {
  return runAction("purchase.po", async (me) => queueOrderEmail(db, uuid.parse(id), me.id, mail.parse(input)), { module: "purchase" });
}

/** Asks to change an approved order (row 15). The person must be allowed to ask for purchases of the order's department. */
export async function askAmendmentAction(orderId: string, input: z.input<typeof orderInput>, reason: string) {
  return runAction(
    "purchase.request",
    async (me) => {
      const oid = uuid.parse(orderId);
      const dept = await orderDept(db, oid);
      if (!dept) throw new UserFacingError("This purchase order could not be found.");
      const refusal = deptRefusal(me, dept);
      if (refusal) throw new UserFacingError(refusal);
      return askAmendment(db, oid, orderInput.parse(input) as Partial<OrderInput>, why.parse(reason), me.id);
    },
    { module: "purchase" },
  );
}
