/**
 * Attendance's check-in and check-out reminders. Vercel Cron calls this every 15 minutes in office hours (vercel.json) with
 * "Authorization: Bearer $CRON_SECRET"; anyone else is refused (lib/cron-auth.ts; with no CRON_SECRET the route refuses everyone).
 * Each person gets each reminder at most once a day (lib/attendance/jobs.ts).
 */
import { NextResponse } from "next/server";
import { isVercelCron } from "@/lib/cron-auth";
import { sendReminders } from "@/lib/attendance/jobs";
import { moduleOn } from "@/lib/module-switches";

export const maxDuration = 300;

export async function GET(req: Request) {
  if (!isVercelCron(req)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  // Settings > Modules: with Attendance off, no reminders go out.
  if (!(await moduleOn("attendance"))) return NextResponse.json({ ok: true, skipped: "Attendance is switched off" }, { headers: { "Cache-Control": "no-store" } });
  try {
    const result = await sendReminders();
    console.log(`[cron] attendance reminders: ${result.checkIn} check-in, ${result.checkOut} check-out${result.skipped ? ` (${result.skipped})` : ""}`);
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[cron] attendance reminders failed:", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
