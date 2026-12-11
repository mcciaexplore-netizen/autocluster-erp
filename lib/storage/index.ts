/**
 * The one file-storage layer. Every server-side read, write, delete and browser-upload ticket goes through here,
 * so the storage service can change in one place: Vercel Blob today, Amazon S3 later (set STORAGE_PROVIDER and add
 * the S3 branch below; nothing else in the app imports a storage library).
 *
 * The functions keep @vercel/blob's names and shapes, so callers read the same as before.
 * Plain module (no Next.js imports) so scripts like db:reset can use it too.
 */
import { del as blobDel, get as blobGet, head as blobHead, put as blobPut } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken as blobClientToken, handleUpload as blobHandleUpload } from "@vercel/blob/client";

export type { HandleUploadBody } from "@vercel/blob/client";

/** Which storage service this copy of the app uses. Only "vercel-blob" is built so far. */
export function storageProvider(): string {
  return (process.env.STORAGE_PROVIDER || "vercel-blob").trim().toLowerCase();
}

function check(): void {
  const p = storageProvider();
  if (p !== "vercel-blob") throw new Error(`File storage "${p}" isn't built yet. Use STORAGE_PROVIDER=vercel-blob.`);
}

export const put: typeof blobPut = (...args) => (check(), blobPut(...args));
export const get: typeof blobGet = (...args) => (check(), blobGet(...args));
export const head: typeof blobHead = (...args) => (check(), blobHead(...args));
export const del: typeof blobDel = (...args) => (check(), blobDel(...args));
/** Issues a short-lived ticket so the browser can send a large file straight to storage. */
export const handleUpload: typeof blobHandleUpload = (...args) => (check(), blobHandleUpload(...args));
/** A ticket for one browser upload to a path the server chose (website attachments). */
export const generateClientTokenFromReadWriteToken: typeof blobClientToken = (...args) => (check(), blobClientToken(...args));
