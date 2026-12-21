/**
 * Linking a Payment Desk payment advice to a purchase order or a goods receipt (Pratik's answer 3 for Module 8). Purchase has no payment
 * flow of its own: it only records which advice pays for what, so the order and the receipt show where the payment is. Free of Next.js imports.
 */
import { and, eq, sql } from "drizzle-orm";
import { cleanSerial } from "@/lib/purchase/payments";
import type { DB } from "./client";
import { GRN_ENTITY, nameOf, needReason, ORDER_ENTITY, plain, purLog } from "./purchase-common";
import { UserFacingError } from "./quote-writer";
import { paRequests } from "./schema-payadv";
import { purGrns, purOrders, purPaymentLinks } from "./schema-purchase";

export type LinkTarget = { orderId: string; grnId?: undefined } | { grnId: string; orderId?: undefined };

/** An order takes a payment once it is approved (or closed): before that nothing may be paid against it. */
const ORDER_OK = ["APPROVED", "CLOSED"];
/** A receipt takes a payment once its goods are accepted (a reversal that was asked for still stands until approved). */
const GRN_OK = ["ACCEPTED", "REVERSAL_ASKED"];

/** Links the payment advice with this number to the order or receipt. Gives the advice's number as Payment Desk prints it. */
export async function linkPayment(db: DB, target: LinkTarget, serialText: string, userId: string): Promise<{ serialNo: string }> {
  const serial = plain(() => cleanSerial(serialText));
  return db.transaction(async (tx) => {
    const found = await tx
      .select({ id: paRequests.id, serialNo: paRequests.serialNo, type: paRequests.requestType, payee: paRequests.payeeName })
      .from(paRequests)
      .where(sql`lower(${paRequests.serialNo}) = lower(${serial})`);
    if (!found.length) throw new UserFacingError("No payment advice with that number was found in Payment Desk. Please type it as it is printed on the advice.");
    if (found.length > 1) throw new UserFacingError("More than one organisation in Payment Desk has an advice with that number. Please ask Payment Desk for the one that belongs to ACDRI.");
    const adv = found[0];
    if (adv.type === "REIMBURSEMENT") throw new UserFacingError("That is a staff reimbursement, not a payment to a vendor, so it cannot be linked to a purchase.");
    const by = await nameOf(tx, userId);
    const orderId = target.orderId;
    const grnId = target.grnId;
    if (orderId) {
      const [o] = await tx.select({ poNo: purOrders.poNo, status: purOrders.status }).from(purOrders).where(eq(purOrders.id, orderId));
      if (!o) throw new UserFacingError("This purchase order could not be found.");
      if (!ORDER_OK.includes(o.status)) throw new UserFacingError("A payment is linked only to an approved purchase order.");
      const [dup] = await tx.select({ id: purPaymentLinks.id }).from(purPaymentLinks).where(and(eq(purPaymentLinks.paymentRequestId, adv.id), eq(purPaymentLinks.orderId, orderId)));
      if (dup) throw new UserFacingError("That payment advice is already linked to this order.");
      await tx.insert(purPaymentLinks).values({ paymentRequestId: adv.id, orderId: orderId, linkedBy: userId, linkedByName: by });
      await purLog(tx, { type: ORDER_ENTITY, id: orderId }, "payment linked", `${by} linked payment advice ${adv.serialNo} (${adv.payee}) to purchase order ${o.poNo}.`);
    } else {
      if (!grnId) throw new UserFacingError("Choose a purchase order or a goods receipt.");
      const [g] = await tx.select({ grnNo: purGrns.grnNo, status: purGrns.status }).from(purGrns).where(eq(purGrns.id, grnId));
      if (!g) throw new UserFacingError("This goods receipt could not be found.");
      if (!GRN_OK.includes(g.status)) throw new UserFacingError("A payment is linked only to a goods receipt that has been accepted.");
      const [dup] = await tx.select({ id: purPaymentLinks.id }).from(purPaymentLinks).where(and(eq(purPaymentLinks.paymentRequestId, adv.id), eq(purPaymentLinks.grnId, grnId)));
      if (dup) throw new UserFacingError("That payment advice is already linked to this receipt.");
      await tx.insert(purPaymentLinks).values({ paymentRequestId: adv.id, grnId: grnId, linkedBy: userId, linkedByName: by });
      await purLog(tx, { type: GRN_ENTITY, id: grnId }, "payment linked", `${by} linked payment advice ${adv.serialNo} (${adv.payee}) to goods receipt ${g.grnNo}.`);
    }
    return { serialNo: adv.serialNo };
  });
}

/** Takes a link away (the payment advice itself is never touched). A reason is kept in History. */
export async function unlinkPayment(db: DB, linkId: string, reason: string, userId: string): Promise<{ orderId: string | null; grnId: string | null }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const [l] = await tx
      .select({ id: purPaymentLinks.id, orderId: purPaymentLinks.orderId, grnId: purPaymentLinks.grnId, serialNo: paRequests.serialNo })
      .from(purPaymentLinks)
      .innerJoin(paRequests, eq(paRequests.id, purPaymentLinks.paymentRequestId))
      .where(eq(purPaymentLinks.id, linkId));
    if (!l) throw new UserFacingError("This link could not be found.");
    await tx.delete(purPaymentLinks).where(eq(purPaymentLinks.id, linkId));
    const by = await nameOf(tx, userId);
    if (l.orderId) await purLog(tx, { type: ORDER_ENTITY, id: l.orderId }, "payment unlinked", `${by} took payment advice ${l.serialNo} off this purchase order.`, why);
    else if (l.grnId) await purLog(tx, { type: GRN_ENTITY, id: l.grnId }, "payment unlinked", `${by} took payment advice ${l.serialNo} off this goods receipt.`, why);
    return { orderId: l.orderId, grnId: l.grnId };
  });
}

/** The purchase side a link belongs to, so an action can check the right permission before it takes the link away. */
export async function linkSide(db: DB, linkId: string): Promise<"order" | "grn" | null> {
  const [l] = await db.select({ orderId: purPaymentLinks.orderId, grnId: purPaymentLinks.grnId }).from(purPaymentLinks).where(eq(purPaymentLinks.id, linkId));
  if (!l) return null;
  return l.orderId ? "order" : "grn";
}
