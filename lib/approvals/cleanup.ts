import "server-only";
import * as store from "./store/files";

/** How long an upload may wait to be attached to a request before it is deleted. A form left open over lunch still works. */
const ORPHAN_AFTER_HOURS = 24;

/**
 * Deletes uploads that were never attached to a request (the person closed the form, or the upload was abandoned), older than
 * ORPHAN_AFTER_HOURS. Their parts go with them (apr_file_chunks cascades). A file any request points at is never touched, even if its
 * "attached" flag were wrong. Returns how many files and bytes were removed.
 */
export async function deleteOrphanUploads(): Promise<{ files: number; bytes: number }> {
  const rows = await store.deleteOrphanFileRecords(ORPHAN_AFTER_HOURS);
  return { files: rows.length, bytes: rows.reduce((n, r) => n + Number(r.size), 0) };
}
