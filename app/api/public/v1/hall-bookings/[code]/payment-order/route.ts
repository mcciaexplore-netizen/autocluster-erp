/** POST /api/public/v1/hall-bookings/{code}/payment-order {amountPaise?}: opens a Razorpay order for what's due. */
import { z } from "zod";
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { publicPaymentOrder } from "@/lib/venues/public-bookings";

const schema = z.object({ amountPaise: z.number().int().positive().optional() });

export const POST = publicApi({ endpoint: "POST /hall-bookings/{code}/payment-order", limit: "payment", create: true, schema }, async ({ db, params, body }) => {
  const o = await publicPaymentOrder(db, (params.code ?? "").toUpperCase(), body.amountPaise ?? null);
  return o ? ok(o, 201) : fail(404, "We couldn't find a booking with that code.");
});
