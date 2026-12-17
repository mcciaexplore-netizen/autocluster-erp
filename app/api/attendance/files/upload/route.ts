/**
 * Hands the browser a short-lived upload ticket so a leave document (up to 5 MB) goes straight to the ERP's private Vercel Blob store
 * (server functions only accept about 4.5 MB). It replaces the App Hub's signed Supabase upload link. Members of Attendance only, and only
 * to their own folder (lib/attendance/storage.ts leaveFolder); PDF, JPEG, PNG, WebP or HEIC up to 5 MB. The document is attached to the
 * leave request afterwards, by the apply-leave action, which checks the file is there.
 */
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { BLOB_NOT_SET_MESSAGE, blobToken } from "@/lib/blob";
import { ALLOWED_DOC_TYPES, MAX_FILE_BYTES } from "@/lib/attendance/att.manifest";
import { HttpError, assertMember } from "@/lib/attendance/dal";
import { leaveFolder } from "@/lib/attendance/storage";

export async function POST(request: Request) {
  let me;
  try {
    me = await assertMember();
  } catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: "Error" }, { status: 500 });
  }
  const token = blobToken();
  if (!token) return NextResponse.json({ error: BLOB_NOT_SET_MESSAGE }, { status: 503 });

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  // We never ask Blob to call us back (it could not reach a local computer anyway).
  if (body.type !== "blob.generate-client-token") return NextResponse.json({ error: "Bad request." }, { status: 400 });

  try {
    const result = await handleUpload({
      token,
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        // Only this person's own folder, one file name (no sub-folders, no ".."), as beginLeaveUpload made it.
        const folder = leaveFolder(me.id);
        if (!pathname.startsWith(folder) || pathname.slice(folder.length).includes("/") || pathname.includes("..")) throw new Error("Invalid upload path");
        return { allowedContentTypes: ALLOWED_DOC_TYPES, maximumSizeInBytes: MAX_FILE_BYTES, addRandomSuffix: false, validUntil: Date.now() + 10 * 60 * 1000 };
      },
    });
    return NextResponse.json(result);
  } catch (e) {
    console.error("[attendance] upload token:", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json({ error: "We couldn't start the upload. Please try again." }, { status: 400 });
  }
}
