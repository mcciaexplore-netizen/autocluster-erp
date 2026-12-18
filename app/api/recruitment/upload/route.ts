/**
 * Hands an applicant's browser a short-lived upload ticket so a resume (or a file for one of the form's file questions, up to 10 MB) goes
 * straight to the ERP's private Vercel Blob store (server functions only accept about 4.5 MB). It replaces the App Hub's signed Supabase
 * upload link, which startPublicUpload handed out to anyone holding the form's link. The same rule here: no sign-in, but the request must
 * carry the token of an application form that is open (clientPayload {token, uploadId}), and the ticket is for exactly one file:
 *   <env>/recruitment/resumes/<uploadId>/resume.<pdf|doc|docx>   or   .../<id of one of this form's file questions>.<pdf|doc|docx|png|jpg|jpeg>
 * where <uploadId> is a new id (never one that already belongs to a candidate, so nobody can add to or replace an existing application's
 * files). Nothing is public: the file can only be read back by recruiters through /api/recruitment/resume/[id].
 */
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { BLOB_NOT_SET_MESSAGE, blobToken } from "@/lib/blob";
import { UUID_RE } from "@/lib/recruitment/dal";
import { db, rowsOf } from "@/lib/recruitment/db";
import { formByToken } from "@/lib/recruitment/forms";
import { EXTRA_TYPES, MAX_RESUME_BYTES, RESUME_TYPES, recFolder } from "@/lib/recruitment/storage";
import { sql } from "drizzle-orm";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { "cache-control": "private, no-store" } });

export async function POST(request: Request) {
  const token = blobToken();
  if (!token) return bad(BLOB_NOT_SET_MESSAGE, 503);

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return bad("Bad request.");
  }
  // We never ask Blob to call us back (it could not reach a local computer anyway).
  if (body?.type !== "blob.generate-client-token") return bad("Bad request.");

  try {
    const result = await handleUpload({
      token,
      request,
      body,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        let payload: { token?: unknown; uploadId?: unknown };
        try {
          payload = JSON.parse(clientPayload ?? "") as { token?: unknown; uploadId?: unknown };
        } catch {
          throw new Error("Invalid upload");
        }
        const form = typeof payload.token === "string" ? await formByToken(payload.token) : null;
        if (!form || !form.isActive) throw new Error("Invalid upload");
        const uploadId = typeof payload.uploadId === "string" ? payload.uploadId : "";
        if (!UUID_RE.test(uploadId)) throw new Error("Invalid upload");
        // Exactly <folder>/resumes/<uploadId>/<name>.<ext>: no other folder, no sub-folders, no "..".
        const folder = `${recFolder()}resumes/${uploadId}/`;
        if (!pathname.startsWith(folder) || pathname.includes("..")) throw new Error("Invalid upload");
        const file = pathname.slice(folder.length);
        const m = /^([A-Za-z0-9_-]{1,40})\.([a-z]{3,4})$/.exec(file);
        if (!m) throw new Error("Invalid upload");
        const [, name, ext] = m;
        const type = name === "resume" ? RESUME_TYPES[ext] : form.fields.some((f) => f.id === name && f.type === "file") ? EXTRA_TYPES[ext] : undefined;
        if (!type) throw new Error("Invalid upload");
        // An id that already belongs to a candidate is closed: files of an existing application cannot be added to or replaced.
        const [taken] = rowsOf<{ id: string }>(await db.execute(sql`select id from rec_candidates where id = ${uploadId}::uuid`));
        if (taken) throw new Error("Invalid upload");
        return { allowedContentTypes: [type], maximumSizeInBytes: MAX_RESUME_BYTES, addRandomSuffix: false, validUntil: Date.now() + 10 * 60 * 1000 };
      },
    });
    return NextResponse.json(result, { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    console.error("[recruitment] upload token:", e instanceof Error ? e.message : "unknown error");
    return bad("We couldn't start the upload. Please reload the page and try again.");
  }
}
