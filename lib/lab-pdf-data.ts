import { inArray } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db } from "@/db";
import { files } from "@/db/schema";
import { get } from "@/lib/storage";
import { blobAuth, blobConfigured } from "@/lib/blob";
import { photoIdsOf } from "@/lib/lab/content";
import { reportPageCount } from "@/lib/lab/report";
import { signatureDataUrl } from "@/lib/quotes/signature";
import type { ReportView } from "@/lib/lab/views";

/**
 * Pieces the Lab work PDFs need from storage. The report's photos are read here, on the server, after the route has checked the person may
 * see Lab work; only the pictures named in the report itself are read (never an id from the address).
 */

const MAX_PHOTO = 8_000_000;

/** The photos of a report as data addresses (PNG or JPEG only: the PDF library draws nothing else). Missing ones are simply left out. */
export async function photoDataUrls(content: ReportView["content"]): Promise<Record<string, string>> {
  const ids = photoIdsOf(content);
  if (!ids.length || !blobConfigured()) return {};
  const rows = await db.select().from(files).where(inArray(files.id, ids));
  const out: Record<string, string> = {};
  for (const f of rows) {
    if (!/^image\/(png|jpeg)$/.test(f.mime)) continue;
    try {
      const blob = await get(f.blobPath, { access: "private", ...blobAuth() });
      if (!blob || blob.statusCode !== 200) continue;
      const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
      if (bytes.length > MAX_PHOTO) continue;
      out[f.id] = `data:${f.mime};base64,${bytes.toString("base64")}`;
    } catch {
      // A photo that cannot be read is left out; the caption row says "photo not available".
    }
  }
  return out;
}

/** How many pages a rendered PDF really has (the number printed on page one has to match it). */
export async function pagesOf(pdf: Uint8Array): Promise<number> {
  return (await PDFDocument.load(pdf)).getPageCount();
}

export const estimatedPages = (r: ReportView) => reportPageCount(r.content, r.layout.format);

/** The logo and the seal of Settings > Lab work as data addresses (PNG or JPEG), read after the route has checked the permission. */
export async function layoutImages(layout: ReportView["layout"], nablMarkFileId: string | null = null): Promise<{ logo: string | null; seal: string | null; nabl: string | null }> {
  const [logo, seal, nabl] = await Promise.all([layout.logoFileId ? signatureDataUrl(layout.logoFileId) : null, layout.sealFileId ? signatureDataUrl(layout.sealFileId) : null, nablMarkFileId ? signatureDataUrl(nablMarkFileId) : null]);
  return { logo, seal, nabl };
}

/** A name that is safe in a download header. */
export const fileSafe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "document";
