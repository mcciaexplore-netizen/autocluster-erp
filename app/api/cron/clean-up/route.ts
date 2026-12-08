/**
 * Nightly clean-up (vercel.json: 21:00 UTC = 2:30 am India time): removes Activity log entries and
 * sign-in attempts older than Settings > General > Records kept; and venue reminders (event and
 * balance due). Only Vercel's cron may call it.
 */
import { db } from "@/db";
import { logActivity } from "@/lib/activity";
import { isVercelCron } from "@/lib/cron-auth";
import { cleanUpOldEntries, cleanUpSummary } from "@/lib/retention";
import { venueDaily } from "@/lib/venues/jobs";

export async function GET(request: Request) {
  if (!isVercelCron(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const r = await cleanUpOldEntries(db, new Date());
  const summary = cleanUpSummary(r);
  if (summary) await logActivity({ area: "Settings", action: "clean-up", summary, entityType: "settings", entityId: null, userId: null });
  const venues = await venueDaily(db, new Date());
  return Response.json({ ok: true, ...r, venues }, { headers: { "Cache-Control": "no-store" } });
}
