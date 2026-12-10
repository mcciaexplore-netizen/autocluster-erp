/**
 * Server-side checks of files uploaded straight to Blob storage. The browser only SAYS what it
 * uploaded (name, size, path); this looks at the stored file itself: the metadata must match, the type
 * and size must be allowed, and the first bytes must really be a PDF / JPEG / PNG (a renamed file is refused).
 *
 * Pure apart from the injected `BlobInspector`, so it is unit-tested with a fake; the real one is
 * `vercelBlobInspector()` in ./blob-inspector.ts.
 */

export const ALLOWED_UPLOAD_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** True when the first bytes of a file are the signature of the declared content type. */
export function signatureMatches(contentType: string, bytes: Uint8Array): boolean {
  if (contentType === "application/pdf") return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
  if (contentType === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === "image/png") return bytes.length >= 8 && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
  return false;
}

export interface BlobMetadata {
  pathname: string;
  url: string;
  size: number;
  contentType: string;
}

/** What the verification needs from Blob storage. */
export interface BlobInspector {
  /** Metadata of the stored file; rejects when it does not exist. */
  head(pathname: string): Promise<BlobMetadata>;
  /** The first `count` bytes of the stored file; rejects when it cannot be read. */
  firstBytes(pathname: string, count: number): Promise<Uint8Array>;
}

/** Only the fields the check looks at: any upload record with a blob reference qualifies (e.g. a vendor request's standalone MSME document). */
export type VerifiableUpload = {
  fileName: string;
  blobPathname: string;
  blobUrl: string;
  sizeBytes: number;
};

export interface VerifyOptions {
  /** Largest single file in bytes (org setting maxFileMb). */
  maxFileBytes: number;
  /** PDF only (false) or PDF, JPEG and PNG (true, the default: every non-Advance upload of the original allowed images). */
  allowImages?: boolean;
  /** When set (pa/<orgId>/), every file must live under it: one organisation can never point at another's files. */
  pathPrefix?: string;
}

function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(1);
}

/** Returns a sentence for the person about the first file that fails, or null when all are fine. */
export async function verifyUploadedAttachments(uploads: readonly VerifiableUpload[], inspector: BlobInspector, options: VerifyOptions): Promise<string | null> {
  const allowImages = options.allowImages ?? true;
  for (const upload of uploads) {
    if (options.pathPrefix && !upload.blobPathname.startsWith(options.pathPrefix)) {
      return `Uploaded file "${upload.fileName}" is not in your organisation's storage. Please attach it again.`;
    }
    let metadata: BlobMetadata;
    try {
      metadata = await inspector.head(upload.blobPathname);
    } catch {
      return `Could not verify the uploaded file "${upload.fileName}". Please attach it again.`;
    }
    if (metadata.pathname !== upload.blobPathname || metadata.url !== upload.blobUrl || metadata.size !== upload.sizeBytes) {
      return `Uploaded file metadata for "${upload.fileName}" does not match Blob storage.`;
    }
    const allowedTypes: readonly string[] = allowImages ? ALLOWED_UPLOAD_CONTENT_TYPES : ["application/pdf"];
    if (metadata.size > options.maxFileBytes || !allowedTypes.includes(metadata.contentType)) {
      return `"${upload.fileName}" must be a ${allowImages ? "PDF, JPEG, or PNG" : "PDF"} no larger than ${megabytes(options.maxFileBytes)} MB.`;
    }
    let bytes: Uint8Array;
    try {
      bytes = await inspector.firstBytes(upload.blobPathname, 8);
    } catch {
      return `Could not verify the uploaded file "${upload.fileName}". Please attach it again.`;
    }
    if (!signatureMatches(metadata.contentType, bytes)) {
      return `"${upload.fileName}" is not a valid ${metadata.contentType === "application/pdf" ? "PDF" : "image"} file.`;
    }
  }
  return null;
}
