/**
 * The emailed Recommending Authority link: a document of the request the token belongs to (the authority never signs in).
 * Only attachments of THAT request, in that request's organisation; an unknown or expired token, or an id from elsewhere, is
 * the same "not found". The file is streamed from private storage; its storage address never reaches the browser.
 */
import { get } from "@/lib/storage";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { loadAuthorityLinkAttachment } from "@/db/payadv/authority-writer";
import { blobAuth, blobConfigured } from "@/lib/blob";
import { moduleOn } from "@/lib/module-switches";

const contentTypeFor = (fileName: string) => (/\.jpe?g$/i.test(fileName) ? "image/jpeg" : /\.png$/i.test(fileName) ? "image/png" : "application/pdf");

/** Keeps the original file name (including non-ASCII names) without letting quotes or line breaks break the header. */
const contentDisposition = (kind: "inline" | "attachment", fileName: string) =>
  `${kind}; filename="${fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;

export async function GET(req: Request, { params }: { params: Promise<{ token: string; attachmentId: string }> }) {
  if (!(await moduleOn("payment-desk"))) return NextResponse.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } }); // Settings > Modules: Payment Desk off
  const { token, attachmentId } = await params;
  const attachment = await loadAuthorityLinkAttachment(db, token, attachmentId);
  if (!attachment) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!blobConfigured()) return NextResponse.json({ error: "File storage isn't set up on this copy of the app." }, { status: 503 });

  const blob = await get(attachment.blobPathname, { access: "private", ...blobAuth() }).catch(() => null);
  if (!blob || blob.statusCode !== 200) return NextResponse.json({ error: "Could not fetch attachment" }, { status: 502 });

  const download = new URL(req.url).searchParams.get("download") === "1";
  return new NextResponse(blob.stream, {
    status: 200,
    headers: {
      "Content-Type": contentTypeFor(attachment.fileName),
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", attachment.fileName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
