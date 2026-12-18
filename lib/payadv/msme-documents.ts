/**
 * The two reference documents of the MSME request email to a new vendor: the MCA notification (PDF) and the Non-MSME
 * declaration template (Word). An administrator uploads them in Settings > Payment Desk set-up > Organisation; they are kept in
 * private file storage (Vercel Blob or Amazon S3, lib/storage) and their storage paths in the organisation's settings JSON
 * (pa_organizations.settings.msmeDocuments, a key the numeric settings screen keeps untouched). The email attaches them from
 * storage and submitters download them through /api/payment-desk/msme-documents/[kind] after a sign-in check.
 *
 * Until a document is uploaded, the form and the email say so in plain words instead of failing.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { UserFacingError } from "@/db/quote-writer";
import { paOrganizations } from "@/db/schema-payadv";
import { blobAuth, blobConfigured, blobEnv, storageNotSetMessage } from "@/lib/blob";
import { del, get, put } from "@/lib/storage";

export const MSME_DOCUMENT_KINDS = ["notification", "declaration"] as const;
export type MsmeDocumentKind = (typeof MSME_DOCUMENT_KINDS)[number];

export const isMsmeDocumentKind = (v: string): v is MsmeDocumentKind => (MSME_DOCUMENT_KINDS as readonly string[]).includes(v);

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const MSME_DOCUMENTS: Record<MsmeDocumentKind, { label: string; help: string; extensions: string[]; accept: string; sentAs: string; missing: string }> = {
  notification: {
    label: "MCA notification",
    help: "The Ministry of Corporate Affairs notification about MSME payments. A PDF.",
    extensions: ["pdf"],
    accept: ".pdf,application/pdf",
    sentAs: "MCA-Notification",
    missing: "Ask your administrator to upload the MCA notification in Payment Desk settings.",
  },
  declaration: {
    label: "Non-MSME declaration template",
    help: "The declaration a vendor signs when it is not an MSME. A Word file (or a PDF).",
    extensions: ["docx", "doc", "pdf"],
    accept: ".docx,.doc,.pdf",
    sentAs: "Non-MSME-Declaration-Template",
    missing: "Ask your administrator to upload the Non-MSME declaration template in Payment Desk settings.",
  },
};

/** Largest file accepted (it is attached to every MSME email, and the upload passes through one server request). */
export const MSME_DOCUMENT_MAX_BYTES = 4 * 1024 * 1024;

const SETTINGS_KEY = "msmeDocuments";

const storedSchema = z.object({ path: z.string().min(1), fileName: z.string().min(1), size: z.number().int().nonnegative(), uploadedAt: z.string() });
export type StoredMsmeDocument = z.infer<typeof storedSchema>;
export type MsmeDocuments = Partial<Record<MsmeDocumentKind, StoredMsmeDocument>>;

const extOf = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

/** The uploaded documents named in the organisation's settings JSON (anything unreadable counts as not uploaded). */
export function readMsmeDocuments(settings: unknown): MsmeDocuments {
  const raw = settings && typeof settings === "object" ? (settings as Record<string, unknown>)[SETTINGS_KEY] : null;
  const out: MsmeDocuments = {};
  if (!raw || typeof raw !== "object") return out;
  for (const kind of MSME_DOCUMENT_KINDS) {
    const one = storedSchema.safeParse((raw as Record<string, unknown>)[kind]);
    if (one.success) out[kind] = one.data;
  }
  return out;
}

/** The name the file has when attached or downloaded, e.g. "MCA-Notification.pdf". */
export function msmeDocumentFileName(kind: MsmeDocumentKind, doc: Pick<StoredMsmeDocument, "fileName">): string {
  return `${MSME_DOCUMENTS[kind].sentAs}.${extOf(doc.fileName) || "pdf"}`;
}

export const msmeDocumentContentType = (fileName: string) => TYPES[extOf(fileName)] ?? "application/octet-stream";

/** A plain reason the file can't be used, or null. */
export function msmeDocumentProblem(kind: MsmeDocumentKind, f: { fileName: string; size: number }): string | null {
  const d = MSME_DOCUMENTS[kind];
  if (!d.extensions.includes(extOf(f.fileName))) return `The ${d.label} must be ${kind === "notification" ? "a PDF file" : "a Word file (.docx or .doc) or a PDF"}.`;
  if (f.size <= 0) return "This file is empty. Please choose another one.";
  if (f.size > MSME_DOCUMENT_MAX_BYTES) return "This file is larger than 4 MB. Please choose a smaller one.";
  return null;
}

/**
 * Stores a newly uploaded document privately and records it in the organisation's settings (replacing the earlier one, whose
 * file is then removed from storage). Throws UserFacingError for anything the person can fix.
 */
export async function saveMsmeDocument(db: DB, orgId: string, kind: MsmeDocumentKind, file: { fileName: string; bytes: Buffer }, now = new Date()): Promise<{ stored: StoredMsmeDocument; replaced: StoredMsmeDocument | null }> {
  const fileName = file.fileName.trim().slice(0, 200);
  const problem = msmeDocumentProblem(kind, { fileName, size: file.bytes.length });
  if (problem) throw new UserFacingError(problem);
  if (!blobConfigured()) throw new UserFacingError(storageNotSetMessage());
  const path = `${blobEnv()}/payment-desk/msme/${orgId}/${kind}-${randomUUID()}.${extOf(fileName)}`;
  await put(path, file.bytes, { access: "private", addRandomSuffix: false, allowOverwrite: false, contentType: msmeDocumentContentType(fileName), ...blobAuth() });
  const stored: StoredMsmeDocument = { path, fileName, size: file.bytes.length, uploadedAt: now.toISOString() };
  const replaced = await db.transaction(async (tx) => {
    const [org] = await tx.select({ settings: paOrganizations.settings }).from(paOrganizations).where(eq(paOrganizations.id, orgId)).for("update");
    if (!org) throw new UserFacingError("This organisation could not be found. Please refresh the page.");
    const settings = org.settings ?? {};
    const before = readMsmeDocuments(settings);
    const kept = settings[SETTINGS_KEY] && typeof settings[SETTINGS_KEY] === "object" ? (settings[SETTINGS_KEY] as Record<string, unknown>) : {};
    await tx
      .update(paOrganizations)
      .set({ settings: { ...settings, [SETTINGS_KEY]: { ...kept, [kind]: stored } } })
      .where(eq(paOrganizations.id, orgId));
    return before[kind] ?? null;
  });
  if (replaced && replaced.path !== path) await del(replaced.path, blobAuth()).catch(() => {});
  return { stored, replaced };
}

/** Opens a stored document for streaming, or null when it can't be read. */
export async function openMsmeDocument(doc: StoredMsmeDocument): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null> {
  if (!blobConfigured()) return null;
  const r = await get(doc.path, { access: "private", ...blobAuth() }).catch((e) => {
    console.error("msme document get", e);
    return null;
  });
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return { stream: r.stream, size: r.blob?.size ?? doc.size };
}

export type MsmeAttachments = { ok: true; attachments: { filename: string; content: Buffer }[] } | { ok: false; status: number; error: string };

/** Both documents as email attachments, or the plain message to show (not uploaded yet: which one to ask for). */
export async function loadMsmeAttachments(settings: unknown): Promise<MsmeAttachments> {
  const docs = readMsmeDocuments(settings);
  const attachments: { filename: string; content: Buffer }[] = [];
  for (const kind of MSME_DOCUMENT_KINDS) {
    const doc = docs[kind];
    if (!doc) return { ok: false, status: 409, error: MSME_DOCUMENTS[kind].missing };
    const opened = await openMsmeDocument(doc);
    if (!opened) return { ok: false, status: 500, error: "Could not load the reference documents. Please try again." };
    attachments.push({ filename: msmeDocumentFileName(kind, doc), content: Buffer.from(await new Response(opened.stream).arrayBuffer()) });
  }
  return { ok: true, attachments };
}
