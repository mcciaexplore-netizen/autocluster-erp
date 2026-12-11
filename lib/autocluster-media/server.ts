/**
 * Auto Cluster Media's server side: the same five endpoints the original screens call, with the same answers.
 * The route files under app/api/auto-cluster-media/ check the ERP1 sign-in and permission first, then call these.
 * Differences from the original (see AUTOCLUSTER-MEDIA-INTEGRATION.md): ERP1's Postgres instead of SQLite/D1, and the
 * ERP1 permission "acmedia.edit" (with the signed-in person's name) instead of the separate editor key.
 */
import "server-only";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import metadata from "@/components/autocluster-media/archive-metadata.json";
import discovery from "@/components/autocluster-media/discovery-status.json";
import clippings from "@/components/autocluster-media/clippings.json";
import records from "@/components/autocluster-media/records.json";
import discoveries from "@/components/autocluster-media/google-news-alerts.json";
import epapers from "@/components/autocluster-media/epaper-sources.json";
import { relevantHeadline } from "@/components/autocluster-media/discovery-relevance";
import { normalizeDgEngagementType } from "@/components/autocluster-media/dg-classification";
import { normalizeLanguage, normalizeRecordMetadata, validPublicationDate } from "@/components/autocluster-media/media-metadata";
import { pageRequest, pageResult } from "./pagination";
import { isPublishedUpload, listCorrections, listMonitoredSources, listPublishedUploads, saveCorrection, type SourceRow, type UploadedRow } from "./store";

const NO_STORE = { "Cache-Control": "no-store" };
const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };
const clippingArchive = clippings as { id: string; sha256: string; matchedRecordId?: string | null }[];
const known = new Set([...(records as { id: string }[]), ...(discoveries as { id: string }[]), ...(epapers as { id: string }[]), ...clippingArchive].map((r) => r.id));

/** The version the open screen compares with, to reload when the archive data has been updated. */
export function archiveVersionResponse() {
  return Response.json({ version: `${metadata.dataHash}:${discovery.checkedAt}` }, { headers: NO_STORE });
}

/** The original's editor-session answer, but from the ERP1 permission: may this person correct metadata? */
export function editorSessionResponse(me: CurrentUser) {
  return Response.json({ authenticated: can(me, "acmedia.edit"), actor: me.name, configured: true }, { headers: PRIVATE_NO_STORE });
}

export async function correctionsGet(request: Request) {
  try {
    const { limit, before } = pageRequest(request);
    const rows = await listCorrections(limit, before);
    const page = pageResult(rows, limit, (r) => r.updated_at, (r) => r.id);
    return Response.json({ records: page.records.map((r) => ({ id: r.id, patch: JSON.parse(r.patch), updatedAt: r.updated_at })), nextCursor: page.nextCursor }, { headers: NO_STORE });
  } catch {
    return Response.json({ error: "Correction storage is not connected." }, { status: 503 });
  }
}

/** A person who passed the "acmedia.edit" check saves a headline / publication-date correction. */
export async function correctionsPost(request: Request, me: CurrentUser) {
  // A browser always says where a save came from; refuse one that came from another website (the original did the same).
  const from = request.headers.get("origin");
  if (from && from !== new URL(request.url).origin) return Response.json({ error: "Save from this website." }, { status: 403 });
  let body: { id?: unknown; title?: unknown; date?: unknown; reason?: unknown; version?: unknown };
  try {
    const text = await request.text();
    if (text.length > 5000) throw Error();
    body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw Error();
  } catch {
    return Response.json({ error: "Invalid correction." }, { status: 400 });
  }
  const id = String(body.id || ""), title = String(body.title || "").trim(), reason = String(body.reason || "").trim();
  if (!/^[A-Z0-9-]{3,80}$/.test(id)) return Response.json({ error: "Invalid article ID." }, { status: 400 });
  if (!title || title.length > 1000 || reason.length < 10 || reason.length > 1500) return Response.json({ error: "Provide a headline and a correction reason (10–1500 characters)." }, { status: 400 });
  if (body.date !== undefined && (typeof body.date !== "string" || (body.date !== "" && !validPublicationDate(body.date)))) return Response.json({ error: "Use a valid publication date that is not in the future, or leave it blank." }, { status: 400 });
  const date = body.date;
  try {
    if (!known.has(id) && !(await isPublishedUpload(id))) return Response.json({ error: "Published article not found." }, { status: 400 });
    const result = await saveCorrection({
      id,
      version: String(body.version || ""),
      reason,
      actor: me.name,
      buildPatch: (previous) => ({ ...previous, title, ...(date === undefined ? {} : { date, year: date ? Number(String(date).slice(0, 4)) : null, datePrecision: date ? "day" : "unavailable", publicationMonth: "" }) }),
    });
    if (!result.ok) return Response.json({ error: result.conflict === "changed" ? "This article changed since you opened it. Reload before editing." : "A newer correction was saved. Reload before editing." }, { status: 409 });
    return Response.json({ id, patch: result.patch, updatedAt: result.updatedAt });
  } catch {
    return Response.json({ error: "The correction could not be saved. Check the storage connection." }, { status: 503 });
  }
}

function toClippingRecord(row: UploadedRow) {
  const imageBase = `/api/uploads/${encodeURIComponent(row.id)}/image`;
  const automated = row.status === "Auto-published";
  const enhanced = row.original_key !== row.enhanced_key;
  const historical = clippingArchive.find((item) => item.sha256 === row.sha256);
  return normalizeRecordMetadata({
    id: row.id,
    sha256: row.sha256,
    year: Number(row.publication_date.slice(0, 4)) || null,
    date: row.publication_date,
    publisher: row.publisher,
    page: row.page,
    originalFilename: row.original_filename,
    duplicateFilenames: [],
    sourceArchive: automated ? "Automatic form upload" : "Owner upload",
    thumbnailUrl: row.original_content_type.startsWith("image/") ? `${imageBase}?variant=enhanced` : row.original_content_type === "application/pdf" ? "/auto-cluster-media/fallbacks/pdf.webp" : "/auto-cluster-media/fallbacks/video.webp",
    originalImageUrl: `${imageBase}?variant=original`,
    originalContentType: row.original_content_type,
    enhancedImageUrl: enhanced ? `${imageBase}?variant=enhanced` : undefined,
    width: row.width,
    height: row.height,
    quality: enhanced ? "Enhanced" : "Original",
    matchStatus: automated ? "Automatically processed upload" : "New upload · OCR reviewed",
    matchedRecordId: historical?.matchedRecordId || null,
    ocrStatus: row.ocr_text ? "Completed" : "Not available",
    ocrHeadline: row.headline,
    ocrExcerpt: row.ocr_text.slice(0, 650),
    ocrText: row.ocr_text,
    ocrConfidence: row.ocr_confidence,
    ocrEngine: enhanced ? "Tesseract.js 7" : row.ocr_languages,
    ocrModel: enhanced ? row.ocr_languages : null,
    ocrReviewStatus: row.reviewed ? "Reviewed during upload" : "Automatic transcription · not editorially verified",
    reviewDecision: row.notes,
    publicSourceUrl: row.source_url,
    publicSourceTitle: null,
    sourceSearchStatus: row.source_url ? "supplied-at-upload" : "not-searched",
    sourceCandidates: [],
    language: row.language,
    presence: row.presence,
    dgEngagementType: normalizeDgEngagementType(row.dg_engagement_type),
    uploadedAt: row.uploaded_at,
    uploaded: true,
    automated,
    status: row.status,
  });
}

export async function uploadsGet(request: Request) {
  try {
    const { limit, before } = pageRequest(request, 50);
    const rows = await listPublishedUploads(limit, before);
    const page = pageResult(rows, limit, (r) => r.uploaded_at, (r) => r.id);
    return Response.json({ records: page.records.map(toClippingRecord), nextCursor: page.nextCursor }, { headers: PRIVATE_NO_STORE });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to load uploads." }, { status: 503 });
  }
}

function toSourceRecord(row: SourceRow) {
  const date = validPublicationDate(row.publication_date) || ""; // Discovery time is not a publication date.
  return {
    id: row.id,
    date,
    year: Number(date.slice(0, 4)) || null,
    type: row.discovery_type.toLowerCase().includes("e-paper") ? "PDF" : "Article",
    format: row.discovery_type,
    publisher: row.publisher,
    title: row.title,
    language: normalizeLanguage(row.language),
    presence: row.presence,
    dgEngagementType: normalizeDgEngagementType(row.dg_engagement_type),
    topic: row.topic,
    description: row.notes,
    status: row.verification_status,
    url: row.source_url,
    mediaUrl: null,
    evidenceImageUrl: null,
    notes: `Link: ${row.link_status}${row.http_status ? ` (HTTP ${row.http_status})` : ""}. ${row.notes}`,
    sourceDataset: "Automated source monitoring",
    sourceSearchStatus: row.discovery_type,
    verificationMethod: `${row.verification_status}; ${row.link_status}`,
    discoveredAt: row.discovered_at,
    linkStatus: row.link_status,
    httpStatus: row.http_status,
    query: row.query_text,
  };
}

export async function sourceMonitoringGet(request: Request) {
  try {
    const { limit, before } = pageRequest(request);
    const rows = await listMonitoredSources(limit, before);
    const page = pageResult(rows, limit, (r) => r.discovered_at, (r) => r.id);
    // The signed-in archive: kept by the browser for five minutes, not shared between people.
    return Response.json({ records: page.records.filter((row) => relevantHeadline(row.title)).map(toSourceRecord), nextCursor: page.nextCursor }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to load monitored sources." }, { status: 503 });
  }
}
