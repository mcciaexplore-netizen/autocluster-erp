/**
 * POST /api/public/v1/hall-bookings: a booking from the website. Signed, with a request key, 8 per
 * visitor per 10 minutes. Pay later: a pencil. Part or full: the dates are held for the paying
 * window and the answer carries the Razorpay order. Approval mode: a request.
 */
import { ok, publicApi } from "@/lib/public-api/server";
import { websiteBookingSchema } from "@/lib/venues/booking-rules";
import { publicCreateBooking } from "@/lib/venues/public-bookings";

export const POST = publicApi({ endpoint: "POST /hall-bookings", limit: "booking", create: true, schema: websiteBookingSchema }, async ({ db, body, now }) => ok(await publicCreateBooking(db, body, now), 201));
