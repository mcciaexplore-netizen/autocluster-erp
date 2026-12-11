/**
 * Auto Cluster Media's storage in ERP1's Postgres database, in its own schema (acmedia) so it never touches ERP1's tables.
 * The original app kept the same four tables in SQLite/D1 and created them on first use; this does the same, once per server.
 * Text columns that are paged or ordered use the "C" collation so the order is the one SQLite gave the original.
 */
import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";

const DDL = [
  `CREATE SCHEMA IF NOT EXISTS acmedia`,
  `CREATE TABLE IF NOT EXISTS acmedia.metadata_corrections (id TEXT COLLATE "C" PRIMARY KEY, patch TEXT NOT NULL, updated_at TEXT COLLATE "C" NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS acmedia.metadata_correction_audit (id TEXT PRIMARY KEY, record_id TEXT NOT NULL, previous_patch TEXT, patch TEXT NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS acmedia.clipping_uploads (
    id TEXT COLLATE "C" PRIMARY KEY NOT NULL, sha256 TEXT NOT NULL, uploaded_at TEXT COLLATE "C" NOT NULL, original_filename TEXT NOT NULL,
    original_key TEXT NOT NULL, enhanced_key TEXT NOT NULL, original_content_type TEXT NOT NULL, enhanced_content_type TEXT NOT NULL,
    original_size INTEGER NOT NULL, enhanced_size INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
    publisher TEXT NOT NULL, publication_date TEXT NOT NULL, page TEXT, language TEXT NOT NULL, headline TEXT NOT NULL,
    ocr_text TEXT NOT NULL, ocr_confidence DOUBLE PRECISION, ocr_languages TEXT NOT NULL, presence TEXT NOT NULL, dg_engagement_type TEXT,
    status TEXT NOT NULL, reviewed INTEGER NOT NULL, notes TEXT NOT NULL, source_url TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_clipping_uploads_sha256 ON acmedia.clipping_uploads (sha256)`,
  `CREATE INDEX IF NOT EXISTS idx_clipping_uploads_publication_date ON acmedia.clipping_uploads (publication_date)`,
  `CREATE INDEX IF NOT EXISTS idx_clipping_uploads_publisher ON acmedia.clipping_uploads (publisher)`,
  `CREATE INDEX IF NOT EXISTS idx_clipping_uploads_uploaded_at ON acmedia.clipping_uploads (uploaded_at)`,
  `CREATE TABLE IF NOT EXISTS acmedia.source_monitoring (
    id TEXT COLLATE "C" PRIMARY KEY NOT NULL, discovered_at TEXT COLLATE "C" NOT NULL, publication_date TEXT, publisher TEXT NOT NULL,
    title TEXT NOT NULL, language TEXT NOT NULL, presence TEXT NOT NULL, dg_engagement_type TEXT, topic TEXT NOT NULL,
    source_url TEXT NOT NULL, discovery_type TEXT NOT NULL, query_text TEXT, link_status TEXT NOT NULL, http_status INTEGER,
    last_checked_at TEXT, verification_status TEXT NOT NULL, notes TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_source_monitoring_url ON acmedia.source_monitoring (source_url)`,
  `CREATE INDEX IF NOT EXISTS idx_source_monitoring_discovered_at ON acmedia.source_monitoring (discovered_at)`,
  `CREATE INDEX IF NOT EXISTS idx_source_monitoring_link_status ON acmedia.source_monitoring (link_status, last_checked_at)`,
];

let ready: Promise<void> | null = null;
/** Creates the schema and tables the first time they are needed (safe to call on every request, and from several servers at once). */
export function ensureSchema(): Promise<void> {
  ready ??= db
    .transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('acmedia-schema'))`);
      for (const statement of DDL) await tx.execute(sql.raw(statement));
    })
    .catch((error) => {
      ready = null; // try again on the next request
      throw error;
    });
  return ready;
}

export type CorrectionRow = { id: string; patch: string; updated_at: string };
export type UploadedRow = {
  id: string; sha256: string; uploaded_at: string; original_filename: string; original_key: string; enhanced_key: string;
  original_content_type: string; enhanced_content_type: string; original_size: number; enhanced_size: number; width: number; height: number;
  publisher: string; publication_date: string; page: string | null; language: string; headline: string; ocr_text: string;
  ocr_confidence: number | null; ocr_languages: string; presence: string; dg_engagement_type: string | null; status: string;
  reviewed: number; notes: string; source_url: string | null;
};
export type SourceRow = {
  id: string; discovered_at: string; publication_date: string | null; publisher: string; title: string; language: string; presence: string;
  dg_engagement_type: string | null; topic: string; source_url: string; discovery_type: string; query_text: string | null; link_status: string;
  http_status: number | null; last_checked_at: string | null; verification_status: string; notes: string; updated_at: string;
};

type Before = { at: string; id: string } | null;

export async function listCorrections(limit: number, before: Before): Promise<CorrectionRow[]> {
  await ensureSchema();
  const after = before ? sql`WHERE (updated_at < ${before.at} OR (updated_at = ${before.at} AND id < ${before.id}))` : sql``;
  const r = await db.execute<CorrectionRow>(sql`SELECT * FROM acmedia.metadata_corrections ${after} ORDER BY updated_at DESC, id DESC LIMIT ${limit + 1}`);
  return r.rows;
}

export async function listPublishedUploads(limit: number, before: Before): Promise<UploadedRow[]> {
  await ensureSchema();
  const after = before ? sql`AND (uploaded_at < ${before.at} OR (uploaded_at = ${before.at} AND id < ${before.id}))` : sql``;
  const r = await db.execute<UploadedRow>(sql`SELECT * FROM acmedia.clipping_uploads WHERE ((reviewed = 1 AND status = 'Published') OR status = 'Auto-published') ${after} ORDER BY uploaded_at DESC, id DESC LIMIT ${limit + 1}`);
  return r.rows;
}

export async function listMonitoredSources(limit: number, before: Before): Promise<SourceRow[]> {
  await ensureSchema();
  const after = before ? sql`WHERE (discovered_at < ${before.at} OR (discovered_at = ${before.at} AND id < ${before.id}))` : sql``;
  const r = await db.execute<SourceRow>(sql`SELECT * FROM acmedia.source_monitoring ${after} ORDER BY discovered_at DESC, id DESC LIMIT ${limit + 1}`);
  return r.rows;
}

/** A published upload with this id? (A correction may also be saved for an article that came in by upload.) */
export async function isPublishedUpload(id: string): Promise<boolean> {
  await ensureSchema();
  const r = await db.execute<{ id: string }>(sql`SELECT id FROM acmedia.clipping_uploads WHERE id = ${id} AND ((reviewed = 1 AND status = 'Published') OR status = 'Auto-published')`);
  return r.rows.length > 0;
}

export type CorrectionResult = { ok: true; patch: object; updatedAt: string } | { ok: false; conflict: "changed" | "newer" };

/**
 * Saves a correction when the article is still at the version the editor opened, together with its audit entry, in one
 * transaction. The original's two refusals are kept: "changed since you opened it" and "a newer correction was saved".
 */
export async function saveCorrection(args: { id: string; version: string; reason: string; actor: string; buildPatch: (previous: object) => object }): Promise<CorrectionResult> {
  await ensureSchema();
  const { id } = args;
  return db.transaction(async (tx) => {
    // Saves for one article go one after another, so the version check and the write cannot interleave.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`acmedia-correction:${id}`}))`);
    const found = await tx.execute<CorrectionRow>(sql`SELECT * FROM acmedia.metadata_corrections WHERE id = ${id}`);
    const previous = found.rows[0];
    if ((previous?.updated_at || "") !== args.version) return { ok: false, conflict: "changed" } as const;
    const patch = args.buildPatch(previous ? JSON.parse(previous.patch) : {});
    const now = new Date().toISOString();
    const encoded = JSON.stringify(patch);
    const saved = await tx.execute(sql`INSERT INTO acmedia.metadata_corrections (id, patch, updated_at) VALUES (${id}, ${encoded}, ${now})
      ON CONFLICT (id) DO UPDATE SET patch = EXCLUDED.patch, updated_at = EXCLUDED.updated_at WHERE acmedia.metadata_corrections.updated_at = ${previous?.updated_at || ""}`);
    if (!saved.rowCount) return { ok: false, conflict: "newer" } as const;
    await tx.execute(sql`INSERT INTO acmedia.metadata_correction_audit (id, record_id, previous_patch, patch, actor, reason, created_at)
      VALUES (${crypto.randomUUID()}, ${id}, ${previous?.patch ?? null}, ${encoded}, ${args.actor}, ${args.reason}, ${now})`);
    return { ok: true, patch, updatedAt: now } as const;
  });
}
