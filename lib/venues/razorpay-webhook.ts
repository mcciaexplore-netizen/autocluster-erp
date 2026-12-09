/**
 * Razorpay's webhook for venue payments (POST /api/webhooks/razorpay). Razorpay calls it, not a
 * browser, so it is what confirms a payment when the visitor closes the tab right after paying.
 * Checked in order: signature (webhook secret) → event we care about → our order → amount and
 * currency → recorded once (the checkout's answer may have got there first).
 */
import type { DB } from "@/db/client";
import { confirmOnlinePayment, notePaymentFailed } from "@/db/venue-payment-writer";
import { gateway } from "./razorpay";

type Entity = { id?: string; order_id?: string; amount?: number; currency?: string; status?: string; error_description?: string };
type Payload = { event?: string; payload?: { payment?: { entity?: Entity }; order?: { entity?: { id?: string; amount_paid?: number; currency?: string } } } };

export interface WebhookAnswer {
  status: number;
  body: Record<string, unknown>;
}

export async function handleRazorpayWebhook(db: DB, rawBody: string, signature: string | null, now: Date): Promise<WebhookAnswer> {
  if (!signature || !gateway().webhookSignatureOk(rawBody, signature)) return { status: 400, body: { error: "The signature doesn't match." } };
  let p: Payload;
  try {
    p = JSON.parse(rawBody) as Payload;
  } catch {
    return { status: 400, body: { error: "This couldn't be read." } };
  }
  const pay = p.payload?.payment?.entity;
  // payment.captured and order.paid both mean "money received"; whichever comes first records it.
  if ((p.event === "payment.captured" || p.event === "order.paid") && pay?.id && pay.order_id) {
    const r = await confirmOnlinePayment(db, { orderId: pay.order_id, paymentId: pay.id, amountPaise: pay.amount ?? null, currency: pay.currency ?? null }, now);
    // Unknown orders aren't ours (another system on the same Razorpay account): acknowledged so Razorpay stops retrying.
    return { status: 200, body: { ok: true, result: r.result } };
  }
  if (p.event === "payment.failed" && pay?.order_id) {
    const known = await notePaymentFailed(db, pay.order_id, pay.error_description ?? "");
    return { status: 200, body: { ok: true, result: known ? "noted" : "unknown-order" } };
  }
  return { status: 200, body: { ok: true, result: "ignored" } };
}
