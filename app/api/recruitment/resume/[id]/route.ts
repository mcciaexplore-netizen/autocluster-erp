import { NextResponse, type NextRequest } from "next/server";
import { getCandidate } from "@/lib/recruitment/candidates";
import { assertRecruiter, checkDepartment, HttpError, UUID_RE } from "@/lib/recruitment/dal";
import { openObject, StorageError } from "@/lib/recruitment/storage";

/**
 * A candidate's resume, for recruiters of its department: streamed from the ERP's private file storage after the check (the storage address
 * never reaches the browser; the App Hub redirected to a 60-second signed link). ?view=1 opens it in the browser, otherwise it downloads;
 * ?field=<question id> gives a file attached to one of the form's questions.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const u = await assertRecruiter();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return new NextResponse("Not found", { status: 404 });
    const c = await getCandidate(id);
    if (!c) return new NextResponse("Not found", { status: 404 });
    checkDepartment(u, c.departmentId);
    const inline = req.nextUrl.searchParams.get("view") === "1";
    const field = req.nextUrl.searchParams.get("field");
    let key: string;
    let name: string;
    if (field) {
      const a = c.responses[field];
      if (!a?.file) return new NextResponse("No file", { status: 404 });
      key = a.file;
      name = a.value;
    } else {
      if (!c.resumeUrl) return new NextResponse("No resume", { status: 404 });
      key = c.resumeUrl;
      name = `${c.name} - resume.${c.resumeUrl.split(".").pop()}`;
    }
    const obj = await openObject(key);
    if (!obj) return new NextResponse("That file is no longer in storage.", { status: 404 });
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "");
    return new NextResponse(obj.stream, {
      headers: {
        "content-type": obj.contentType,
        "content-length": String(obj.size),
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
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
