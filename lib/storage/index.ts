/**
 * The one file-storage layer. Every server-side read, write, delete and browser-upload ticket goes through here,
 * so the storage service can change in one place: Vercel Blob (the default) or Amazon S3 (STORAGE_PROVIDER=s3,
 * see lib/storage/s3.ts). Nothing else in the app imports a storage library.
 *
 * The functions keep @vercel/blob's names and shapes, so callers read the same whichever service is used.
 * Plain module (no Next.js imports) so scripts like db:reset can use it too.
 */
import { del as blobDel, get as blobGet, head as blobHead, put as blobPut } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken as blobClientToken, handleUpload as blobHandleUpload } from "@vercel/blob/client";
import { PROVIDERS, storageProvider } from "./provider";
import { s3ClientToken, s3Del, s3Get, s3HandleUpload, s3Head, s3Put } from "./s3";

export type { HandleUploadBody } from "@vercel/blob/client";
export { storageProvider } from "./provider";

/** Which branch to use; anything unknown is refused with a plain message. */
function pick(): "vercel-blob" | "s3" {
  const p = storageProvider();
  if (!(PROVIDERS as readonly string[]).includes(p)) {
    throw new Error(`File storage "${p}" isn't built. Use STORAGE_PROVIDER=vercel-blob (the default) or STORAGE_PROVIDER=s3.`);
  }
  return p as "vercel-blob" | "s3";
}

export const put: typeof blobPut = (...args) => (pick() === "s3" ? s3Put(...args) : blobPut(...args));
export const get: typeof blobGet = (...args) => (pick() === "s3" ? s3Get(...args) : blobGet(...args));
export const head: typeof blobHead = (...args) => (pick() === "s3" ? s3Head(...args) : blobHead(...args));
export const del: typeof blobDel = (...args) => (pick() === "s3" ? s3Del(...args) : blobDel(...args));
/** Issues a short-lived ticket so the browser can send a large file straight to storage. */
export const handleUpload: typeof blobHandleUpload = (...args) => (pick() === "s3" ? s3HandleUpload(...args) : blobHandleUpload(...args));
/**
 * A ticket for one browser upload to a path the server chose (website attachments). With S3 this is an `s3:` ticket
 * holding a presigned POST form instead of a Blob client token (see s3ClientToken).
 */
export const generateClientTokenFromReadWriteToken: typeof blobClientToken = (...args) =>
  pick() === "s3" ? s3ClientToken(...args) : blobClientToken(...args);
