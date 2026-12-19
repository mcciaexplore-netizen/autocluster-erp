import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { files } from "@/db/schema";
import { blobAuth, blobConfigured } from "@/lib/blob";
import { get } from "@/lib/storage";

/**
 * A signature picture as a data address, so it can be drawn on the sheet and in the PDF whoever opens the quotation (the file itself
 * is served only to people who may open that kind of file). null when none was uploaded, it is not a picture, or storage is not set up.
 */
export async function signatureDataUrl(fileId: string): Promise<string | null> {
  try {
    const [f] = await db.select().from(files).where(eq(files.id, fileId));
    if (!f || !/^image\/(png|jpeg)$/.test(f.mime) || !blobConfigured()) return null;
    const blob = await get(f.blobPath, { access: "private", ...blobAuth() });
    if (!blob || blob.statusCode !== 200) return null;
    const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
    if (bytes.length > 2_000_000) return null;
    return `data:${f.mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}
