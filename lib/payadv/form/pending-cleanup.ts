import "server-only";
import { z } from "zod";
import { isValidPendingUploadPath } from "@/lib/payadv/attachments/client-upload";
import { deleteStoredFiles } from "./blob-cleanup";
import { CLEANUP_MAX_PATHNAMES } from "./upload-ticket";

const cleanupSchema = z.object({ pathnames: z.array(z.string().max(1024)).max(CLEANUP_MAX_PATHNAMES) });

/**
 * Removes pending uploads the person no longer needs (a replaced file, a failed submission), ported from the original's
 * POST /api/attachments/cleanup (app/api/attachments/cleanup/route.ts:7-19): at most 10 pathnames, each deleted best effort.
 * The original accepted any path under its one pending-uploads prefix; here the path must be inside THIS organisation's
 * pending-uploads folder (organisation isolation), otherwise the whole request is refused with the original's message.
 */
export async function cleanupPendingUploads(orgId: string, body: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = cleanupSchema.safeParse(body);
  if (!parsed.success || parsed.data.pathnames.some((pathname) => !isValidPendingUploadPath(orgId, pathname))) return { ok: false, error: "Invalid cleanup request." };
  await deleteStoredFiles(parsed.data.pathnames);
  return { ok: true };
}
