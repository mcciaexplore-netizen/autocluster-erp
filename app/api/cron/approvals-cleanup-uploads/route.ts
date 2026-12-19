import { NextResponse } from "next/server";
import { deleteOrphanUploads } from "@/lib/approvals/cleanup";
import { isVercelCron } from "@/lib/cron-auth";
import { moduleOn } from "@/lib/module-switches";

/**
 * Daily clean-up of the Approval System's abandoned uploads (files never attached to a request, older than 24 hours). ERPOne runs it from
 * the nightly /api/cron/clean-up; this address stays for a scheduler that wants it on its own. The scheduler sends
 * "Authorization: Bearer <CRON_SECRET>"; anything else is refused, and with no CRON_SECRET set the route refuses everyone, so it can never
 * be run by a visitor. (The original route also cleaned the App Hub's Cab Booking tables; those are not part of this module.)
 */
export async function GET(req: Request) {
  if (!isVercelCron(req)) return new NextResponse("Unauthorized", { status: 401 });
  if (!(await moduleOn("approvals"))) return NextResponse.json({ ok: true, skipped: "Approvals is switched off" });
  try {
    const removed = await deleteOrphanUploads();
    console.log(`[cron] removed ${removed.files} abandoned upload(s), ${removed.bytes} bytes`);
    return NextResponse.json({ ok: true, ...removed });
  } catch (e) {
    console.error("[cron] upload clean-up failed:", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
