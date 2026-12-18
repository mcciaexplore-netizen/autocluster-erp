/**
 * Files a website visitor attaches (CAD drawings, résumés), mirroring the website's rules: these
 * extensions, up to 25 MB. The ERP picks the storage path, makes the `files` row (kind WEBSITE) and
 * gives the website a random token, which is all the website keeps. When an enquiry names the token,
 * the file is checked in storage before it is attached.
 *
 * How the bytes arrive (works with Vercel Blob and Amazon S3 alike):
 *   - Now: through the website's server, in parts of WEBSITE_UPLOAD_PART_BYTES (2.5 MB), because a Vercel
 *     function accepts only about 4.5 MB per request and each part travels base64-encoded inside the signed
 *     JSON body. receiveWebsiteUpload takes the first part and makes the record; receiveWebsiteUploadPart takes
 *     the rest. Middle parts wait in storage beside the file; the last one joins them and stores the whole file.
 *   - Before (kept for a website that hasn't been updated yet): signWebsiteUpload hands out a short-lived ticket
 *     and the visitor's browser uploads straight to Blob storage. That only works with Vercel Blob.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { del, get, head, put } from "@/lib/storage";
import { generateClientTokenFromReadWriteToken } from "@/lib/storage";
import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import { z } from "zod";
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
  // The Incubation Centre registration's pitch deck ("PDF or PowerPoint").
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const extOf = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");

/** A plain reason the file can't be accepted, or null. */
export function websiteFileProblem(f: { fileName: string; size: number }): string | null {
  const ext = extOf(f.fileName);
  if (!WEBSITE_FILE_TYPES[ext]) return `${ext ? `.${ext} files` : "Files with no extension"} can't be attached. Please use PDF, DWG, DXF, STEP, IGES, ZIP, PNG, JPG, DOC, DOCX, PPT or PPTX.`;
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

/** One part of a file sent through the website's server (2.5 MB: base64 makes it ~3.4 MB, under Vercel's ~4.5 MB request limit). */
export const WEBSITE_UPLOAD_PART_BYTES = 2.5 * 1024 * 1024;

/** A file part inside an upload request: base64 text, read into bytes. */
export const base64Part = z
  .string()
  .min(1, "The file is empty.")
  .max(Math.ceil(WEBSITE_UPLOAD_PART_BYTES / 3) * 4, "This part of the file is too large.")
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, "The file couldn't be read.")
  .transform((s) => Buffer.from(s, "base64"));

/** How many parts a file of this size is sent in. */
export const websiteUploadParts = (size: number) => Math.max(1, Math.ceil(size / WEBSITE_UPLOAD_PART_BYTES));

/** The exact length part `index` must have. */
export const websiteUploadPartLength = (size: number, index: number) => Math.min(WEBSITE_UPLOAD_PART_BYTES, size - index * WEBSITE_UPLOAD_PART_BYTES);

/** Where a part waits until the last one arrives: next to the file, in a folder of its own. */
const partPath = (uploadPath: string, index: number) => `${uploadPath.slice(0, uploadPath.lastIndexOf("/"))}/parts/${index}`;

/** A part that has been sent in for this long without the rest is refused (the visitor attaches the file again). */
const UPLOAD_WINDOW_MS = 60 * 60 * 1000;

export interface ReceivedUpload {
  /** What the website keeps and later sends with the enquiry. */
  token: string;
  /** Parts the whole file is sent in, and how big each one is. */
  parts: number;
  partBytes: number;
  /** True once the whole file is in storage. */
  complete: boolean;
}

const PART_PROBLEM = "Part of the file didn't arrive properly. Please attach it again.";

async function store(path: string, bytes: Buffer, contentType: string) {
  await put(path, bytes, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType, ...blobAuth() });
}

async function readStored(path: string): Promise<Buffer | null> {
  const r = await get(path, { access: "private", ...blobAuth() }).catch(() => null);
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}

/**
 * The first part of a file sent through the website's server: checks the type and size, stores the part
 * (or the whole file, when it fits in one), makes the record and returns the token.
 */
export async function receiveWebsiteUpload(db: DB, f: { fileName: string; size: number; data: Buffer }, env: BlobEnv, now: Date): Promise<ReceivedUpload> {
  const problem = websiteFileProblem(f);
  if (problem) throw new UserFacingError(problem);
  if (f.data.length !== websiteUploadPartLength(f.size, 0)) throw new UserFacingError(PART_PROBLEM);
  const contentType = WEBSITE_FILE_TYPES[extOf(f.fileName)];
  const uploadPath = `${env}/website/${randomUUID()}/${safeFileName(f.fileName)}`;
  const parts = websiteUploadParts(f.size);
  await store(parts === 1 ? uploadPath : partPath(uploadPath, 0), f.data, parts === 1 ? contentType : "application/octet-stream");
  const token = randomBytes(24).toString("base64url");
  await db.transaction(async (tx) => {
    const [file] = await tx
      .insert(files)
      .values({ kind: "WEBSITE", blobPath: uploadPath, fileName: f.fileName.slice(0, 200), size: f.size, mime: contentType, uploadedAt: now })
      .returning({ id: files.id });
    await tx.insert(websiteFiles).values({ token, fileId: file.id, createdAt: now });
  });
  return { token, parts, partBytes: WEBSITE_UPLOAD_PART_BYTES, complete: parts === 1 };
}

/**
 * A later part (index 1, 2, ...) of a file started with receiveWebsiteUpload. Sending the same part again replaces it.
 * The last part joins all the parts, stores the whole file and removes the parts.
 */
export async function receiveWebsiteUploadPart(db: DB, p: { token: string; index: number; data: Buffer }, now: Date): Promise<ReceivedUpload> {
  const [row] = await db
    .select({ blobPath: files.blobPath, size: files.size, mime: files.mime, kind: files.kind, createdAt: websiteFiles.createdAt, confirmedAt: websiteFiles.confirmedAt })
    .from(websiteFiles)
    .innerJoin(files, eq(files.id, websiteFiles.fileId))
    .where(eq(websiteFiles.token, p.token));
  if (!row || row.kind !== "WEBSITE" || row.confirmedAt || now.getTime() - row.createdAt.getTime() > UPLOAD_WINDOW_MS) {
    throw new UserFacingError("This upload has expired. Please attach the file again.");
  }
  const parts = websiteUploadParts(row.size);
  if (!Number.isInteger(p.index) || p.index < 1 || p.index >= parts || p.data.length !== websiteUploadPartLength(row.size, p.index)) {
    throw new UserFacingError(PART_PROBLEM);
  }
  const done = (complete: boolean): ReceivedUpload => ({ token: p.token, parts, partBytes: WEBSITE_UPLOAD_PART_BYTES, complete });
  if (p.index < parts - 1) {
    await store(partPath(row.blobPath, p.index), p.data, "application/octet-stream");
    return done(false);
  }
  const earlier: Buffer[] = [];
  for (let i = 0; i < parts - 1; i++) {
    const b = await readStored(partPath(row.blobPath, i));
    if (!b || b.length !== websiteUploadPartLength(row.size, i)) throw new UserFacingError("Part of the file is missing. Please attach it again.");
    earlier.push(b);
  }
  const whole = Buffer.concat([...earlier, p.data]);
  if (whole.length !== row.size) throw new UserFacingError(PART_PROBLEM);
  await store(row.blobPath, whole, row.mime);
  // Tidy up; a part left behind does no harm (it is private and never attached).
  await del(Array.from({ length: parts - 1 }, (_, i) => partPath(row.blobPath, i)), blobAuth()).catch(() => {});
  return done(true);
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

/**
 * Nightly (app/api/cron/clean-up): website uploads never attached to an enquiry within a day (the visitor gave up, or a
 * part never arrived) are removed: the stored file, any parts waiting next to it, and their records. Attached files
 * (confirmed) are never touched. Returns how many uploads were removed.
 */
export async function cleanUpUnattachedWebsiteUploads(db: DB, now: Date, limit = 200): Promise<number> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const stale = await db
    .select({ token: websiteFiles.token, fileId: files.id, blobPath: files.blobPath, size: files.size })
    .from(websiteFiles)
    .innerJoin(files, eq(files.id, websiteFiles.fileId))
    .where(and(isNull(websiteFiles.confirmedAt), lt(websiteFiles.createdAt, cutoff)))
    .limit(limit);
  if (!stale.length) return 0;
  const paths = stale.flatMap((f) => [f.blobPath, ...Array.from({ length: websiteUploadParts(f.size) }, (_, i) => partPath(f.blobPath, i))]);
  // Storage first: if it fails, the records stay and the next night tries again.
  for (let i = 0; i < paths.length; i += 500) await del(paths.slice(i, i + 500), blobAuth());
  await db.delete(websiteFiles).where(inArray(websiteFiles.token, stale.map((f) => f.token)));
  await db.delete(files).where(inArray(files.id, stale.map((f) => f.fileId)));
  return stale.length;
}
