/** GET /api/public/v1/booking-rules: payment mode, holds, deposit, refund slabs, terms, online payments. */
import { ok, publicApi } from "@/lib/public-api/server";
import { publicBookingRules } from "@/lib/venues/public-bookings";

export const GET = publicApi({ endpoint: "GET /booking-rules", limit: "read" }, async ({ db }) => ok(await publicBookingRules(db)));
