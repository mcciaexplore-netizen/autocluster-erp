"use server";

/**
 * Purchase and Payment Desk (Module 8): link a payment advice to a purchase order or a goods receipt, and take a link away. Purchase has
 * no payment flow of its own. Linking to an order needs the right to make purchase orders; to a receipt, the right to record receipts.
 */
import { z } from "zod";
import { db } from "@/db";
import { linkPayment, linkSide, unlinkPayment } from "@/db/purchase-payment-link-writer";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import { runAction, uuid } from "@/lib/actions/run-action";

const serial = z.string().max(200);
const why = z.string().max(2000);

export async function linkPaymentToOrderAction(orderId: string, serialNo: string) {
  return runAction("purchase.po", async (me) => linkPayment(db, { orderId: uuid.parse(orderId) }, serial.parse(serialNo), me.id), { module: "purchase" });
}

export async function linkPaymentToGrnAction(grnId: string, serialNo: string) {
  return runAction("purchase.grn", async (me) => linkPayment(db, { grnId: uuid.parse(grnId) }, serial.parse(serialNo), me.id), { module: "purchase" });
}

/** Takes a link away: the order's links need purchase.po, the receipt's need purchase.grn. */
export async function unlinkPaymentAction(linkId: string, reason: string) {
  return runAction(
    ["purchase.po", "purchase.grn"],
    async (me) => {
      const id = uuid.parse(linkId);
      const side = await linkSide(db, id);
      if (!side) throw new UserFacingError("This link could not be found.");
      if (!can(me, side === "order" ? "purchase.po" : "purchase.grn")) throw new UserFacingError("You don't have permission to change this.");
      return unlinkPayment(db, id, why.parse(reason), me.id);
    },
    { module: "purchase" },
  );
}
