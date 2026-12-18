import { NextResponse } from "next/server";
import { assertRecruiter, checkDepartment, HttpError, RecError, UUID_RE } from "@/lib/recruitment/dal";
import { getOffer, letterBytes } from "@/lib/recruitment/offers";
import { StorageError } from "@/lib/recruitment/storage";

export const maxDuration = 60;

/** An offer letter, for recruiters of its department (made first when there is none yet). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const u = await assertRecruiter();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return new NextResponse("Not found", { status: 404 });
    const o = await getOffer(id);
    if (!o) return new NextResponse("Not found", { status: 404 });
    checkDepartment(u, o.departmentId);
    const bytes = await letterBytes(o, { id: u.id, name: u.name });
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="Offer letter - ${o.candidateName.replace(/["\\]/g, "")}.pdf"`, "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof HttpError) return new NextResponse(e.message, { status: e.status });
    if (e instanceof RecError || e instanceof StorageError) return new NextResponse(e.message, { status: 502 });
    return new NextResponse("Error", { status: 500 });
  }
}
