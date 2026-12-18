/**
 * GET /api/public/v1/halls/{slug}/range?start=YYYY-MM-DD&end=YYYY-MM-DD[&tierHours=4][&startTime=13:00&endTime=14:00]: can these
 * dates be booked (available / pencilled: only by paying in full / unavailable), and the price. An hourly hall with
 * startTime (and endTime, or tierHours for the length) also checks that time is free on each date.
 */
import { fail, ok, publicApi } from "@/lib/public-api/server";
import { publicRangeCheck } from "@/lib/venues/public-bookings";

export const GET = publicApi({ endpoint: "GET /halls/range", limit: "read" }, async ({ db, params, url, now }) => {
  const tier = Number(url.searchParams.get("tierHours"));
  const time = (k: string) => {
    const v = url.searchParams.get(k);
    return v && /^\d{2}:\d{2}$/.test(v) ? v : null;
  };
  const r = await publicRangeCheck(db, params.slug ?? "", url.searchParams.get("start"), url.searchParams.get("end"), Number.isInteger(tier) && tier > 0 ? tier : null, now, { startTime: time("startTime"), endTime: time("endTime") });
  if (!r.ok) return fail(r.status, r.error);
  const { ok: _ok, ...body } = r;
  void _ok;
  return ok(body);
});
