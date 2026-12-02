/**
 * Files a website visitor attaches (CAD drawings, résumés), mirroring the website's rules: these
 * extensions, up to 25 MB. The ERP picks the storage path, makes the `files` row (kind WEBSITE) and
 * hands back a short-lived upload ticket; the visitor's browser sends the file straight to private
 * Blob storage (server functions only accept about 4.5 MB). The website keeps only a random token.
 * When an enquiry names the token, the file is checked in storage before it is attached.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { head } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { files, websiteFiles } from "@/db/schema";
import { UserFacingError } from "@/db/quote-writer";
import { blobAuth, blobToken } from "@/lib/blob";
import { safeFileName, type BlobEnv } from "@/lib/files";

export const WEBSITE_MAX_FILE_BYTES = 25 * 1024 * 1024;

/** The website's accepted extensions, with the type each is stored as. */
export const WEBSITE_FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  dwg: "application/octet-stream",
  dxf: "application/octet-stream",
  step: "application/octet-stream",
  stp: "application/octet-stream",
  iges: "application/octet-stream",
  igs: "application/octet-stream",
  zip: "application/zip",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const extOf = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");

/** A plain reason the file can't be accepted, or null. */
export function websiteFileProblem(f: { fileName: string; size: number }): string | null {
  const ext = extOf(f.fileName);
  if (!WEBSITE_FILE_TYPES[ext]) return `${ext ? `.${ext} files` : "Files with no extension"} can't be attached. Please use PDF, DWG, DXF, STEP, IGES, ZIP, PNG, JPG, DOC or DOCX.`;
  if (f.size <= 0) return "This file is empty. Please choose another one.";
  if (f.size > WEBSITE_MAX_FILE_BYTES) return "This file is larger than 25 MB. Please choose a smaller one.";
  return null;
}

export interface SignedUpload {
  /** What the website keeps and later sends with the enquiry. */
  token: string;
  /** Where the browser uploads to (with `access: "private"`). */
  uploadPath: string;
  /** The short-lived ticket for @vercel/blob/client `put`. */
  clientToken: string;
  contentType: string;
  expiresAt: string;
}

/** Registers a file the visitor is about to upload, and returns its upload ticket. */
export async function signWebsiteUpload(db: DB, f: { fileName: string; size: number }, env: BlobEnv, now: Date): Promise<SignedUpload> {
  const problem = websiteFileProblem(f);
  if (problem) throw new UserFacingError(problem);
  const rw = blobToken();
  if (!rw) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  const contentType = WEBSITE_FILE_TYPES[extOf(f.fileName)];
  const uploadPath = `${env}/website/${randomUUID()}/${safeFileName(f.fileName)}`;
  const expires = now.getTime() + 15 * 60 * 1000;
  const clientToken = await generateClientTokenFromReadWriteToken({
    token: rw,
    pathname: uploadPath,
    maximumSizeInBytes: WEBSITE_MAX_FILE_BYTES,
    validUntil: expires,
    addRandomSuffix: false,
    allowOverwrite: false,
  });
  const token = randomBytes(24).toString("base64url");
  await db.transaction(async (tx) => {
    const [file] = await tx
      .insert(files)
      .values({ kind: "WEBSITE", blobPath: uploadPath, fileName: f.fileName.slice(0, 200), size: f.size, mime: contentType, uploadedAt: now })
      .returning({ id: files.id });
    await tx.insert(websiteFiles).values({ token, fileId: file.id, createdAt: now });
  });
  return { token, uploadPath, clientToken, contentType, expiresAt: new Date(expires).toISOString() };
}

/**
 * The files behind these tokens, after checking each one really reached storage.
 * `exists` is replaceable for tests. Throws a plain message when a file is missing.
 */
export async function confirmWebsiteFiles(
  db: DB,
  tokens: string[],
  now: Date,
  exists: (blobPath: string) => Promise<{ size: number } | null> = async (p) => {
    const b = await head(p, blobAuth()).catch(() => null);
    return b ? { size: b.size } : null;
  },
): Promise<{ token: string; fileId: string; fileName: string }[]> {
  const wanted = [...new Set(tokens.filter(Boolean))];
  if (!wanted.length) return [];
  const rows = await db
    .select({ token: websiteFiles.token, fileId: websiteFiles.fileId, confirmedAt: websiteFiles.confirmedAt, blobPath: files.blobPath, fileName: files.fileName })
    .from(websiteFiles)
    .innerJoin(files, eq(files.id, websiteFiles.fileId))
    .where(inArray(websiteFiles.token, wanted));
  const missing = new UserFacingError("An attached file didn't finish uploading. Please attach it again and send the form once more.");
  if (rows.length !== wanted.length) throw missing;
  for (const r of rows) {
    if (r.confirmedAt) continue;
    const found = await exists(r.blobPath);
    if (!found) throw missing;
    await db.update(websiteFiles).set({ confirmedAt: now }).where(eq(websiteFiles.token, r.token));
    await db.update(files).set({ size: found.size }).where(eq(files.id, r.fileId));
  }
  return rows.map((r) => ({ token: r.token, fileId: r.fileId, fileName: r.fileName }));
}
