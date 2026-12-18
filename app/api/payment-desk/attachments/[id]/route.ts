/**
 * GET /api/payment-desk/attachments/[id]: shows (or, with ?download=1, saves) one file attached to a request: the tax invoice,
 * purchase order, bills ... The file is streamed from private storage after the same visibility check as the request itself
 * (`canViewRequest`); the storage address never reaches the browser and the route never redirects to it.
 *
 * Anyone who may not see the request, another organisation's file and ids that do not exist all answer 404 (never 403), so ids
 * cannot be probed. Without file storage on this copy of the app (no Blob token, e.g. on localhost) it answers 503 with a plain
 * sentence, like /api/files/[id].
 */
import { get } from "@/lib/storage";
import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { paAttachments, paRequests } from "@/db/schema-payadv";
import { canViewRequest } from "@/lib/payadv/access/request-scope";
import { routeAllowPa } from "@/lib/payadv/context";
import { REQUEST_FILE_PERMISSIONS, attachmentContentType, contentDisposition } from "@/lib/payadv/finance/files";
import { blobAuth, blobConfigured } from "@/lib/blob";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => NextResponse.json({ error: "This file could not be found." }, { status: 404 });

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa([...REQUEST_FILE_PERMISSIONS]);
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { id } = await params;
  if (!UUID_RE.test(id)) return notFound();

  // The file's own organisation AND its request's organisation must both be the person's.
  const [file] = await db.select().from(paAttachments).where(and(eq(paAttachments.id, id), eq(paAttachments.orgId, ctx.org.id)));
  if (!file) return notFound();
  const [row] = await db.select().from(paRequests).where(and(eq(paRequests.id, file.requestId), eq(paRequests.orgId, ctx.org.id)));
  if (!row || !(await canViewRequest(db, ctx, row))) return notFound();

  if (!blobConfigured()) return new Response("File storage isn't set up on this copy of the app.", { status: 503 });
  const blob = await get(file.blobPathname, { access: "private", ...blobAuth() }).catch((error) => {
    console.error("payadv attachment get", error);
    return null;
  });
  if (!blob || blob.statusCode !== 200) return new Response("This file is no longer available.", { status: 404 });

  const download = request.nextUrl.searchParams.get("download") === "1";
  return new Response(blob.stream, {
    headers: {
      "Content-Type": attachmentContentType(file.fileName),
      "Content-Length": String(blob.blob.size),
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", file.fileName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
