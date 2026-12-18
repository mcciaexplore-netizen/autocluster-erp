/**
 * GET /api/payment-desk/refunds/[id]/documents/[index]: one supporting document of a refund, streamed from private
 * storage through this signed-in route (the port of the original's authority and Finance document routes; one route
 * for both sides). `?download=1` saves it instead of showing it.
 *
 * Who may open it: the refund's submitter, the authority it names, an assigned approver of one of its levels
 * (or someone who has acted on it), and Finance (`refunds.view`), all inside the refund's own organisation. Anyone
 * else, another organisation's refund, an id or number that does not exist, and a stored file that is not under the
 * organisation's own storage folder all answer 404 (never 403), so ids can't be probed. The storage address never
 * reaches the browser. Without file storage (no BLOB_READ_WRITE_TOKEN: localhost) it answers 503 with a plain message.
 */
import { get } from "@/lib/storage";
import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { isRefundId } from "@/db/payadv/refund-writer";
import { paRefundRequests } from "@/db/schema-payadv";
import { paBlobPrefix } from "@/lib/payadv/attachments/client-upload";
import { blobAuth, blobConfigured } from "@/lib/blob";
import { routeAllowPa } from "@/lib/payadv/context";
import { REFUND_VIEW_PERMISSIONS, canViewRefund } from "@/lib/payadv/refund/access";
import { contentDispositionFor, documentContentType, parseDocumentIndex } from "@/lib/payadv/refund/documents";

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; index: string }> }) {
  const gate = await routeAllowPa(REFUND_VIEW_PERMISSIONS);
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { id, index } = await params;
  const position = parseDocumentIndex(index);
  if (!isRefundId(id) || position === null) return notFound();

  const [refund] = await db
    .select()
    .from(paRefundRequests)
    .where(and(eq(paRefundRequests.id, id), eq(paRefundRequests.orgId, ctx.org.id)));
  if (!refund || !(await canViewRefund(db, ctx, refund))) return notFound();
  const document = refund.documents[position];
  // Never read a file outside this organisation's own storage folder, whatever the row says.
  if (!document || !document.blobPathname.startsWith(paBlobPrefix(ctx.org.id)) || document.blobPathname.includes("..")) return notFound();

  if (!blobConfigured()) return NextResponse.json({ error: "File storage isn't set up on this copy of the app." }, { status: 503 });
  const result = await get(document.blobPathname, { access: "private", ...blobAuth() }).catch((error) => {
    console.error("refund document get", error);
    return null;
  });
  if (!result || result.statusCode !== 200) return NextResponse.json({ error: "Could not fetch document" }, { status: 502 });

  const download = request.nextUrl.searchParams.get("download") === "1";
  return new NextResponse(result.stream, {
    headers: {
      "Content-Type": documentContentType(document.fileName),
      "Content-Disposition": contentDispositionFor(download ? "attachment" : "inline", document.fileName),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
