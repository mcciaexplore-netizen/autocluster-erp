/**
 * Nightly clean-up (vercel.json: 21:00 UTC = 2:30 am India time): removes Activity log entries and
 * sign-in attempts older than Settings > General > Records kept; venue reminders (event and
 * balance due); Approvals uploads never attached to a request, and website uploads never attached to an enquiry (older than a day). Only the scheduler
 * may call it (Bearer CRON_SECRET; lib/cron-auth.ts).
 */
import { db } from "@/db";
import { logActivity } from "@/lib/activity";
import { deleteOrphanUploads } from "@/lib/approvals/cleanup";
import { isVercelCron } from "@/lib/cron-auth";
import { cleanUpOldEntries, cleanUpSummary } from "@/lib/retention";
import { venueDaily } from "@/lib/venues/jobs";
import { cleanUpUnattachedWebsiteUploads } from "@/lib/website-files";

export async function GET(request: Request) {
  if (!isVercelCron(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const r = await cleanUpOldEntries(db, new Date());
  const summary = cleanUpSummary(r);
  if (summary) await logActivity({ area: "Settings", action: "clean-up", summary, entityType: "settings", entityId: null, userId: null });
  const venues = await venueDaily(db, new Date());
  // Approvals' abandoned uploads (its own route stays for a separate schedule); a failure here never stops the rest.
  const approvalsUploads = await deleteOrphanUploads().catch((e) => {
    console.error("[cron] Approvals upload clean-up failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  // Website uploads never attached to an enquiry (older than a day).
  const websiteUploads = await cleanUpUnattachedWebsiteUploads(db, new Date()).catch((e) => {
    console.error("[cron] Website upload clean-up failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  return Response.json({ ok: true, ...r, venues, approvalsUploads, websiteUploads }, { headers: { "Cache-Control": "no-store" } });
}
