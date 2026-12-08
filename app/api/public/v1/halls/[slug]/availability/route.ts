/**
 * GET /api/public/v1/halls/{slug}/availability?from=YYYY-MM-DD&to=YYYY-MM-DD: each date's status
 * (available, blocked, held, pencilled or booked) and price (paise), up to 400 days at a time.
 */
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { publicAvailability } from "@/lib/venues/public";

export const GET = publicApi({ endpoint: "GET /halls/availability", limit: "read" }, async ({ db, params, url }) => {
  const r = await publicAvailability(db, params.slug ?? "", url.searchParams.get("from"), url.searchParams.get("to"));
  if (!r.ok) return fail(r.status, r.error);
  return ok({ hall: r.hall, from: r.from, to: r.to, days: r.days });
});
