/**
 * POST /api/webhooks/razorpay: Razorpay tells us a venue payment was captured (or failed). Checked by
 * the webhook signature (RAZORPAY_WEBHOOK_SECRET); never behind the demo password. In Razorpay's
 * dashboard: events payment.captured, order.paid and payment.failed.
 */
import { db } from "@/db";
import { handleRazorpayWebhook } from "@/lib/venues/razorpay-webhook";
import { moduleOn } from "@/lib/module-switches";

export async function POST(request: Request) {
  // Settings > Modules: with Venues switched off, venue payments are not taken in.
  if (!(await moduleOn("venues"))) return Response.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const raw = await request.text();
  const r = await handleRazorpayWebhook(db, raw, request.headers.get("x-razorpay-signature"), new Date());
  return Response.json(r.body, { status: r.status, headers: { "Cache-Control": "no-store" } });
}
