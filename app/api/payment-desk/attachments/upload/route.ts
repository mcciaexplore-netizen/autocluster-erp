/**
 * Upload tickets for the request forms (and the refund form): the browser asks here for a short-lived ticket and sends
 * the file straight to private Vercel Blob storage. Signed-in people with the "submit requests" permission only; the
 * file must go to a path inside their own organisation's pending-uploads folder (see lib/payadv/form/upload-ticket.ts).
 *
 * Without BLOB_READ_WRITE_TOKEN (a copy of the app on a local computer) this answers 503 with a plain message, exactly
 * like ERP1's own /api/files/upload route: files cannot be uploaded there.
 */
import { routeAllowPa } from "@/lib/payadv/context";
import { fileLimitsFrom } from "@/lib/payadv/attachments/limits";
import { issueUploadTicket } from "@/lib/payadv/form/upload-ticket";

export async function POST(request: Request) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  return issueUploadTicket({ request, orgId: ctx.org.id, maxFileBytes: fileLimitsFrom(ctx.settings).maxFileBytes, rateKey: `${ctx.org.id}:${ctx.user.id}` });
}
