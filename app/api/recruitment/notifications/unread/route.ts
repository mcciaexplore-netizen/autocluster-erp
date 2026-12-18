import { NextResponse } from "next/server";
import { HttpError, assertRecruiter } from "@/lib/recruitment/dal";
import { unreadNotices } from "@/lib/recruitment/host-adapter";

// How many unread notices the person has, for the bell in the Recruitment frame (it asks now and then while a page is open). ERP addition:
// the App Hub's bell was the hub's own.
export async function GET() {
  try {
    const u = await assertRecruiter();
    return NextResponse.json({ count: await unreadNotices(u.id) }, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    if (e instanceof HttpError) return new NextResponse(e.message, { status: e.status });
    return new NextResponse("Error", { status: 500 });
  }
}
