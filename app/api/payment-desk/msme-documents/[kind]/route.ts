/**
 * The two reference documents of the MSME request email (lib/payadv/msme-documents.ts), kind = notification | declaration.
 *
 *   GET   downloads the organisation's uploaded document from private storage (people who submit requests, and administrators).
 *         Not uploaded yet: 404 with the plain "ask your administrator" sentence.
 *   POST  multipart { file }: an administrator (org.settings) uploads or replaces it. Up to 4 MB.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { writeAudit } from "@/db/payadv/config-writer";
import { UserFacingError } from "@/db/quote-writer";
import { routeAllowPa } from "@/lib/payadv/context";
import { contentDisposition } from "@/lib/payadv/finance/files";
import {
  isMsmeDocumentKind,
  MSME_DOCUMENT_MAX_BYTES,
  MSME_DOCUMENTS,
  msmeDocumentContentType,
  msmeDocumentFileName,
  openMsmeDocument,
  readMsmeDocuments,
  saveMsmeDocument,
} from "@/lib/payadv/msme-documents";

type Ctx = { params: Promise<{ kind: string }> };
const notFound = () => NextResponse.json({ error: "This could not be found." }, { status: 404 });

export async function GET(_request: Request, { params }: Ctx) {
  const gate = await routeAllowPa(["submit.create", "org.settings"]);
  if (gate.denied) return gate.denied;
  const { kind } = await params;
  if (!isMsmeDocumentKind(kind)) return notFound();
  const doc = readMsmeDocuments(gate.ctx.org.settings)[kind];
  if (!doc) return new Response(MSME_DOCUMENTS[kind].missing, { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const opened = await openMsmeDocument(doc);
  if (!opened) return new Response("This document can't be opened right now. Please try again later.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const name = msmeDocumentFileName(kind, doc);
  return new Response(opened.stream, {
    headers: {
      "Content-Type": msmeDocumentContentType(name),
      "Content-Length": String(opened.size),
      "Content-Disposition": contentDisposition("attachment", name),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: Request, { params }: Ctx) {
  const gate = await routeAllowPa("org.settings");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { kind } = await params;
  if (!isMsmeDocumentKind(kind)) return notFound();
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.name) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
  if (file.size > MSME_DOCUMENT_MAX_BYTES) return NextResponse.json({ error: "This file is larger than 4 MB. Please choose a smaller one." }, { status: 400 });
  try {
    const { stored, replaced } = await saveMsmeDocument(db, ctx.org.id, kind, { fileName: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
    await writeAudit(db, ctx.org.id, { name: ctx.user.name, userId: ctx.user.id }, "MSME_DOCUMENT_UPLOADED", { document: MSME_DOCUMENTS[kind].label, fileName: stored.fileName, replaced: !!replaced });
    return NextResponse.json({ fileName: stored.fileName, size: stored.size, uploadedAt: stored.uploadedAt });
  } catch (e) {
    if (e instanceof UserFacingError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error("msme document upload", e);
    return NextResponse.json({ error: "The file could not be saved. Please try again." }, { status: 500 });
  }
}
