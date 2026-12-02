/**
 * Every 15 minutes (vercel.json): the "no update" reminder for website enquiries. Venue holds and
 * pencil bookings join this job in phase 5. Only Vercel's cron may call it.
 */
import { db } from "@/db";
import { isVercelCron } from "@/lib/cron-auth";
import { sendWebsiteNudges } from "@/lib/crm/website-notify";

export async function GET(request: Request) {
  if (!isVercelCron(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const nudges = await sendWebsiteNudges(db, new Date());
  return Response.json({ ok: true, websiteReminders: nudges.reminded }, { headers: { "Cache-Control": "no-store" } });
}
