/** POST /api/public/v1/hall-bookings/{code}/simulate-payment {orderId}: the demo's "test payment" (simulated Razorpay only; 404 otherwise). */
import { z } from "zod";
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { publicSimulatePayment } from "@/lib/venues/public-bookings";

const schema = z.object({ orderId: z.string().min(1).max(100) });

export const POST = publicApi({ endpoint: "POST /hall-bookings/{code}/simulate-payment", limit: "payment", schema }, async ({ db, params, body, now }) => {
  const r = await publicSimulatePayment(db, (params.code ?? "").toUpperCase(), body.orderId, now);
  return r.ok ? ok({ status: r.status, statusLabel: r.statusLabel, result: r.result }) : fail(r.status, r.error);
});
