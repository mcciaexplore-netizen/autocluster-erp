/** Reads an uploaded file of Documents and NABL from private storage. The caller has already checked that the person may have it. */
import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { files } from "@/db/schema";
import { blobAuth, blobConfigured } from "@/lib/blob";
import { stampPdf } from "@/lib/documents/stamp";
import { get } from "@/lib/storage";

export async function readDocFile(fileId: string): Promise<{ bytes: Uint8Array; mime: string; name: string } | null> {
  if (!blobConfigured()) return null;
  const [f] = await db.select().from(files).where(eq(files.id, fileId));
  if (!f) return null;
  const blob = await get(f.blobPath, { access: "private", ...blobAuth() }).catch(() => null);
  if (!blob || blob.statusCode !== 200) return null;
  return { bytes: new Uint8Array(await new Response(blob.stream).arrayBuffer()), mime: f.mime, name: f.fileName };
}

/** A PDF that is locked or damaged cannot carry the words at its foot, so it is refused when it is added, not when somebody needs it. */
export async function refuseUnprintable(fileId: string) {
  const f = await readDocFile(fileId);
  if (!f || f.mime !== "application/pdf") return;
  try {
    await stampPdf(f.bytes, "test");
  } catch {
    throw new UserFacingError("This PDF is locked with a password or damaged, so a copy cannot carry its words at the foot. Please save it again as an ordinary PDF and upload that.");
  }
}
