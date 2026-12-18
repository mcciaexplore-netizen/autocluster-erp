/**
 * File storage settings. All files are PRIVATE: they're only served through /api/files/[id]
 * after a sign-in check, and the raw storage link is never shown.
 *
 * Vercel Blob (the default): BLOB_READ_WRITE_TOKEN (needed for browser uploads). It is passed explicitly
 * so the library doesn't prefer Vercel's short-lived project sign-in, which only works on Vercel.
 * Amazon S3 (STORAGE_PROVIDER=s3): S3_BUCKET and S3_REGION; AWS credentials come from the standard chain
 * (see lib/storage/provider.ts). The names below keep "blob" so callers stay the same whichever service is used.
 * Plain module (no Next.js imports) so scripts like db:reset can use it too.
 */
import type { BlobEnv } from "./files";
import { isS3, requiredStorageSettings, s3Bucket } from "./storage/provider";

/** Marker handed out instead of a Blob token when S3 is used: not a secret, only "storage is set up". lib/storage ignores it. */
export const S3_TOKEN_MARKER = "s3";

/**
 * Vercel Blob: the read-write token. Amazon S3: a non-secret marker when S3_BUCKET is set, so the existing
 * `if (!blobToken())` checks keep meaning "storage is set up" (the S3 branch of lib/storage ignores the token).
 */
export function blobToken(): string | undefined {
  if (isS3()) return s3Bucket() ? S3_TOKEN_MARKER : undefined;
  return process.env.BLOB_READ_WRITE_TOKEN || undefined;
}

export function blobConfigured(): boolean {
  return !!blobToken();
}

/** Credentials for every storage call (Vercel Blob's token; nothing for S3, which uses the AWS credential chain). */
export function blobAuth() {
  if (isS3()) return {};
  const token = blobToken();
  return token ? { token } : {};
}

/** Which folder this copy of the app writes to. APP_ENV (live, preview or local) wins, for hosts other than Vercel (AWS). */
export function blobEnv(): BlobEnv {
  const app = process.env.APP_ENV;
  if (app === "live" || app === "preview" || app === "local") return app;
  if (process.env.VERCEL_ENV === "production") return "live";
  if (process.env.VERCEL_ENV === "preview") return "preview";
  return "local";
}

/** The "not set up" sentence for the chosen provider, naming the missing setting(s). */
export function storageNotSetMessage(): string {
  return `File uploads aren't set up yet (${requiredStorageSettings().join(", ")} is missing). Please ask the person who set up the app.`;
}

/**
 * Read once when the module loads. On the server it names the chosen provider's setting; in the browser
 * (where STORAGE_PROVIDER is not visible) it keeps the Vercel Blob wording.
 */
export const BLOB_NOT_SET_MESSAGE = storageNotSetMessage();
