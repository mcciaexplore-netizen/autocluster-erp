import "server-only";
import { del } from "@/lib/storage";
import { blobAuth, blobConfigured } from "@/lib/blob";

/**
 * Deletes stored files after the fact (a failed submission's uploads, the files a correction replaced). Best effort:
 * a failure is logged and never reaches the person. Without a storage token (a local computer) there is nothing to delete.
 */
export async function deleteStoredFiles(pathnames: readonly string[]): Promise<void> {
  if (!pathnames.length || !blobConfigured()) return;
  const results = await Promise.allSettled(pathnames.map((pathname) => del(pathname, blobAuth())));
  for (const result of results) if (result.status === "rejected") console.error("[Payment Desk] could not delete a stored file", result.reason);
}
