/**
 * Every 15 minutes (vercel.json): the "no update" reminder for website enquiries, and venue
 * bookings (paying windows, pencil holds and approvals that ran out, "hold expiring" emails, online
 * refunds). Only the scheduler may call it (Bearer CRON_SECRET; lib/cron-auth.ts).
 */
import { db } from "@/db";
import { isVercelCron } from "@/lib/cron-auth";
import { sendWebsiteNudges } from "@/lib/crm/website-notify";
import { venueEvery15Minutes } from "@/lib/venues/jobs";

export async function GET(request: Request) {
  if (!isVercelCron(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const now = new Date();
  const nudges = await sendWebsiteNudges(db, now);
  const venues = await venueEvery15Minutes(db, now);
  return Response.json({ ok: true, websiteReminders: nudges.reminded, venues }, { headers: { "Cache-Control": "no-store" } });
}
