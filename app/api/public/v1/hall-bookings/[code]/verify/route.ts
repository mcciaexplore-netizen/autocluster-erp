/** POST /api/public/v1/hall-bookings/{code}/verify: Razorpay Checkout's answer {orderId, paymentId, signature}. Records the payment once. */
import { z } from "zod";
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { publicVerify } from "@/lib/venues/public-bookings";

const schema = z.object({ orderId: z.string().min(1).max(100), paymentId: z.string().min(1).max(100), signature: z.string().min(1).max(200) });

export const POST = publicApi({ endpoint: "POST /hall-bookings/{code}/verify", limit: "payment", schema }, async ({ db, params, body, now }) => {
  const r = await publicVerify(db, (params.code ?? "").toUpperCase(), body, now);
  return r.ok ? ok({ status: r.status, statusLabel: r.statusLabel, result: r.result }) : fail(r.status, r.error);
});
