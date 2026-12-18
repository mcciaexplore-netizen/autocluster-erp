/**
 * The server-side check of the documents a refund points at (the original's `verifyUploadedAttachments(documents,
 * true)`): each file must really be in THIS organisation's storage folder, match the metadata the browser sent,
 * be a PDF / JPEG / PNG within the size limit, and start with the signature of its type.
 *
 * Where file storage is not set up (a copy of the app on localhost has no BLOB_READ_WRITE_TOKEN) nothing could
 * have been uploaded, so a refund WITH documents is refused with ERP1's own plain message, and one without
 * documents is not touched at all.
 */
import { blobConfigured, BLOB_NOT_SET_MESSAGE } from "../../blob";
import { paBlobPrefix } from "../attachments/client-upload";
import { verifyUploadedAttachments, type BlobInspector, type VerifiableUpload } from "../attachments/verify-uploaded";

export type DocumentVerifier = (orgId: string, documents: readonly VerifiableUpload[], maxFileBytes: number) => Promise<string | null>;

/** The real verifier (reads Blob storage). `inspector` is for tests; the app passes nothing. */
export async function verifyRefundDocuments(orgId: string, documents: readonly VerifiableUpload[], maxFileBytes: number, inspector?: BlobInspector): Promise<string | null> {
  if (!documents.length) return null;
  if (!blobConfigured()) return BLOB_NOT_SET_MESSAGE;
  const real = inspector ?? (await import("../attachments/blob-inspector")).vercelBlobInspector();
  return verifyUploadedAttachments(documents, real, { maxFileBytes, pathPrefix: paBlobPrefix(orgId) });
}
