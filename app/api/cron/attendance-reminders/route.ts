/**
 * Attendance's check-in and check-out reminders. Vercel Cron calls this every 15 minutes in office hours (vercel.json) with
 * "Authorization: Bearer $CRON_SECRET"; anyone else is refused (lib/cron-auth.ts; with no CRON_SECRET the route refuses everyone).
 * Each person gets each reminder at most once a day (lib/attendance/jobs.ts).
 */
import { NextResponse } from "next/server";
import { isVercelCron } from "@/lib/cron-auth";
import { sendReminders } from "@/lib/attendance/jobs";

export const maxDuration = 300;

export async function GET(req: Request) {
  if (!isVercelCron(req)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  try {
    const result = await sendReminders();
    console.log(`[cron] attendance reminders: ${result.checkIn} check-in, ${result.checkOut} check-out${result.skipped ? ` (${result.skipped})` : ""}`);
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[cron] attendance reminders failed:", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
