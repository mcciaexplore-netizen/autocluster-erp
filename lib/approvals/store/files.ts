import "server-only";
import type { AprFile } from "../types";
import { and, eq, inArray, sql } from "drizzle-orm";
import { BLOB_NOT_SET_MESSAGE, blobAuth, blobConfigured, blobEnv } from "@/lib/blob";
import { del, get, put } from "@/lib/storage";
import { ApprovalsError } from "../errors";
import { aprFileChunks, aprFiles, db } from "./db";

/**
 * Store: uploaded files. apr_files holds one record per file; its bytes are cut into slices of at most CHUNK_BYTES, and each slice is kept
 * in the ERP's private file storage (lib/storage, at `<env>/approvals/<file id>/<index>`), with a row in apr_file_chunks (keyed by
 * (file_id, idx), cascade-deleted with the file) saying its size and where it is stored. (The original kept the bytes in the database.)
 * Used by lib/approvals/files.ts and lib/approvals/cleanup.ts.
 */

/** What startUpload records about a file. The id, `attached` (false) and the creation time are the database's. */
export type FileRecordInsert = Pick<AprFile, "uploadedBy" | "fileName" | "mime" | "size" | "chunkCount">;
/** What is stored for one file's slices: how many, and how many bytes in all. */
export type FileChunkSummary = { fileId: string; parts: number; bytes: number };

/** Where one slice of a file is kept in file storage. */
function chunkPath(fileId: string, index: number): string {
  return `${blobEnv()}/approvals/${fileId}/${index}`;
}

/**
 * Makes the record of a file about to be uploaded (attached = false) and returns its id and slice count.
 *
 * @original files.ts startUpload
 * ```ts
 * const [row] = await db
 *   .insert(aprFiles)
 *   .values({ uploadedBy: actor.id, fileName: input.fileName, mime: mimeFor(input.fileName), size: input.size, chunkCount: chunkCountFor(input.size) })
 *   .returning({ id: aprFiles.id, chunkCount: aprFiles.chunkCount });
 * ```
 */
export async function insertFileRecord(input: FileRecordInsert): Promise<{ id: string; chunkCount: number }> {
  const [row] = await db.insert(aprFiles).values(input).returning({ id: aprFiles.id, chunkCount: aprFiles.chunkCount });
  return row;
}

/**
 * One file's record by id (null: none).
 *
 * @original files.ts putChunk, getStoredFile
 * ```ts
 * const [file] = await db.select().from(aprFiles).where(eq(aprFiles.id, fileId));
 * const [f] = await db.select().from(aprFiles).where(eq(aprFiles.id, fileId));
 * ```
 */
export async function getFileRecord(fileId: string): Promise<AprFile | null> {
  const [f] = await db.select().from(aprFiles).where(eq(aprFiles.id, fileId));
  return f ?? null;
}

/**
 * The records of several files by id.
 *
 * @original files.ts checkFilesReady
 * ```ts
 * const files = await db.select().from(aprFiles).where(inArray(aprFiles.id, ids));
 * ```
 */
export async function listFileRecords(ids: string[]): Promise<AprFile[]> {
  return db.select().from(aprFiles).where(inArray(aprFiles.id, ids));
}

/**
 * Stores one slice of a file. Sending the same slice again replaces it (the stored part is overwritten and the row is unique on
 * (file_id, idx)), so a retry after a dropped connection is safe. The bytes go to the ERP's private file storage at
 * `<env>/approvals/<file id>/<index>`; the row keeps their size and that path (the original kept the bytes in the row, sent base64
 * through `decode(..., 'base64')`). Throws a 503 ApprovalsError when file storage is not set up.
 *
 * @original files.ts putChunk
 * ```ts
 * const data = sql`decode(${bytes.toString("base64")}, 'base64')` as unknown as string;
 * await db
 *   .insert(aprFileChunks)
 *   .values({ fileId, idx: index, data })
 *   .onConflictDoUpdate({ target: [aprFileChunks.fileId, aprFileChunks.idx], set: { data } });
 * ```
 */
export async function upsertFileChunk(fileId: string, index: number, bytes: Buffer): Promise<void> {
  if (!blobConfigured()) throw new ApprovalsError(BLOB_NOT_SET_MESSAGE, 503);
  const storagePath = chunkPath(fileId, index);
  await put(storagePath, bytes, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/octet-stream", ...blobAuth() });
  await db
    .insert(aprFileChunks)
    .values({ fileId, idx: index, size: bytes.length, storagePath })
    .onConflictDoUpdate({ target: [aprFileChunks.fileId, aprFileChunks.idx], set: { size: bytes.length, storagePath } });
}

/**
 * For each of the files, how many slices are stored and how many bytes in all (files with no slice are absent). Used to check an upload
 * finished: parts must equal the file's chunkCount and bytes its size. Bytes are the sum of the rows' `size` (the original summed
 * `octet_length(data)`; the bytes themselves are in file storage now).
 *
 * @original files.ts checkFilesReady
 * ```ts
 * const stored = await db
 *   .select({ fileId: aprFileChunks.fileId, parts: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(octet_length(${aprFileChunks.data})), 0)::bigint`.mapWith(Number) })
 *   .from(aprFileChunks)
 *   .where(inArray(aprFileChunks.fileId, ids))
 *   .groupBy(aprFileChunks.fileId);
 * ```
 */
export async function summariseFileChunks(ids: string[]): Promise<FileChunkSummary[]> {
  return db
    .select({ fileId: aprFileChunks.fileId, parts: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${aprFileChunks.size}), 0)::bigint`.mapWith(Number) })
    .from(aprFileChunks)
    .where(inArray(aprFileChunks.fileId, ids))
    .groupBy(aprFileChunks.fileId);
}

/**
 * Claims files for a request, in ONE statement: only files not yet attached are marked attached = true, and the ids actually claimed are
 * returned. Two requests submitted at the same moment can never share one upload: the second one's claim returns fewer ids.
 *
 * @original files.ts claimFiles
 * ```ts
 * const got = await db.update(aprFiles).set({ attached: true }).where(and(inArray(aprFiles.id, fileIds), eq(aprFiles.attached, false))).returning({ id: aprFiles.id });
 * ```
 */
export async function claimUnattachedFiles(fileIds: string[]): Promise<{ id: string }[]> {
  return db.update(aprFiles).set({ attached: true }).where(and(inArray(aprFiles.id, fileIds), eq(aprFiles.attached, false))).returning({ id: aprFiles.id });
}

/**
 * Gives claimed files back (attached = false), when the request they were claimed for could not be saved.
 *
 * @original files.ts releaseFiles
 * ```ts
 * await db.update(aprFiles).set({ attached: false }).where(inArray(aprFiles.id, fileIds));
 * ```
 */
export async function setFilesUnattached(fileIds: string[]): Promise<void> {
  await db.update(aprFiles).set({ attached: false }).where(inArray(aprFiles.id, fileIds));
}

/**
 * One stored slice of a file (null: that slice is not stored, or file storage no longer has it). The row says where the slice is; its
 * bytes are read from the ERP's private file storage. Read one at a time so a 10 MB file is never held in memory whole. Throws a 503
 * ApprovalsError when file storage is not set up.
 *
 * @original files.ts readFileStream
 * ```ts
 * const [row] = await db
 *   .select({ b64: sql<string>`encode(${aprFileChunks.data}, 'base64')` })
 *   .from(aprFileChunks)
 *   .where(and(eq(aprFileChunks.fileId, file.id), eq(aprFileChunks.idx, next)));
 * // the original then used Buffer.from(row.b64, "base64")
 * ```
 */
export async function readFileChunk(fileId: string, index: number): Promise<Buffer | null> {
  const [row] = await db
    .select({ storagePath: aprFileChunks.storagePath })
    .from(aprFileChunks)
    .where(and(eq(aprFileChunks.fileId, fileId), eq(aprFileChunks.idx, index)));
  if (!row) return null;
  if (!blobConfigured()) throw new ApprovalsError(BLOB_NOT_SET_MESSAGE, 503);
  const got = await get(row.storagePath, { access: "private", ...blobAuth() });
  if (!got || got.statusCode !== 200) return null;
  return Buffer.from(await new Response(got.stream).arrayBuffer());
}

/**
 * Deletes the uploads that were never attached to a request and are older than the given number of hours; their slices go with them
 * (apr_file_chunks cascades). A file any request points at (apr_attachments.storage_key = the file's id) is never touched, even if its
 * `attached` flag were wrong. Returns the size in bytes of each file removed. The same statement answers where the removed files'
 * slices were stored, and those parts are then deleted from file storage (a storage error is only logged: the records are gone either way).
 *
 * @original cleanup.ts deleteOrphanUploads
 * ```ts
 * const res = (await db.execute(sql`
 *   delete from apr_files f
 *   where f.attached = false
 *     and f.created_at < now() - make_interval(hours => ${ORPHAN_AFTER_HOURS})
 *     and not exists (select 1 from apr_attachments a where a.storage_key = f.id::text)
 *   returning f.size`)) as unknown as { rows: { size: number }[] };
 * ```
 */
export async function deleteOrphanFileRecords(olderThanHours: number): Promise<{ size: number }[]> {
  // One statement, as in the original: the rows go first (the chunk rows cascade), and the same statement answers where their parts
  // were stored (a WITH query reads the table as it was before the statement, so the cascaded chunk rows are still visible to it).
  const res = (await db.execute(sql`
    with gone as (
      delete from apr_files f
      where f.attached = false
        and f.created_at < now() - make_interval(hours => ${olderThanHours})
        and not exists (select 1 from apr_attachments a where a.storage_key = f.id::text)
      returning f.id, f.size
    )
    select gone.size, coalesce((select array_agg(c.storage_path) from apr_file_chunks c where c.file_id = gone.id), '{}'::text[]) as paths
    from gone`)) as unknown as { rows: { size: number; paths: string[] }[] };
  const paths = res.rows.flatMap((r) => r.paths);
  if (paths.length > 0) {
    try {
      await del(paths, blobAuth());
    } catch (e) {
      console.warn("approvals: could not delete the stored parts of removed uploads", e instanceof Error ? e.message : e);
    }
  }
  return res.rows.map((r) => ({ size: Number(r.size) }));
}
