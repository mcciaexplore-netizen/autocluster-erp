import "server-only";
import type { AprFile } from "../types";
import { notConnectedRead, notConnectedWrite } from "./not-connected";

/**
 * Store: uploaded files, kept in the database in the original (apr_files: one record per file; apr_file_chunks: its bytes in slices of at
 * most CHUNK_BYTES, keyed by (file_id, idx), cascade-deleted with the file). NOT CONNECTED: a write throws, a read of a file answers
 * "no such file" / "no bytes". File bytes are never faked. Used by lib/approvals/files.ts and lib/approvals/cleanup.ts.
 */

/** What startUpload records about a file. The id, `attached` (false) and the creation time are the database's. */
export type FileRecordInsert = Pick<AprFile, "uploadedBy" | "fileName" | "mime" | "size" | "chunkCount">;
/** What is stored for one file's slices: how many, and how many bytes in all. */
export type FileChunkSummary = { fileId: string; parts: number; bytes: number };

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
  void input;
  return notConnectedWrite("files.insertFileRecord");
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
  void fileId;
  return notConnectedRead("files.getFileRecord", null);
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
  void ids;
  return notConnectedRead("files.listFileRecords", []);
}

/**
 * Stores one slice of a file. Sending the same slice again replaces it (unique (file_id, idx)), so a retry after a dropped connection is safe.
 * The bytes are stored as binary (the original sends them base64 through `decode(..., 'base64')`).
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
  void fileId;
  void index;
  void bytes;
  return notConnectedWrite("files.upsertFileChunk");
}

/**
 * For each of the files, how many slices are stored and how many bytes in all (files with no slice are absent). Used to check an upload
 * finished: parts must equal the file's chunkCount and bytes its size.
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
  void ids;
  return notConnectedRead("files.summariseFileChunks", []);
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
  void fileIds;
  return notConnectedWrite("files.claimUnattachedFiles");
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
  void fileIds;
  return notConnectedWrite("files.setFilesUnattached");
}

/**
 * One stored slice of a file (null: that slice is not stored). Read one at a time so a 10 MB file is never held in memory whole.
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
  void fileId;
  void index;
  return notConnectedRead("files.readFileChunk", null);
}

/**
 * Deletes the uploads that were never attached to a request and are older than the given number of hours; their slices go with them
 * (apr_file_chunks cascades). A file any request points at (apr_attachments.storage_key = the file's id) is never touched, even if its
 * `attached` flag were wrong. Returns the size in bytes of each file removed.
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
  void olderThanHours;
  return notConnectedWrite("files.deleteOrphanFileRecords");
}
