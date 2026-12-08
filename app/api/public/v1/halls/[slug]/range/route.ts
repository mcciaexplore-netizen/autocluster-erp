/**
 * GET /api/public/v1/halls/{slug}/range?start=YYYY-MM-DD&end=YYYY-MM-DD[&tierHours=4]: can these
 * dates be booked (available / pencilled: only by paying in full / unavailable), and the price.
 */
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { publicRangeCheck } from "@/lib/venues/public-bookings";

export const GET = publicApi({ endpoint: "GET /halls/range", limit: "read" }, async ({ db, params, url, now }) => {
  const tier = Number(url.searchParams.get("tierHours"));
  const r = await publicRangeCheck(db, params.slug ?? "", url.searchParams.get("start"), url.searchParams.get("end"), Number.isInteger(tier) && tier > 0 ? tier : null, now);
  if (!r.ok) return fail(r.status, r.error);
  const { ok: _ok, ...body } = r;
  void _ok;
  return ok(body);
});
