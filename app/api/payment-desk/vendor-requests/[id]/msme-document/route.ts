/**
 * The MSME document a submitter attached to a vendor request, for Finance (`vendors.manage`).
 *
 * The file is private: it is read from storage here, on the server, and streamed through this signed-in
 * route. Its storage address never reaches the browser. A request of another organisation, a request
 * without a document, an id that is not a request, and a stored value that is not a file under the
 * person's own organisation folder (`pa/<orgId>/`) all answer 404 (never 403), so ids can't be probed.
 *
 * Without file storage (BLOB_READ_WRITE_TOKEN missing: a copy of the app on localhost) this answers 503
 * with a plain message, exactly like ERP1's own /api/files/[id] route: nothing could have been uploaded there.
 */
import { get } from "@/lib/storage";
import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { paVendorRequests } from "@/db/schema-payadv";
import { blobAuth, blobConfigured } from "@/lib/blob";
import { routeAllowPa } from "@/lib/payadv/context";
import { msmeBlobPathname, msmeContentType } from "@/lib/payadv/vendor-review/vendor-requests";


const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa("vendors.manage");
  if (gate.denied) return gate.denied;
  const { id } = await params;
  if (!UUID_RE.test(id)) return notFound();

  const orgId = gate.ctx.org.id;
  const [request] = await db
    .select({ msmeDocumentUrl: paVendorRequests.msmeDocumentUrl })
    .from(paVendorRequests)
    .where(and(eq(paVendorRequests.id, id), eq(paVendorRequests.orgId, orgId)))
    .limit(1);
  if (!request?.msmeDocumentUrl) return notFound();
  const pathname = msmeBlobPathname(orgId, request.msmeDocumentUrl);
  if (!pathname) return notFound();

  if (!blobConfigured()) return Response.json({ error: "File storage isn't set up on this copy of the app." }, { status: 503 });
  const result = await get(pathname, { access: "private", ...blobAuth() }).catch((e) => {
    console.error("msme document get", e);
    return null;
  });
  if (!result || result.statusCode !== 200) return Response.json({ error: "Could not fetch document" }, { status: 502 });

  return new Response(result.stream, {
    status: 200,
    headers: {
      "Content-Type": msmeContentType(request.msmeDocumentUrl),
      "Content-Disposition": 'inline; filename="msme-document"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
