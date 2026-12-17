import { NextResponse } from "next/server";
import { peopleByIds } from "@/lib/recruitment/host-adapter";
import { interviewByCalendarToken, interviewCalendar } from "@/lib/recruitment/interviews";

/**
 * "Add to Calendar" from an interview email: the interview's calendar file (interview.ics), for the interviewer and the candidate alike
 * (no sign-in: the token in the link is the key). A cancelled interview gives the cancellation, which removes the event.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const iv = await interviewByCalendarToken(token);
    if (!iv) return new NextResponse("Not found", { status: 404 });
    const who = (await peopleByIds([iv.interviewerId])).get(iv.interviewerId);
    const ics = interviewCalendar(iv, { name: who?.name ?? iv.interviewerName, email: who?.email ?? "" });
    const cancelled = iv.status === "cancelled";
    return new NextResponse(ics, {
      headers: {
        "content-type": `text/calendar; charset=utf-8; method=${cancelled ? "CANCEL" : "REQUEST"}`,
        "content-disposition": `attachment; filename="${cancelled ? "interview-cancelled" : "interview"}.ics"`,
        "cache-control": "private, no-store",
        "x-robots-tag": "noindex",
      },
    });
  } catch {
    return new NextResponse("The calendar file is not available right now.", { status: 502 });
  }
}
