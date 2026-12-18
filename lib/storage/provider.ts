/**
 * Which storage service this copy of the app uses, and its settings (names only, never printed).
 * Plain module with no storage library in it, so lib/blob.ts (also imported by browser components) can use it.
 *
 *   STORAGE_PROVIDER  unset or "vercel-blob" (the default) | "s3"
 *   Vercel Blob:      BLOB_READ_WRITE_TOKEN
 *   Amazon S3:        S3_BUCKET (required), S3_REGION (default ap-south-1); credentials from the standard AWS chain
 *                     (instance / task role, or AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY when set).
 *                     S3_ENDPOINT: only for testing against MinIO / LocalStack (path-style addresses); empty on AWS.
 */

export const PROVIDERS = ["vercel-blob", "s3"] as const;
export type StorageProviderName = (typeof PROVIDERS)[number];

/** Which storage service this copy of the app uses (lower-case). Anything other than PROVIDERS is refused by lib/storage. */
export function storageProvider(env: Record<string, string | undefined> = process.env): string {
  return (env.STORAGE_PROVIDER || "vercel-blob").trim().toLowerCase();
}

export function isS3(env: Record<string, string | undefined> = process.env): boolean {
  return storageProvider(env) === "s3";
}

export function s3Bucket(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.S3_BUCKET?.trim() || undefined;
}

export function s3Region(env: Record<string, string | undefined> = process.env): string {
  return env.S3_REGION?.trim() || "ap-south-1";
}

/** Another S3-compatible server (MinIO, LocalStack) for tests only; unset on AWS, where the SDK picks Amazon's address. */
export function s3Endpoint(env: Record<string, string | undefined> = process.env): string | undefined {
  return env.S3_ENDPOINT?.trim() || undefined;
}

/** The setting names this provider needs before anything can be stored. */
export function requiredStorageSettings(env: Record<string, string | undefined> = process.env): string[] {
  return isS3(env) ? ["S3_BUCKET"] : ["BLOB_READ_WRITE_TOKEN"];
}
