/** GET /api/public/v1/hall-bookings/{code}: the visitor's booking, for the website's "manage booking" page. */
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { publicBooking } from "@/lib/venues/public-bookings";

export const GET = publicApi({ endpoint: "GET /hall-bookings/{code}", limit: "read" }, async ({ db, params }) => {
  const b = await publicBooking(db, (params.code ?? "").toUpperCase());
  return b ? ok(b) : fail(404, "We couldn't find a booking with that code.");
});
