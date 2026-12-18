import "server-only";
import type {
  AprHistoricalRecord, AprImportBatch, AprRequestStatus, AprRequestType, HistoricalField, HistoricalTimelineEntry,
} from "../types";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  aprApprovalEvents, aprAttachments, aprCategories, aprHistoricalRecords, aprHrCategories, aprImportBatches, aprRequests, db,
} from "./db";
import type { NewAttachment } from "./request-writes";

/**
 * Store: the historical import (tables `apr_import_batches`, `apr_historical_records`, and the archived tickets they create in
 * `apr_requests` with their `apr_hr_details` / `apr_expenditure_details`), the recovered files attached to those tickets, and what an
 * opened historical ticket shows, on the ERP database (./db).
 * Used by lib/approvals/historical/import.ts, attachments.ts and view.ts.
 *
 * Rule of the original: a ticket (request row, its HR or expense details and its historical record) is saved in ONE statement, so a
 * record is either all there or not at all. A unique violation (Postgres code 23505) on that statement means the same record was
 * imported by another import at the same moment: the caller reports it as skipped.
 */

/** Which form the imported records become: HR requests (HR categories) or expenditures (expense categories). */
export type HistoricalForm = "hr" | "expenditure";

/* ---------------------------------------------------------------- shapes */

/** A hub category as the import matches it (id, name, whether the live forms offer it). */
export type HubCategoryRow = { id: string; name: string; active: boolean };
/** An expense category also carries its old spellings and, when merged, the one it was merged into. HR request types have neither. */
export type HubExpenseCategoryRow = HubCategoryRow & { aliases: string[]; mergedIntoId: string | null };

/** What an import batch is created with (the id, the time, the mapping and the summary are filled in by the table or by updateBatchOutcome). */
export type NewImportBatch = {
  sourceKey: string;
  sourceSystem: string;
  fileName: string;
  fileSha256: string;
  recordCount: number;
  /** The file as uploaded (parsed JSON), kept for auditing. */
  raw: object;
  importedById: string;
  importedByName: string;
};

/**
 * One archived ticket. The request row is saved with status "historical", no steps (current_step 0, total_steps 0), no approver, no
 * events; its details row is the HR one (first and last name left empty, the category, the description) or the expense one (the
 * category, the description as the nature of expenditure); and its historical record is the source's own data. Times are ISO instants.
 */
export type NewHistoricalTicket = {
  form: HistoricalForm;
  requestNo: string;
  type: "expenditure_large" | "hr";
  /** The hub user the requester was linked to, or the id that belongs to nobody (UNLINKED_REQUESTER_ID). */
  requesterUserId: string;
  requesterName: string;
  requesterEmail: string;
  requestedAt: string;
  financialYear: string | null;
  decidedAt: string | null;
  amountPaise: number | null;
  /** `${adapter.legacyPrefix}:${r.legacyId}`: the id kept on the request, unique across sources. */
  legacyId: string;
  /** The hub category the record was filed under. */
  categoryId: string;
  description: string | null;
  batchId: string;
  sourceSystem: string;
  /** The record's own id in the source system (unique per source system). */
  sourceLegacyId: string;
  sourceStatus: string;
  requester: AprHistoricalRecord["requester"];
  category: AprHistoricalRecord["category"];
  sourceDates: HistoricalField[];
  timeline: HistoricalTimelineEntry[];
  notes: string[];
  extra: HistoricalField[];
  source: Record<string, unknown>;
};

/** A row of the list of imports. */
export type ImportBatchListRow = {
  id: string;
  sourceKey: string;
  fileName: string;
  recordCount: number;
  summary: unknown;
  importedByName: string;
  createdAt: Date;
  undoneAt: Date | null;
  undoneByName: string | null;
  /** How many archived tickets of the batch exist now. */
  tickets: number;
};

/** A historical record with the status and number of its ticket (for attaching a recovered file). */
export type HistoricalRecordWithTicket = { h: AprHistoricalRecord; status: AprRequestStatus; requestNo: string | null };

/** A row of the Files list: the source's file names of one ticket. */
export type FileReferenceRow = { requestId: string; extra: HistoricalField[]; legacyId: string; requestNo: string | null; requesterName: string };

/** What an opened historical ticket keeps from its source, with the batch it came from. */
export type HistoricalViewRow = { h: AprHistoricalRecord; fileName: string; importedByName: string; sourceKey: string };

/* ---------------------------------------------------------------- import: reading (historical/import.ts) */

/**
 * The hub's HR request types (apr_hr_categories), for matching the source's category names.
 *
 * @original historical/import.ts hubCategories
 * ```ts
 * const rows = await db.select({ id: aprHrCategories.id, name: aprHrCategories.name, active: aprHrCategories.active }).from(aprHrCategories);
 * ```
 */
export async function listHrCategoryRows(): Promise<HubCategoryRow[]> {
  return db.select({ id: aprHrCategories.id, name: aprHrCategories.name, active: aprHrCategories.active }).from(aprHrCategories);
}

/**
 * The hub's expense categories (apr_categories) with their aliases and merge target, for matching the source's category names.
 *
 * @original historical/import.ts hubCategories
 * ```ts
 * return db.select({ id: aprCategories.id, name: aprCategories.name, active: aprCategories.active, aliases: aprCategories.aliases, mergedIntoId: aprCategories.mergedIntoId }).from(aprCategories);
 * ```
 */
export async function listExpenseCategoryRows(): Promise<HubExpenseCategoryRow[]> {
  return db
    .select({ id: aprCategories.id, name: aprCategories.name, active: aprCategories.active, aliases: aprCategories.aliases, mergedIntoId: aprCategories.mergedIntoId })
    .from(aprCategories);
}

/**
 * The legacy ids, among the given ones, that were already imported from this source system (a second import of the same record is skipped).
 *
 * @original historical/import.ts analyse
 * ```ts
 * db.select({ legacyId: aprHistoricalRecords.legacyId }).from(aprHistoricalRecords)
 *   .where(and(eq(aprHistoricalRecords.sourceSystem, adapter.system), inArray(aprHistoricalRecords.legacyId, records.map((r) => r.legacyId).filter(Boolean).concat(["-"]))))
 * ```
 */
export async function listImportedLegacyIds(sourceSystem: string, legacyIds: string[]): Promise<{ legacyId: string }[]> {
  // "-" keeps the list non-empty, as in the original.
  return db
    .select({ legacyId: aprHistoricalRecords.legacyId })
    .from(aprHistoricalRecords)
    .where(and(eq(aprHistoricalRecords.sourceSystem, sourceSystem), inArray(aprHistoricalRecords.legacyId, legacyIds.filter(Boolean).concat(["-"]))));
}

/* ---------------------------------------------------------------- import: writing (historical/import.ts) */

/**
 * Creates the batch row of an import and returns its id.
 *
 * @original historical/import.ts runImport
 * ```ts
 * const [batch] = await db.insert(aprImportBatches).values({
 *   sourceKey: adapter.key, sourceSystem: adapter.system, fileName: fileName.slice(0, 200), fileSha256: preview.sha256, recordCount: records.length,
 *   raw: data as object, importedById: actor.id, importedByName: actor.name,
 * }).returning({ id: aprImportBatches.id });
 * ```
 */
export async function insertImportBatch(values: NewImportBatch): Promise<{ id: string }> {
  const [batch] = await db.insert(aprImportBatches).values(values).returning({ id: aprImportBatches.id });
  return batch;
}

/**
 * The highest sort number of the categories of the form's table (apr_hr_categories or apr_categories); one row, 0 when the table is empty.
 *
 * @original historical/import.ts runImport
 * ```ts
 * const table = hr ? aprHrCategories : aprCategories;
 * let sort = Math.max(0, ...(await db.select({ s: sql<number>`coalesce(max(${table.sort}), 0)::int` }).from(table)).map((r) => r.s));
 * ```
 */
export async function maxCategorySort(form: HistoricalForm): Promise<{ s: number }[]> {
  if (form === "hr") return db.select({ s: sql<number>`coalesce(max(${aprHrCategories.sort}), 0)::int` }).from(aprHrCategories);
  return db.select({ s: sql<number>`coalesce(max(${aprCategories.sort}), 0)::int` }).from(aprCategories);
}

/**
 * Adds a category to the form's table, inactive (the live forms never offer it), unless one with that name exists (nothing is changed
 * then, and null is answered).
 *
 * @original historical/import.ts runImport
 * ```ts
 * const [made] = await db.insert(table).values({ name: c.source, active: false, sort }).onConflictDoNothing().returning({ id: table.id, name: table.name });
 * ```
 */
export async function insertInactiveCategoryIfNew(form: HistoricalForm, values: { name: string; active: false; sort: number }): Promise<{ id: string; name: string } | null> {
  const [made] =
    form === "hr"
      ? await db.insert(aprHrCategories).values(values).onConflictDoNothing().returning({ id: aprHrCategories.id, name: aprHrCategories.name })
      : await db.insert(aprCategories).values(values).onConflictDoNothing().returning({ id: aprCategories.id, name: aprCategories.name });
  return made ?? null;
}

/**
 * Adds an old spelling to an expense category's aliases, so the next import of the same system matches it by itself.
 *
 * @original historical/import.ts runImport
 * ```ts
 * await db.update(aprCategories).set({ aliases: sql`array_append(${aprCategories.aliases}, ${c.source})` }).where(eq(aprCategories.id, target.id));
 * ```
 */
export async function appendCategoryAlias(categoryId: string, alias: string): Promise<void> {
  await db.update(aprCategories).set({ aliases: sql`array_append(${aprCategories.aliases}, ${alias})` }).where(eq(aprCategories.id, categoryId));
}

/**
 * Saves one archived ticket in ONE statement (request, its HR or expense details and its historical record together) and returns the new
 * request's id. The request has status 'historical', current_step 0, total_steps 0, no approver, created_at and updated_at now().
 * A unique violation (code 23505) means the request number or the record was just taken by another import.
 *
 * @original historical/import.ts runImport
 * ```ts
 * const details = hr
 *   ? sql`insert into apr_hr_details (request_id, first_name, last_name, hr_category_id, description)
 *       select id, '', '', ${cat.id}::uuid, ${r.description || null} from req returning request_id`
 *   : sql`insert into apr_expenditure_details (request_id, category_id, nature_of_expenditure)
 *       select id, ${cat.id}::uuid, ${r.description || null} from req returning request_id`;
 * const res = (await db.execute(sql`
 *   with req as (
 *     insert into apr_requests (request_no, type, status, requester_user_id, requester_name, requester_email, requested_at, financial_year,
 *       current_step, total_steps, current_approver_user_id, decided_at, amount_paise, legacy_id, created_at, updated_at)
 *     values (${no}, ${r.type}::apr_request_type, 'historical'::apr_request_status, ${link.userId ?? UNLINKED_REQUESTER_ID}::uuid, ${r.requesterName},
 *       ${r.requesterEmail}, ${r.requestedAt ?? r.listedAt ?? importedAt}::timestamptz, ${r.financialYear}, 0, 0, null, ${r.decidedAt}::timestamptz, ${r.amountPaise},
 *       ${`${adapter.legacyPrefix}:${r.legacyId}`}, now(), now())
 *     returning id
 *   ), det as (${details})
 *   insert into apr_historical_records (request_id, batch_id, source_system, legacy_id, source_status, requester, category, source_dates, timeline, notes, extra, source_record)
 *   select det.request_id, ${batch.id}::uuid, ${adapter.system}, ${r.legacyId}, ${r.sourceStatus},
 *     ${JSON.stringify({ name: r.requesterName, email: r.requesterEmail, linkedUserId: link.userId, linkedName: link.linkedName, note: link.note })}::jsonb,
 *     ${JSON.stringify({ name: r.categorySourceName, sourceId: r.categorySourceId, hubCategoryId: cat.id, hubName: cat.name })}::jsonb,
 *     ${JSON.stringify(r.sourceDates)}::jsonb, ${JSON.stringify(r.timeline)}::jsonb,
 *     array(select jsonb_array_elements_text(${JSON.stringify(notes)}::jsonb)), ${JSON.stringify(r.extra)}::jsonb, ${JSON.stringify(r.source)}::jsonb
 *   from det
 *   returning request_id`)) as unknown as { rows: { request_id: string }[] };
 * const id = res.rows[0]?.request_id;
 * ```
 */
export async function insertHistoricalTicket(ticket: NewHistoricalTicket): Promise<string | undefined> {
  const t = ticket;
  const details =
    t.form === "hr"
      ? sql`insert into apr_hr_details (request_id, first_name, last_name, hr_category_id, description)
          select id, '', '', ${t.categoryId}::uuid, ${t.description} from req returning request_id`
      : sql`insert into apr_expenditure_details (request_id, category_id, nature_of_expenditure)
          select id, ${t.categoryId}::uuid, ${t.description} from req returning request_id`;
  const res = (await db.execute(sql`
    with req as (
      insert into apr_requests (request_no, type, status, requester_user_id, requester_name, requester_email, requested_at, financial_year,
        current_step, total_steps, current_approver_user_id, decided_at, amount_paise, legacy_id, created_at, updated_at)
      values (${t.requestNo}, ${t.type}::apr_request_type, 'historical'::apr_request_status, ${t.requesterUserId}::uuid, ${t.requesterName},
        ${t.requesterEmail}, ${t.requestedAt}::timestamptz, ${t.financialYear}, 0, 0, null, ${t.decidedAt}::timestamptz, ${t.amountPaise},
        ${t.legacyId}, now(), now())
      returning id
    ), det as (${details})
    insert into apr_historical_records (request_id, batch_id, source_system, legacy_id, source_status, requester, category, source_dates, timeline, notes, extra, source_record)
    select det.request_id, ${t.batchId}::uuid, ${t.sourceSystem}, ${t.sourceLegacyId}, ${t.sourceStatus},
      ${JSON.stringify(t.requester)}::jsonb,
      ${JSON.stringify(t.category)}::jsonb,
      ${JSON.stringify(t.sourceDates)}::jsonb, ${JSON.stringify(t.timeline)}::jsonb,
      array(select jsonb_array_elements_text(${JSON.stringify(t.notes)}::jsonb)), ${JSON.stringify(t.extra)}::jsonb, ${JSON.stringify(t.source)}::jsonb
    from det
    returning request_id`)) as unknown as { rows: { request_id: string }[] };
  return res.rows[0]?.request_id;
}

/**
 * Records the category decisions that were applied and the report of the import on its batch.
 *
 * @original historical/import.ts runImport
 * ```ts
 * await db.update(aprImportBatches).set({ mapping: applied, summary: result }).where(eq(aprImportBatches.id, batch.id));
 * ```
 */
export async function updateBatchOutcome(batchId: string, mapping: Record<string, unknown>, summary: unknown): Promise<void> {
  await db.update(aprImportBatches).set({ mapping, summary }).where(eq(aprImportBatches.id, batchId));
}

/* ---------------------------------------------------------------- import history and undo (historical/import.ts) */

/**
 * The 50 latest imports, newest first, each with how many archived tickets of it exist now.
 *
 * @original historical/import.ts listBatches
 * ```ts
 * const rows = await db
 *   .select({
 *     id: aprImportBatches.id, sourceKey: aprImportBatches.sourceKey, fileName: aprImportBatches.fileName, recordCount: aprImportBatches.recordCount, summary: aprImportBatches.summary,
 *     importedByName: aprImportBatches.importedByName, createdAt: aprImportBatches.createdAt, undoneAt: aprImportBatches.undoneAt, undoneByName: aprImportBatches.undoneByName,
 *     tickets: sql<number>`(select count(*)::int from ${aprHistoricalRecords} h where h.batch_id = ${aprImportBatches.id})`,
 *   })
 *   .from(aprImportBatches)
 *   .orderBy(desc(aprImportBatches.createdAt))
 *   .limit(50);
 * ```
 */
export async function listImportBatchRows(): Promise<ImportBatchListRow[]> {
  return db
    .select({
      id: aprImportBatches.id, sourceKey: aprImportBatches.sourceKey, fileName: aprImportBatches.fileName, recordCount: aprImportBatches.recordCount, summary: aprImportBatches.summary,
      importedByName: aprImportBatches.importedByName, createdAt: aprImportBatches.createdAt, undoneAt: aprImportBatches.undoneAt, undoneByName: aprImportBatches.undoneByName,
      tickets: sql<number>`(select count(*)::int from ${aprHistoricalRecords} h where h.batch_id = ${aprImportBatches.id})`,
    })
    .from(aprImportBatches)
    .orderBy(desc(aprImportBatches.createdAt))
    .limit(50);
}

/**
 * The report and source of one import, or null when there is none with that id.
 *
 * @original historical/import.ts batchReport
 * ```ts
 * const [b] = await db.select({ summary: aprImportBatches.summary, sourceKey: aprImportBatches.sourceKey }).from(aprImportBatches).where(eq(aprImportBatches.id, batchId));
 * ```
 */
export async function getImportBatchReport(batchId: string): Promise<{ summary: unknown; sourceKey: string } | null> {
  const [b] = await db.select({ summary: aprImportBatches.summary, sourceKey: aprImportBatches.sourceKey }).from(aprImportBatches).where(eq(aprImportBatches.id, batchId));
  return b ?? null;
}

/**
 * One import batch, or null when there is none with that id.
 *
 * @original historical/import.ts undoImport
 * ```ts
 * const [b] = await db.select().from(aprImportBatches).where(eq(aprImportBatches.id, batchId));
 * ```
 */
export async function getImportBatch(batchId: string): Promise<AprImportBatch | null> {
  const [b] = await db.select().from(aprImportBatches).where(eq(aprImportBatches.id, batchId));
  return b ?? null;
}

/**
 * Removes the archived tickets of one import, and answers which were removed. Only tickets still 'historical' with no activity at all
 * (no row in apr_approval_events) are removed; their historical records go with them.
 *
 * @original historical/import.ts undoImport
 * ```ts
 * const removed = (await db.execute(sql`
 *   delete from apr_requests r
 *   using apr_historical_records h
 *   where h.request_id = r.id and h.batch_id = ${batchId}::uuid and r.status = 'historical'
 *     and not exists (select 1 from ${aprApprovalEvents} e where e.request_id = r.id)
 *   returning r.id`)) as unknown as { rows: unknown[] };
 * ```
 */
export async function deleteHistoricalTicketsOfBatch(batchId: string): Promise<{ id: string }[]> {
  const removed = (await db.execute(sql`
    delete from apr_requests r
    using apr_historical_records h
    where h.request_id = r.id and h.batch_id = ${batchId}::uuid and r.status = 'historical'
      and not exists (select 1 from ${aprApprovalEvents} e where e.request_id = r.id)
    returning r.id`)) as unknown as { rows: { id: string }[] };
  return removed.rows;
}

/**
 * How many historical records of the batch are left (n).
 *
 * @original historical/import.ts undoImport
 * ```ts
 * const [left] = await db.select({ n: sql<number>`count(*)::int` }).from(aprHistoricalRecords).where(eq(aprHistoricalRecords.batchId, batchId));
 * ```
 */
export async function countHistoricalRecordsOfBatch(batchId: string): Promise<{ n: number }> {
  const [left] = await db.select({ n: sql<number>`count(*)::int` }).from(aprHistoricalRecords).where(eq(aprHistoricalRecords.batchId, batchId));
  return left ?? { n: 0 };
}

/**
 * Marks an import as undone (the batch stays, with the file it came from).
 *
 * @original historical/import.ts undoImport
 * ```ts
 * await db.update(aprImportBatches).set({ undoneAt: new Date(), undoneByName: actor.name }).where(eq(aprImportBatches.id, batchId));
 * ```
 */
export async function markBatchUndone(batchId: string, undoneAt: Date, undoneByName: string): Promise<void> {
  await db.update(aprImportBatches).set({ undoneAt, undoneByName }).where(eq(aprImportBatches.id, batchId));
}

/* ---------------------------------------------------------------- recovered files (historical/attachments.ts) */

/**
 * The historical record of a ticket with its request's status and number, or null when the request has none.
 *
 * @original historical/attachments.ts attachRecovered
 * ```ts
 * const [row] = await db
 *   .select({ h: aprHistoricalRecords, status: aprRequests.status, requestNo: aprRequests.requestNo })
 *   .from(aprHistoricalRecords)
 *   .innerJoin(aprRequests, eq(aprRequests.id, aprHistoricalRecords.requestId))
 *   .where(eq(aprHistoricalRecords.requestId, requestId));
 * ```
 */
export async function getHistoricalRecordWithTicket(requestId: string): Promise<HistoricalRecordWithTicket | null> {
  const [row] = await db
    .select({ h: aprHistoricalRecords, status: aprRequests.status, requestNo: aprRequests.requestNo })
    .from(aprHistoricalRecords)
    .innerJoin(aprRequests, eq(aprRequests.id, aprHistoricalRecords.requestId))
    .where(eq(aprHistoricalRecords.requestId, requestId));
  return row ?? null;
}

/**
 * One attachment's id, or null when it does not exist (any more).
 *
 * @original historical/attachments.ts attachRecovered
 * ```ts
 * const [still] = await db.select({ id: aprAttachments.id }).from(aprAttachments).where(eq(aprAttachments.id, extra[at].attachmentId!));
 * ```
 */
export async function getAttachmentId(attachmentId: string): Promise<{ id: string } | null> {
  const [still] = await db.select({ id: aprAttachments.id }).from(aprAttachments).where(eq(aprAttachments.id, attachmentId));
  return still ?? null;
}

/**
 * Attaches the recovered copy of a file to the ticket (an ordinary attachment, slot "file_upload") and returns its id.
 *
 * @original historical/attachments.ts attachRecovered
 * ```ts
 * const [made] = await db.insert(aprAttachments).values({
 *   requestId, slot: "file_upload", fileName: meta.fileName, mime: meta.mime, size: meta.size, storageKey: meta.id, uploadedBy: actor.id,
 * }).returning({ id: aprAttachments.id });
 * ```
 */
export async function insertRecoveredAttachment(values: NewAttachment): Promise<{ id: string }> {
  const [made] = await db.insert(aprAttachments).values(values).returning({ id: aprAttachments.id });
  return made;
}

/**
 * Replaces the source fields kept with a historical record (the one that names the file now carries the attachment's id).
 *
 * @original historical/attachments.ts attachRecovered
 * ```ts
 * await db.update(aprHistoricalRecords).set({ extra: next }).where(eq(aprHistoricalRecords.requestId, requestId));
 * ```
 */
export async function setHistoricalExtra(requestId: string, extra: HistoricalField[]): Promise<void> {
  await db.update(aprHistoricalRecords).set({ extra }).where(eq(aprHistoricalRecords.requestId, requestId));
}

/**
 * Every historical record that names at least one file, with its ticket's number and requester, ordered by request number.
 *
 * @original historical/attachments.ts listFileReferences
 * ```ts
 * const rows = await db
 *   .select({ requestId: aprHistoricalRecords.requestId, extra: aprHistoricalRecords.extra, legacyId: aprHistoricalRecords.legacyId, requestNo: aprRequests.requestNo, requesterName: aprRequests.requesterName })
 *   .from(aprHistoricalRecords)
 *   .innerJoin(aprRequests, eq(aprRequests.id, aprHistoricalRecords.requestId))
 *   .where(sql`exists (select 1 from jsonb_array_elements(${aprHistoricalRecords.extra}) f where f->>'kind' = 'attachment')`)
 *   .orderBy(aprRequests.requestNo);
 * ```
 */
export async function listFileReferenceRows(): Promise<FileReferenceRow[]> {
  return db
    .select({ requestId: aprHistoricalRecords.requestId, extra: aprHistoricalRecords.extra, legacyId: aprHistoricalRecords.legacyId, requestNo: aprRequests.requestNo, requesterName: aprRequests.requesterName })
    .from(aprHistoricalRecords)
    .innerJoin(aprRequests, eq(aprRequests.id, aprHistoricalRecords.requestId))
    .where(sql`exists (select 1 from jsonb_array_elements(${aprHistoricalRecords.extra}) f where f->>'kind' = 'attachment')`)
    .orderBy(aprRequests.requestNo);
}

/**
 * The names of the attachments with these ids (the ones that still exist).
 *
 * @original historical/attachments.ts listFileReferences
 * ```ts
 * await db.select({ id: aprAttachments.id, fileName: aprAttachments.fileName }).from(aprAttachments).where(inArray(aprAttachments.id, ids))
 * ```
 */
export async function listAttachmentNames(ids: string[]): Promise<{ id: string; fileName: string }[]> {
  if (ids.length === 0) return [];
  return db.select({ id: aprAttachments.id, fileName: aprAttachments.fileName }).from(aprAttachments).where(inArray(aprAttachments.id, ids));
}

/* ---------------------------------------------------------------- an opened historical ticket (historical/view.ts) */

/**
 * What a historical ticket keeps from its source, with the file name and importer of its batch, or null for an ordinary request.
 *
 * @original historical/view.ts historicalView
 * ```ts
 * const [h] = await db
 *   .select({ h: aprHistoricalRecords, fileName: aprImportBatches.fileName, importedByName: aprImportBatches.importedByName, sourceKey: aprImportBatches.sourceKey })
 *   .from(aprHistoricalRecords)
 *   .innerJoin(aprImportBatches, eq(aprImportBatches.id, aprHistoricalRecords.batchId))
 *   .where(eq(aprHistoricalRecords.requestId, requestId));
 * ```
 */
export async function getHistoricalViewRow(requestId: string): Promise<HistoricalViewRow | null> {
  const [h] = await db
    .select({ h: aprHistoricalRecords, fileName: aprImportBatches.fileName, importedByName: aprImportBatches.importedByName, sourceKey: aprImportBatches.sourceKey })
    .from(aprHistoricalRecords)
    .innerJoin(aprImportBatches, eq(aprImportBatches.id, aprHistoricalRecords.batchId))
    .where(eq(aprHistoricalRecords.requestId, requestId));
  return h ?? null;
}

/**
 * The ids of the attachments that are on a ticket now (a recovered file counts only while its attachment is still there).
 *
 * @original historical/view.ts historicalView
 * ```ts
 * await db.select({ id: aprAttachments.id }).from(aprAttachments).where(eq(aprAttachments.requestId, requestId))
 * ```
 */
export async function listAttachmentIdsOfRequest(requestId: string): Promise<{ id: string }[]> {
  return db.select({ id: aprAttachments.id }).from(aprAttachments).where(eq(aprAttachments.requestId, requestId));
}

/**
 * The type of a request, or null when there is none with that id.
 *
 * @original historical/view.ts historicalView
 * ```ts
 * const [req] = await db.select({ type: aprRequests.type }).from(aprRequests).where(eq(aprRequests.id, requestId));
 * ```
 */
export async function getRequestType(requestId: string): Promise<{ type: AprRequestType } | null> {
  const [req] = await db.select({ type: aprRequests.type }).from(aprRequests).where(eq(aprRequests.id, requestId));
  return req ?? null;
}
