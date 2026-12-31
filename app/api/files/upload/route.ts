/**
 * Hands the browser a short-lived upload ticket so files up to 10 MB go straight to Vercel Blob
 * (server functions only accept about 4.5 MB). Signed-in users only; PDF/JPG/PNG up to 10 MB.
 * The file is registered afterwards by the registerUpload server action.
 */
import { handleUpload, type HandleUploadBody } from "@/lib/storage";
import { can, canAny } from "@/lib/auth/can";
import { signedInUser } from "@/lib/auth/guard";
import { BLOB_NOT_SET_MESSAGE, blobEnv, blobToken } from "@/lib/blob";
import { ALLOWED_FILE_TYPES, CRM_ALLOWED_CONTENT_TYPES, CRM_MAX_FILE_BYTES, isValidUploadPath, MAX_FILE_BYTES } from "@/lib/files";

class NotAllowed extends Error {}

export async function POST(request: Request) {
  const me = await signedInUser();
  if (!me) return Response.json({ error: "Please sign in first." }, { status: 401 });
  const token = blobToken();
  if (!token) return Response.json({ error: BLOB_NOT_SET_MESSAGE }, { status: 503 });

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return Response.json({ error: "Bad request." }, { status: 400 });
  }
  // We never ask Blob to call us back (it couldn't reach a local computer anyway).
  if (body.type !== "blob.generate-client-token") return Response.json({ error: "Bad request." }, { status: 400 });

  try {
    const result = await handleUpload({
      token,
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        if (!isValidUploadPath(pathname, blobEnv())) throw new Error("Invalid upload path");
        // Each folder needs the permission for that kind of file.
        const folder = pathname.split("/")[1];
        const ok = folder === "po" ? can(me, "orders.po") : folder === "invoice" ? can(me, "orders.billing") : folder === "bill" ? can(me, "inventory.receive") : folder === "crm" ? canAny(me, ["crm.edit", "lab.prepare", "lab.feasibility", "lab.settings", "invoicing.so", "invoicing.settings", "purchase.request", "purchase.vendors", "purchase.quotes", "purchase.grn", "maintenance.equipment", "maintenance.calibration", "maintenance.amc"]) : canAny(me, ["planning.book", "planning.operate"]);
        if (!ok) throw new NotAllowed("Your role does not let you add files here. Ask your admin if you need it.");
        // CRM files (enquiry attachments, certificates, NDAs) may also be Word, Excel, ZIP and CAD files, up to 50 MB.
        const crm = folder === "crm";
        return {
          allowedContentTypes: crm ? [...CRM_ALLOWED_CONTENT_TYPES] : [...ALLOWED_FILE_TYPES],
          maximumSizeInBytes: crm ? CRM_MAX_FILE_BYTES : MAX_FILE_BYTES,
          addRandomSuffix: true,
          validUntil: Date.now() + 10 * 60 * 1000,
        };
      },
    });
    return Response.json(result);
  } catch (e) {
    if (e instanceof NotAllowed) return Response.json({ error: e.message }, { status: 403 });
    console.error("upload token", e);
    return Response.json({ error: "We couldn't start the upload. Please try again." }, { status: 400 });
  }
}
