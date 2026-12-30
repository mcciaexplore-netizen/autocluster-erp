import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, serial, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appUsers, departments, files } from "./schema";

/**
 * ERPOne Module 11: Documents and NABL. Every table here is prefixed doc_. A document, a version, a certificate and a finding are never deleted: a
 * version that was replaced is Superseded, a document that is no longer used is Withdrawn, an audit that will not happen is Cancelled.
 */

/** Settings > Documents: one row. */
export const docSettings = pgTable(
  "doc_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** Approves documents and looks after the module. Empty: the Admin does it until ACDRI names someone. */
    qualityManagerId: uuid("quality_manager_id").references(() => appUsers.id, { onDelete: "set null" }),
    /** Printed at the foot of every page of a copy. */
    stampText: text("stamp_text").notNull().default("Uncontrolled copy when printed"),
    /** Days before a NABL certificate ends on which the Quality Manager and the HOD are reminded, with commas. */
    nablReminderDays: text("nabl_reminder_days").notNull().default("90, 60, 30"),
    /** Days before a document's review date to remind (0: on the day). */
    reviewLeadDays: integer("review_lead_days").notNull().default(0),
    /** Printed on a test report when a test is not on the lab's NABL scope. */
    notCoveredText: text("not_covered_text").notNull().default("This test is not covered by the NABL scope."),
    /** The NABL mark, printed on a report whose tests are all covered. Empty: no mark is printed. */
    nablMarkFileId: uuid("nabl_mark_file_id").references(() => files.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("doc_settings_one_row", sql`${t.id} = 1`), check("doc_settings_review_check", sql`${t.reviewLeadDays} between 0 and 365`)],
);

/** The kinds of document (Settings > Documents): quality manual, procedures, formats... */
export const docTypes = pgTable(
  "doc_types",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [uniqueIndex("doc_types_name_uq").on(t.name)],
);

export const docDocuments = pgTable(
  "doc_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** ACDRI's own document number, typed. */
    number: text("number").notNull(),
    title: text("title").notNull(),
    typeId: integer("type_id").notNull().references(() => docTypes.id),
    /** Empty: a common document, for everyone. */
    deptCode: text("dept_code").references(() => departments.code),
    ownerId: uuid("owner_id").references(() => appUsers.id, { onDelete: "set null" }),
    reviewOn: date("review_on"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawnReason: text("withdrawn_reason"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("doc_documents_number_uq").on(sql`lower(${t.number})`), index("doc_documents_dept_idx").on(t.deptCode)],
);

/** One version of a document: DRAFT, CHECKING (with the HOD), APPROVING (with the Quality Manager), CURRENT, SUPERSEDED. */
export const docVersions = pgTable(
  "doc_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id").notNull().references(() => docDocuments.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    /** The PDF people read. */
    fileId: uuid("file_id").notNull().references(() => files.id),
    /** The Word or Excel file it was made from, for the people who work on it. */
    sourceFileId: uuid("source_file_id").references(() => files.id),
    changeNote: text("change_note").notNull().default(""),
    status: text("status").notNull().default("DRAFT"),
    writtenBy: uuid("written_by").references(() => appUsers.id, { onDelete: "set null" }),
    writtenByName: text("written_by_name").notNull().default(""),
    writtenAt: timestamp("written_at", { withTimezone: true }).notNull().defaultNow(),
    checkedBy: uuid("checked_by").references(() => appUsers.id, { onDelete: "set null" }),
    checkedByName: text("checked_by_name"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => appUsers.id, { onDelete: "set null" }),
    approvedByName: text("approved_by_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    /** Why it was sent back, until it is sent for checking again. */
    returnedNote: text("returned_note"),
  },
  (t) => [
    uniqueIndex("doc_versions_document_version_uq").on(t.documentId, sql`lower(${t.version})`),
    uniqueIndex("doc_versions_one_current_uq").on(t.documentId).where(sql`${t.status} = 'CURRENT'`),
    uniqueIndex("doc_versions_one_open_uq").on(t.documentId).where(sql`${t.status} in ('DRAFT', 'CHECKING', 'APPROVING')`),
    index("doc_versions_file_idx").on(t.fileId),
    check("doc_versions_status_check", sql`${t.status} in ('DRAFT', 'CHECKING', 'APPROVING', 'CURRENT', 'SUPERSEDED')`),
  ],
);

/** A lab's NABL certificate. */
export const docNablCertificates = pgTable(
  "doc_nabl_certificates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deptCode: text("dept_code").notNull().references(() => departments.code),
    certificateNo: text("certificate_no").notNull(),
    validFrom: date("valid_from"),
    validUntil: date("valid_until").notNull(),
    /** Removed from the list (typed by mistake, or given up): kept, and it no longer covers anything. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("doc_nabl_certificates_dept_idx").on(t.deptCode)],
);

/** One accredited test on a certificate. */
export const docNablTests = pgTable(
  "doc_nabl_tests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    certificateId: uuid("certificate_id").notNull().references(() => docNablCertificates.id, { onDelete: "cascade" }),
    testName: text("test_name").notNull(),
    /** The standard or method it is accredited for. Empty: any. */
    standard: text("standard").notNull().default(""),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("doc_nabl_tests_certificate_idx").on(t.certificateId)],
);

/** An internal audit: planned, done or cancelled. */
export const docAudits = pgTable(
  "doc_audits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    /** Empty: the whole institute. */
    deptCode: text("dept_code").references(() => departments.code),
    plannedOn: date("planned_on").notNull(),
    auditor: text("auditor").notNull().default(""),
    scope: text("scope").notNull().default(""),
    status: text("status").notNull().default("PLANNED"),
    doneOn: date("done_on"),
    summary: text("summary").notNull().default(""),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("doc_audits_status_check", sql`${t.status} in ('PLANNED', 'DONE', 'CANCELLED')`)],
);

/** A finding of an audit, or a non-conformity found outside one. NC numbers run on and are never used twice. */
export const docFindings = pgTable(
  "doc_findings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    no: serial("no").notNull(),
    auditId: uuid("audit_id").references(() => docAudits.id),
    /** NC (non-conformity) or OBSERVATION. */
    kind: text("kind").notNull().default("NC"),
    deptCode: text("dept_code").references(() => departments.code),
    foundOn: date("found_on").notNull(),
    description: text("description").notNull(),
    responsibleId: uuid("responsible_id").references(() => appUsers.id, { onDelete: "set null" }),
    dueOn: date("due_on"),
    correctiveAction: text("corrective_action").notNull().default(""),
    actionByName: text("action_by_name"),
    actionAt: timestamp("action_at", { withTimezone: true }),
    status: text("status").notNull().default("OPEN"),
    closingNote: text("closing_note"),
    closedBy: uuid("closed_by").references(() => appUsers.id, { onDelete: "set null" }),
    closedByName: text("closed_by_name"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("doc_findings_audit_idx").on(t.auditId), check("doc_findings_kind_check", sql`${t.kind} in ('NC', 'OBSERVATION')`), check("doc_findings_status_check", sql`${t.status} in ('OPEN', 'CLOSED')`)],
);

/** Who did what and when, for every record above. */
export const docHistory = pgTable(
  "doc_history",
  {
    id: serial("id").primaryKey(),
    /** document, nabl, audit, finding or settings. */
    entityKind: text("entity_kind").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    detail: text("detail").notNull(),
    byUserId: uuid("by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("doc_history_entity_idx").on(t.entityKind, t.entityId)],
);
