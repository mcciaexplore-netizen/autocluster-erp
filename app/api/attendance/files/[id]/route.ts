import { NextResponse, type NextRequest } from "next/server";
import { HttpError, assertMember } from "@/lib/attendance/dal";
import { leaveAttachmentFor } from "@/lib/attendance/approvals";
import { openObject, StorageError } from "@/lib/attendance/storage";

// A leave request's supporting document, for its owner, the person it was sent to, or HR: streamed from the ERP's private file storage after
// the check (the storage address never reaches the browser; the App Hub redirected to a signed link). Shown in the page, not downloaded,
// unless ?download=1. The id is the leave request's.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const u = await assertMember();
    const { id } = await params;
    const f = await leaveAttachmentFor({ id: u.id, hr: u.admin }, id);
    if (!f) return new NextResponse("Not found", { status: 404 });
    const obj = await openObject(f.key);
    if (!obj) return new NextResponse("That file is no longer in storage.", { status: 404 });
    const download = req.nextUrl.searchParams.get("download") === "1";
    const ascii = f.name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
    return new NextResponse(obj.stream, {
      headers: {
        "content-type": obj.contentType,
        "content-length": String(obj.size),
        "content-disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof HttpError) return new NextResponse(e.message, { status: e.status });
    if (e instanceof StorageError) return new NextResponse(e.message, { status: 502 });
    return new NextResponse("Error", { status: 500 });
  }
}
