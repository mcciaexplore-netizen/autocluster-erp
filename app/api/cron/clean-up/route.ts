/**
 * Nightly clean-up (vercel.json: 21:00 UTC = 2:30 am India time): removes Activity log entries and
 * sign-in attempts older than Settings > General > Records kept; venue reminders (event and
 * balance due); the MSME / MCCIA certificate expiry notices; Approvals uploads never attached to a request, and website uploads never attached to an enquiry (older than a day). Only the scheduler
 * may call it (Bearer CRON_SECRET; lib/cron-auth.ts).
 */
import { db } from "@/db";
import { sendCertificateExpiryNotices } from "@/db/certificate-notices";
import { logActivity } from "@/lib/activity";
import { deleteOrphanUploads } from "@/lib/approvals/cleanup";
import { isVercelCron } from "@/lib/cron-auth";
import { cleanUpOldEntries, cleanUpSummary } from "@/lib/retention";
import { venueDaily } from "@/lib/venues/jobs";
import { cleanUpUnattachedWebsiteUploads } from "@/lib/website-files";
import { moduleOn } from "@/lib/module-switches";

export async function GET(request: Request) {
  if (!isVercelCron(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const r = await cleanUpOldEntries(db, new Date());
  const summary = cleanUpSummary(r);
  if (summary) await logActivity({ area: "Settings", action: "clean-up", summary, entityType: "settings", entityId: null, userId: null });
  // Settings > Modules: a job of a switched-off module doesn't run (the general clean-up above always does).
  const venues = (await moduleOn("venues")) ? await venueDaily(db, new Date()) : "skipped: Venues is switched off";
  // A company's MSME or MCCIA certificate about to run out: a bell notice to Customer Support and the Quotation person, once (Issue #25).
  const certificateNotices = !(await moduleOn("crm")) ? "skipped: CRM is switched off" : await sendCertificateExpiryNotices(db, new Date()).catch((e) => {
    console.error("[cron] Certificate expiry notices failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  // Approvals' abandoned uploads (its own route stays for a separate schedule); a failure here never stops the rest.
  const approvalsUploads = !(await moduleOn("approvals")) ? "skipped: Approvals is switched off" : await deleteOrphanUploads().catch((e) => {
    console.error("[cron] Approvals upload clean-up failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  // Website uploads never attached to an enquiry (older than a day).
  const websiteUploads = !((await moduleOn("crm")) || (await moduleOn("openings"))) ? "skipped: CRM and Job openings are switched off" : await cleanUpUnattachedWebsiteUploads(db, new Date()).catch((e) => {
    console.error("[cron] Website upload clean-up failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  return Response.json({ ok: true, ...r, venues, certificateNotices, approvalsUploads, websiteUploads }, { headers: { "Cache-Control": "no-store" } });
}
