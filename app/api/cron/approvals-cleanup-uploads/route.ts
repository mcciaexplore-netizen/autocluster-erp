import { NextResponse } from "next/server";
import { deleteOrphanUploads } from "@/lib/approvals/cleanup";
import { isVercelCron } from "@/lib/cron-auth";

/**
 * Daily clean-up of the Approval System's abandoned uploads (files never attached to a request, older than 24 hours). Called by Vercel
 * Cron once it is scheduled (NOT in vercel.json yet: scheduling waits for the Approval System's database). Vercel sends
 * "Authorization: Bearer <CRON_SECRET>"; anything else is refused, and with no CRON_SECRET set the route refuses everyone, so it can never
 * be run by a visitor. (The original route also cleaned the App Hub's Cab Booking tables; those are not part of this module.)
 */
export async function GET(req: Request) {
  if (!isVercelCron(req)) return new NextResponse("Unauthorized", { status: 401 });
  try {
    const removed = await deleteOrphanUploads();
    console.log(`[cron] removed ${removed.files} abandoned upload(s), ${removed.bytes} bytes`);
    return NextResponse.json({ ok: true, ...removed });
  } catch (e) {
    console.error("[cron] upload clean-up failed:", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
