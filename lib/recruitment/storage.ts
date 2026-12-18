import "server-only";
import { BlobNotFoundError, del, get, head, list, put } from "@vercel/blob";
import { BLOB_NOT_SET_MESSAGE, blobAuth, blobConfigured, blobEnv } from "@/lib/blob";

/**
 * File storage for Recruitment: the ERP's private Vercel Blob store (lib/blob.ts), the same one the order, job and Attendance files use.
 * Nothing is public. (The App Hub used a private Supabase Storage bucket, recruitment-files: same rules, different store.) An applicant's
 * browser uploads the resume straight to Blob with a short-lived ticket from /api/recruitment/upload (so Vercel's 4.5 MB request limit does
 * not apply); recruiters get files back only through /api/recruitment/resume/[id] and /api/recruitment/offers/[id]/letter, after the server
 * has checked who asks; the storage address never reaches a browser. Without BLOB_READ_WRITE_TOKEN everything else in the module works
 * and only the steps that need a file say so, with the ERP's usual message.
 *
 * Keys (stored in rec_candidates.resume_url, the "file" of a form answer and rec_offers.offer_letter_url, as before):
 *   <env>/recruitment/resumes/<candidate id>/resume.<ext>          (and .../<question id>.<ext> for a form's file questions)
 *   <env>/recruitment/offers/<offer id>/offer-letter.pdf
 * where <env> is live, preview or local (lib/blob.ts blobEnv()), so a copy of the app never touches another copy's files.
 */

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;

export class StorageError extends Error {}

/** The folder of this copy of the app (live, preview or local). */
export const recFolder = () => `${blobEnv()}/recruitment/`;
export const resumeKey = (uploadId: string, name: string) => `${recFolder()}resumes/${uploadId}/${name}`;
export const offerLetterKey = (offerId: string) => `${recFolder()}offers/${offerId}/offer-letter.pdf`;

/** Throws a friendly StorageError when the store is not set up. */
export function assertStorage(): void {
  if (!blobConfigured()) throw new StorageError(BLOB_NOT_SET_MESSAGE);
}
export const storageConfigured = () => blobConfigured();

/** The object as a stream (with its size and type), or null when it is no longer in storage. */
export async function openObject(storageKey: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number; contentType: string } | null> {
  assertStorage();
  try {
    const r = await get(storageKey, { access: "private", ...blobAuth() });
    if (!r || r.statusCode !== 200) return null;
    return { stream: r.stream, size: r.blob.size, contentType: r.blob.contentType };
  } catch (e) {
    if (e instanceof BlobNotFoundError) return null;
    throw new StorageError("File storage could not be reached. Please try again.");
  }
}

/** The object's bytes (the server reads a resume for AI screening), or null when it is not there. */
export async function readObject(storageKey: string, maxBytes = MAX_RESUME_BYTES): Promise<Uint8Array | null> {
  const obj = await openObject(storageKey);
  if (!obj) return null;
  if (obj.size > maxBytes) throw new StorageError("The file is too large to read.");
  try {
    return new Uint8Array(await new Response(obj.stream).arrayBuffer());
  } catch {
    throw new StorageError("File storage could not be reached. Please try again.");
  }
}

/** Saves bytes the server made (an offer letter), replacing what was there. */
export async function writeObject(storageKey: string, bytes: Uint8Array, contentType: string): Promise<void> {
  assertStorage();
  try {
    await put(storageKey, Buffer.from(bytes), { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true, ...blobAuth() });
  } catch {
    throw new StorageError("File storage refused to save the file. Please try again.");
  }
}

/** Whether an object is there (the browser has finished uploading the resume). */
export async function objectExists(storageKey: string): Promise<boolean> {
  assertStorage();
  try {
    await head(storageKey, blobAuth());
    return true;
  } catch (e) {
    if (e instanceof BlobNotFoundError) return false;
    throw new StorageError("File storage could not be checked. Please try again.");
  }
}

/** Removes objects. Missing ones are fine. Never throws: a file left behind is only wasted space. */
export async function removeObjects(storageKeys: string[]): Promise<void> {
  if (!blobConfigured() || !storageKeys.length) return;
  try {
    await del(storageKeys, blobAuth());
  } catch {
    // ignored: see above
  }
}

/** For the Settings page, if it ever asks: whether the store answers. */
export async function checkStorage(): Promise<{ ok: boolean; message: string }> {
  if (!blobConfigured()) return { ok: false, message: `Not set up: ${BLOB_NOT_SET_MESSAGE}` };
  try {
    await list({ prefix: recFolder(), limit: 1, ...blobAuth() });
    return { ok: true, message: "Connected: the ERP's private file storage (Vercel Blob)." };
  } catch {
    return { ok: false, message: "File storage could not be reached with the current token." };
  }
}

/** Resume files people may upload, by extension, with the type stored. */
export const RESUME_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export const resumeExt = (fileName: string): string | null => {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  return ext in RESUME_TYPES ? ext : null;
};

/** Files a form's file questions may take, by extension, with the type stored (the resume types and images). */
export const EXTRA_TYPES: Record<string, string> = { ...RESUME_TYPES, png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
