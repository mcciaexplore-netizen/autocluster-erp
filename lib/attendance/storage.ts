import "server-only";
import { BlobNotFoundError, del, get, head, list } from "@vercel/blob";
import { BLOB_NOT_SET_MESSAGE, blobAuth, blobConfigured, blobEnv } from "@/lib/blob";

/**
 * File storage for the documents attached to leave requests: the ERP's private Vercel Blob store (lib/blob.ts), the same one the order and
 * job files use. Nothing is public. Browsers upload straight to Blob with a short-lived ticket from /api/attendance/files/upload (so
 * Vercel's 4.5 MB request limit does not apply) and get a file back only through /api/attendance/files/[id], after the server has checked
 * who is asking; the storage address never reaches a browser. (The App Hub used a private Supabase Storage bucket: same rules, different
 * store.) Without BLOB_READ_WRITE_TOKEN the module works as usual and only attaching a document is refused, with the ERP's usual message.
 */

export class StorageError extends Error {}

/** Where one person's leave documents live: tied to their id, so nobody can attach (or ask for) someone else's. */
export const leaveFolder = (userId: string) => `${blobEnv()}/attendance/leave/${userId}/`;

/** Throws a friendly StorageError when the store is not set up. */
export function assertStorage(): void {
  if (!blobConfigured()) throw new StorageError(BLOB_NOT_SET_MESSAGE);
}

/** The stored object's size in bytes, or null when it is not there (yet). */
export async function objectSize(storageKey: string): Promise<number | null> {
  assertStorage();
  try {
    const h = await head(storageKey, blobAuth());
    return h.size;
  } catch (e) {
    if (e instanceof BlobNotFoundError) return null;
    throw new StorageError("File storage could not be checked. Please try again.");
  }
}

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

/** Removes objects. Missing ones are fine. Never throws: a file left behind is only wasted space. */
export async function removeObjects(storageKeys: string[]): Promise<void> {
  if (!blobConfigured() || !storageKeys.length) return;
  try {
    await del(storageKeys, blobAuth());
  } catch {
    // ignored: see above
  }
}

/** For Settings: whether the store answers. */
export async function checkStorage(): Promise<{ ok: boolean; message: string }> {
  if (!blobConfigured()) return { ok: false, message: `Not set up: ${BLOB_NOT_SET_MESSAGE}` };
  try {
    await list({ prefix: `${blobEnv()}/attendance/`, limit: 1, ...blobAuth() });
    return { ok: true, message: "Connected: the ERP's private file storage (Vercel Blob)." };
  } catch {
    return { ok: false, message: "File storage could not be reached with the current token." };
  }
}
