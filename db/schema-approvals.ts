import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUsers, branches, departments } from "./schema";

/**
 * ERPOne: the Approval System's tables, ported from the original App Hub schema (src/db/approvals-schema.ts) with three changes:
 *  - people are ERP users (app_users.id); the watcher rule's person keeps its foreign key, as in the original;
 *  - apr_departments and apr_branches mirror the ERP's shared lists (erp_code / erp_id; lib/shared-lists/sync-approvals.ts), so the
 *    module's own screens and budgets keep working while Settings > Lists stays the single source;
 *  - file parts live in the ERP's file storage (lib/storage), not in the database: apr_file_chunks keeps where each part is, not its bytes.
 *
 * Approvals module tables. Every table is prefixed apr_ and nothing here touches a host table.
 * People are referenced by user id WITHOUT a foreign key: the host can delete users, and requests and audit rows must outlive them.
 * Each row that names a person also keeps a snapshot of their name (and email where it matters).
 * Money is integer paise.
 */

// The type list is meant to grow (reimbursement, events, car booking): add a value here, a detail table and routing rules.
// "budget": an event's budget, sent to one approver the requester picks; its details are in apr_requests.budget_details (no detail table),
// and each revision of an approved budget is a request of its own, linked to the original by parent_request_id.
export const aprRequestType = pgEnum("apr_request_type", ["hr", "expenditure_small", "expenditure_large", "budget"]);
// "returned": an approver sent the request back to the person who raised it, to be corrected and resubmitted to the same approver.
// "historical": an archived record imported from an older approval system (migration 0049). It never takes part in the live workflow: no
// steps, no approver, no queue, no reminders, never counted as approved. Its own status in that system (Approved, Recommend, Pending...) is
// kept exactly in apr_historical_records.source_status.
export const aprRequestStatus = pgEnum("apr_request_status", ["draft", "pending", "approved", "rejected", "withdrawn", "returned", "historical"]);
export const aprStepStatus = pgEnum("apr_step_status", ["waiting", "pending", "approved", "rejected", "skipped", "returned"]);
export const aprAttachmentSlot = pgEnum("apr_attachment_slot", ["file_upload", "file_upload_2", "tax_invoice", "quotation", "supporting"]);
export const aprEventAction = pgEnum("apr_event_action", [
  "submitted", "assigned", "approved", "rejected", "withdrawn", "resubmitted", "reassigned", "comment", "viewed", "returned",
]);

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const paise = (name: string) => bigint(name, { mode: "number" });

/* ----------------------------------------------------------------- masters */

export const aprCategories = pgTable(
  "apr_categories",
  {
    id: id(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    // Old spellings from Zoho, so imported records land on the right category.
    aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
    // Likely duplicates share a group name and show a Merge action in the admin screen.
    duplicateGroup: text("duplicate_group"),
    // Set when this category was merged into another one; it is then inactive.
    mergedIntoId: uuid("merged_into_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("apr_categories_name_uq").on(sql`lower(${t.name})`)],
);

export const aprHrCategories = pgTable(
  "apr_hr_categories",
  {
    id: id(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("apr_hr_categories_name_uq").on(sql`lower(${t.name})`)],
);

/**
 * The Budget form's Department list, kept by the Approval System itself (the hub's own departments are offered beside these, and never
 * changed from here). Seeded with the usual MCCIA departments; anyone filling in a budget can add one by typing it, and the Support Admin can
 * rename or retire them in Approval System → Setup & Configuration → Departments.
 */
export const aprDepartments = pgTable(
  "apr_departments",
  {
    id: id(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    /** ERPOne shared lists: the ERP department this row mirrors (Settings > Lists). */
    erpCode: text("erp_code").unique().references(() => departments.code),
  },
  (t) => [uniqueIndex("apr_departments_name_uq").on(sql`lower(${t.name})`)],
);

export const aprBranches = pgTable(
  "apr_branches",
  {
    id: id(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    /** ERPOne shared lists: the ERP branch this row mirrors (Settings > Lists). */
    erpId: uuid("erp_id").unique().references(() => branches.id),
  },
  (t) => [uniqueIndex("apr_branches_name_uq").on(sql`lower(${t.name})`)],
);

export const aprPublicationTypes = pgTable(
  "apr_publication_types",
  {
    id: id(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("apr_publication_types_name_uq").on(sql`lower(${t.name})`)],
);

export const aprPublications = pgTable(
  "apr_publications",
  {
    id: id(),
    publicationTypeId: uuid("publication_type_id")
      .notNull()
      .references(() => aprPublicationTypes.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("apr_publications_name_uq").on(t.publicationTypeId, sql`lower(${t.name})`)],
);

/** Budget per financial year ("2026-27"), branch and category. */
export const aprBudgets = pgTable(
  "apr_budgets",
  {
    id: id(),
    financialYear: text("financial_year").notNull(),
    branchId: uuid("branch_id").notNull().references(() => aprBranches.id, { onDelete: "restrict" }),
    categoryId: uuid("category_id").notNull().references(() => aprCategories.id, { onDelete: "restrict" }),
    allocatedPaise: paise("allocated_paise").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("apr_budgets_fy_branch_category_uq").on(t.financialYear, t.branchId, t.categoryId)],
);

/** One row per step. min/max amount bands are optional (null max = no upper bound) and let a future type route by amount. */
/**
 * The budget of an expense category for a financial year ("2026-27"), set by the Director General (or the Support Admin). What is used is
 * never stored: it is always the sum of the approved requests of that category and year, so it cannot drift and a rejection needs no undoing.
 */
export const aprCategoryBudgets = pgTable(
  "apr_category_budgets",
  {
    id: id(),
    financialYear: text("financial_year").notNull(),
    categoryId: uuid("category_id").notNull().references(() => aprCategories.id, { onDelete: "restrict" }),
    allocatedPaise: paise("allocated_paise").notNull(),
    updatedByName: text("updated_by_name"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("apr_category_budgets_fy_category_uq").on(t.financialYear, t.categoryId)],
);

export const aprApproverRules = pgTable(
  "apr_approver_rules",
  {
    id: id(),
    requestType: aprRequestType("request_type").notNull(),
    stepNo: integer("step_no").notNull(),
    stepLabel: text("step_label").notNull(),
    minAmountPaise: paise("min_amount_paise").notNull().default(0),
    maxAmountPaise: paise("max_amount_paise"),
    approverUserIds: uuid("approver_user_ids").array().notNull().default(sql`'{}'::uuid[]`),
    active: boolean("active").notNull().default(true),
  },
  (t) => [unique("apr_approver_rules_type_step_min_uq").on(t.requestType, t.stepNo, t.minAmountPaise)],
);

export const aprSettings = pgTable("apr_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Module roles that cannot be derived from the host: viewer and approvals_admin. (approver and dg come from the routing rules.) */
export const aprUserRoles = pgTable(
  "apr_user_roles",
  {
    userId: uuid("user_id").notNull(),
    role: text("role").notNull(),
    grantedById: uuid("granted_by_id"),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

/**
 * Watching rules: hub users who may read requests of one approval type (HR, Expenditure: both expense types, Budget: budgets and their
 * revisions), print and export them, and are told of each new one, but never decide anything. A person may have several rules; an
 * Expenditure rule may be limited to one expense category (`category`: the apr_categories id; null = every category). Set by the Support
 * Admin on the person's page in Administrator > Users. Migrations 0042 (table) and 0043 (category). A rule can instead name a person
 * (`watched_user_id`, migration 0047): the watcher then reads every request that person submits, of any type.
 */
export const aprWatcherForm = ["hr", "expenditure", "budget"] as const;
export type AprWatcherForm = (typeof aprWatcherForm)[number];
export const aprWatchers = pgTable(
  "apr_watchers",
  {
    id: id(),
    // A rule is one of two kinds: an approval type (form_type, with category for Expenditure), or every request one person submits
    // (watched_user_id, migration 0047). Never both: the check below keeps it so.
    formType: text("form_type").$type<AprWatcherForm>(),
    userId: uuid("user_id").notNull(),
    category: text("category"),
    watchedUserId: uuid("watched_user_id").references(() => appUsers.id, { onDelete: "cascade" }),
    addedById: uuid("added_by_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("apr_watchers_rule_uq").on(t.formType, t.userId, sql`coalesce(${t.category}, '')`),
    // Watching one person's requests: once per watcher.
    uniqueIndex("apr_watchers_user_rule_uq").on(t.userId, t.watchedUserId).where(sql`watched_user_id is not null`),
    index("apr_watchers_user_idx").on(t.userId),
    index("apr_watchers_watched_idx").on(t.watchedUserId),
    check("apr_watchers_one_kind", sql`(form_type is not null and watched_user_id is null) or (form_type is null and watched_user_id is not null and category is null)`),
  ],
);

/** Serial numbers: one row per prefix and financial year, for example "EXP-2026-27". Bumped with a single atomic statement. */
export const aprCounters = pgTable("apr_counters", {
  key: text("key").primaryKey(),
  lastValue: integer("last_value").notNull().default(0),
});

/* ---------------------------------------------------------------- requests */

export const aprRequests = pgTable(
  "apr_requests",
  {
    id: id(),
    // Set at submit, so drafts have none. Serial per prefix per financial year, for example EXP-2026-27-0001.
    requestNo: text("request_no").unique(),
    type: aprRequestType("type").notNull(),
    status: aprRequestStatus("status").notNull().default("draft"),
    requesterUserId: uuid("requester_user_id").notNull(),
    requesterName: text("requester_name").notNull(),
    requesterEmail: text("requester_email").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    financialYear: text("financial_year"),
    currentStep: integer("current_step").notNull().default(0),
    totalSteps: integer("total_steps").notNull().default(0),
    currentApproverUserId: uuid("current_approver_user_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionComment: text("decision_comment"),
    amountPaise: paise("amount_paise"),
    // The answers to the extra fields the Support Admin added to the form (see aprFormFields), each kept with the label it had when it was
    // answered, in the order of the form: [{ "key": "...", "label": "...", "value": "..." }]. The Branch of an Administrative expense is kept
    // here too, as { "key": "branch", "label": "Branch", "value": <name>, "ref": <hub branch id> } (see lib/approvals/expense-branch.ts).
    customValues: jsonb("custom_values").$type<{ key: string; label: string; value: string; ref?: string }[]>().notNull().default(sql`'[]'::jsonb`),
    // Expenditure only: the amount was more than the budget left, or no budget exists for the branch, category and year.
    overBudget: boolean("over_budget").notNull().default(false),
    // Resubmit clones a rejected request into a new draft and links back to the original.
    resubmittedFromId: uuid("resubmitted_from_id"),
    // Budget requests only (type "budget"): the event, its income, vendors and, on a revision, why it was revised. See BudgetDetails.
    budgetDetails: jsonb("budget_details").$type<BudgetDetails>(),
    // A revision of an approved budget points at the original budget request (never at another revision), and is numbered 1, 2, 3...
    // The original has neither. At most one revision of a budget can be open at a time (the partial unique index below).
    parentRequestId: uuid("parent_request_id"),
    revisionNo: integer("revision_no"),
    // Reserved for a later import of old Zoho records.
    legacyId: text("legacy_id").unique(),
    reminderLastSentAt: timestamp("reminder_last_sent_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("apr_requests_status_idx").on(t.status),
    index("apr_requests_type_idx").on(t.type),
    index("apr_requests_requester_idx").on(t.requesterUserId),
    index("apr_requests_approver_idx").on(t.currentApproverUserId),
    index("apr_requests_requested_at_idx").on(t.requestedAt),
    index("apr_requests_fy_idx").on(t.financialYear),
    index("apr_requests_parent_idx").on(t.parentRequestId),
    unique("apr_requests_parent_revision_uq").on(t.parentRequestId, t.revisionNo),
    uniqueIndex("apr_requests_one_open_revision_uq").on(t.parentRequestId).where(sql`${t.parentRequestId} is not null and ${t.status} in ('draft', 'pending')`),
  ],
);

/**
 * What a budget request holds besides its amount (apr_requests.amount_paise is the total budget requested). Money is integer paise.
 * `financialYear` is the year the event's budget belongs to, as the requester chose it ("2026-27"). Income and expenses are lists of named
 * rows; budgets raised before that have the four fixed income lines in `income` instead (read them with incomeLinesOf in budget.ts).
 */
export type BudgetDetails = {
  eventName: string;
  description: string;
  departmentId: string;
  /** The department's name when the request was raised, so it still reads right if the department is renamed or removed. */
  departmentName: string;
  financialYear: string;
  incomeLines?: { name: string; amountPaise: number }[];
  expenseLines?: { name: string; amountPaise: number }[];
  /** Budgets raised before income became rows (read only, never written now). */
  income?: { sponsorshipPaise: number | null; stallPaise: number | null; participantsPaise: number | null; otherPaise: number | null };
  /** The vendors' names (kept for older readers and exports; vendorLines has the names with their amounts). */
  vendors: string[];
  /** Each vendor with its amount. Budgets raised before vendors had amounts have none (read them with vendorLinesOf in budget.ts). */
  vendorLines?: { name: string; amountPaise: number }[];
  /** Revisions only: why the budget had to change. */
  revisionReason?: string | null;
};

/**
 * How the request forms are laid out, set by the Support Admin. A row either overrides one of the built-in fields of a form (its label, its
 * place in the order, whether it is shown) or is an extra field the Support Admin added (builtin = false). Built-in fields with no row keep
 * their defaults (see src/lib/approvals/form-fields.ts). Forms: hr, large (expenditure of the threshold and above), small (below it).
 */
export const aprFormFields = pgTable(
  "apr_form_fields",
  {
    id: id(),
    form: text("form").notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    builtin: boolean("builtin").notNull().default(false),
    // Extra fields only: text, textarea, number, date or select.
    kind: text("kind").notNull().default("text"),
    required: boolean("required").notNull().default(false),
    hidden: boolean("hidden").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    // Extra fields of kind select: the choices.
    options: text("options").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [unique("apr_form_fields_form_key_uq").on(t.form, t.key)],
);

export const aprExpenditureDetails = pgTable("apr_expenditure_details", {
  requestId: uuid("request_id").primaryKey().references(() => aprRequests.id, { onDelete: "cascade" }),
  categoryId: uuid("category_id").notNull().references(() => aprCategories.id, { onDelete: "restrict" }),
  natureOfExpenditure: text("nature_of_expenditure"),
  // Old requests keep the branch they were raised with; new ones have none (the form no longer asks for it).
  branchId: uuid("branch_id").references(() => aprBranches.id, { onDelete: "restrict" }),
  // Snapshots taken on the server at submit time.
  budgetAllocatedPaise: paise("budget_allocated_paise"),
  budgetAvailablePaise: paise("budget_available_paise"),
  budgetRemainingPaise: paise("budget_remaining_paise"),
  differencePaise: paise("difference_paise"),
  // Required on the small form, optional on the large one, so the form decides.
  vendorName: text("vendor_name"),
  taxInvoiceDate: date("tax_invoice_date"),
  expenseDate: date("expense_date"),
  publicationTypeId: uuid("publication_type_id").references(() => aprPublicationTypes.id, { onDelete: "restrict" }),
  publicationId: uuid("publication_id").references(() => aprPublications.id, { onDelete: "restrict" }),
});

export const aprHrDetails = pgTable("apr_hr_details", {
  requestId: uuid("request_id").primaryKey().references(() => aprRequests.id, { onDelete: "cascade" }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  hrCategoryId: uuid("hr_category_id").notNull().references(() => aprHrCategories.id, { onDelete: "restrict" }),
  description: text("description"),
  // Only when the request carries an amount: the budget it is spent from (branch and expense category), and what the budget looked like
  // when it was submitted. Such a request counts against that budget like an expenditure does.
  branchId: uuid("branch_id").references(() => aprBranches.id, { onDelete: "restrict" }),
  budgetCategoryId: uuid("budget_category_id").references(() => aprCategories.id, { onDelete: "restrict" }),
  budgetAllocatedPaise: paise("budget_allocated_paise"),
  budgetAvailablePaise: paise("budget_available_paise"),
  budgetRemainingPaise: paise("budget_remaining_paise"),
});

export const aprAttachments = pgTable(
  "apr_attachments",
  {
    id: id(),
    requestId: uuid("request_id").notNull().references(() => aprRequests.id, { onDelete: "cascade" }),
    slot: aprAttachmentSlot("slot").notNull(),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("apr_attachments_request_idx").on(t.requestId)],
);

/**
 * ERPOne: uploaded files live in the ERP's private file storage (lib/storage), in parts small enough for one request each (the host caps a
 * request body at about 4.5 MB, the module allows 10 MB per file); this row and apr_file_chunks say where. A file is "attached" once a submitted request points at it; unattached ones are leftovers that a
 * cleanup can drop. The bytes are only ever served through an authorised route, so a file is private by construction.
 */
export const aprFiles = pgTable(
  "apr_files",
  {
    id: id(),
    uploadedBy: uuid("uploaded_by").notNull(),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    chunkCount: integer("chunk_count").notNull(),
    attached: boolean("attached").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("apr_files_uploader_idx").on(t.uploadedBy, t.createdAt)],
);

/** One slice of a file, 3 MB at most. ERPOne: its bytes are in file storage at storage_path; the database keeps only where and how big. */
export const aprFileChunks = pgTable(
  "apr_file_chunks",
  {
    fileId: uuid("file_id").notNull().references(() => aprFiles.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    size: integer("size").notNull(),
    storagePath: text("storage_path").notNull(),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.idx] })],
);

/** Created at submit from the routing rules, so later rule changes never alter requests already in flight. */
export const aprRequestSteps = pgTable(
  "apr_request_steps",
  {
    id: id(),
    requestId: uuid("request_id").notNull().references(() => aprRequests.id, { onDelete: "cascade" }),
    stepNo: integer("step_no").notNull(),
    stepLabel: text("step_label").notNull(),
    approverUserId: uuid("approver_user_id").notNull(),
    approverName: text("approver_name").notNull(),
    status: aprStepStatus("status").notNull().default("waiting"),
    comment: text("comment"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [unique("apr_request_steps_request_step_uq").on(t.requestId, t.stepNo), index("apr_request_steps_approver_idx").on(t.approverUserId, t.status)],
);

/** Append only. Nothing in the code updates or deletes these rows, and the database refuses to delete a request that has any. */
export const aprApprovalEvents = pgTable(
  "apr_approval_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    requestId: uuid("request_id").notNull().references(() => aprRequests.id, { onDelete: "restrict" }),
    action: aprEventAction("action").notNull(),
    stepNo: integer("step_no"),
    actorUserId: uuid("actor_user_id"),
    actorName: text("actor_name").notNull(),
    fromStatus: aprRequestStatus("from_status"),
    toStatus: aprRequestStatus("to_status"),
    comment: text("comment"),
    createdAt: createdAt(),
  },
  (t) => [index("apr_approval_events_request_idx").on(t.requestId, t.createdAt)],
);

/* ------------------------------------------------------ historical imports (migration 0049) */

/**
 * One upload of old approval records (Approval System → Setup & Configuration → Historical Import): the file exactly as it was uploaded,
 * what the administrator decided about its categories, and what happened to every record. An import can be undone while nobody has acted
 * on its tickets; the batch row stays, marked undone, for the audit trail.
 */
export const aprImportBatches = pgTable(
  "apr_import_batches",
  {
    id: id(),
    // Which reader understood the file ("zoho_expenditures"), and the system it came from ("zoho_creator").
    sourceKey: text("source_key").notNull(),
    sourceSystem: text("source_system").notNull(),
    fileName: text("file_name").notNull(),
    fileSha256: text("file_sha256").notNull(),
    recordCount: integer("record_count").notNull(),
    // The file as uploaded (parsed JSON), kept for auditing.
    raw: jsonb("raw").notNull(),
    // Category decisions: { "<source category>": { "categoryId": "..." } | { "created": "<new category id>" } }.
    mapping: jsonb("mapping").notNull().default(sql`'{}'::jsonb`),
    // Counts and one line per record that was not imported: { imported, skipped, failed, rows: [{ legacyId, outcome, message }] }.
    summary: jsonb("summary").notNull().default(sql`'{}'::jsonb`),
    importedById: uuid("imported_by_id"),
    importedByName: text("imported_by_name").notNull(),
    createdAt: createdAt(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneByName: text("undone_by_name"),
  },
  (t) => [index("apr_import_batches_created_idx").on(t.createdAt)],
);

/** What a historical ticket keeps from its source record, beside the ordinary request row (status "historical"). */
export type HistoricalTimelineEntry = { key: string; label: string; at: string | null; sourceText: string | null; actor: string | null; note: string | null };
/**
 * A source value kept as label and text. Two kinds carry more:
 *   "attachment"  a file the source names (value: its file name). The source's export has the name only; attachmentId is set once an
 *                 administrator attaches a recovered copy in the hub.
 *   "listed_by"   when the source has no request date: the time the ticket is sorted and filtered by instead (value: as the source wrote
 *                 it; note: where it came from). It is not the request date, and no financial year or number is taken from it.
 */
export type HistoricalField = { label: string; value: string; kind?: "attachment" | "listed_by"; attachmentId?: string | null; note?: string };
export const aprHistoricalRecords = pgTable(
  "apr_historical_records",
  {
    requestId: uuid("request_id").primaryKey().references(() => aprRequests.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id").notNull().references(() => aprImportBatches.id, { onDelete: "restrict" }),
    sourceSystem: text("source_system").notNull(),
    // The record's own ID in the source system (Zoho's ID), unique per source system: a second import of the same file skips it.
    legacyId: text("legacy_id").notNull(),
    // The status exactly as the source system had it (Approved, Recommend, Pending, Rejected...).
    sourceStatus: text("source_status").notNull(),
    // The requester as the source recorded them, and whether (and why not) they were linked to a hub user.
    requester: jsonb("requester").$type<{ name: string; email: string; linkedUserId: string | null; linkedName: string | null; note: string | null }>().notNull(),
    // The source's category, its own ID, and the hub category it was filed under.
    category: jsonb("category").$type<{ name: string; sourceId: string | null; hubCategoryId: string | null; hubName: string | null }>().notNull(),
    // The source's dates and amount as written there (before any conversion).
    sourceDates: jsonb("source_dates").$type<HistoricalField[]>().notNull().default(sql`'[]'::jsonb`),
    // What the source shows about the approval, in time order. Only what the source records: no approver is ever guessed.
    timeline: jsonb("timeline").$type<HistoricalTimelineEntry[]>().notNull().default(sql`'[]'::jsonb`),
    // Things an administrator should know (no amount, no email, approved without a DG time, requester not matched...).
    notes: text("notes").array().notNull().default(sql`'{}'::text[]`),
    // Source fields the Approval System has no place for, kept as label and value.
    extra: jsonb("extra").$type<HistoricalField[]>().notNull().default(sql`'[]'::jsonb`),
    // The record exactly as it was in the uploaded file.
    sourceRecord: jsonb("source_record").notNull(),
    importedAt: createdAt(),
  },
  (t) => [unique("apr_historical_records_source_legacy_uq").on(t.sourceSystem, t.legacyId), index("apr_historical_records_batch_idx").on(t.batchId)],
);

/* ------------------------------------------------------ notifications, audit */

/** The bell: one row per person per thing that happened. */
export const aprNotifications = pgTable(
  "apr_notifications",
  {
    id: id(),
    userId: uuid("user_id").notNull(),
    requestId: uuid("request_id").references(() => aprRequests.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("apr_notifications_user_idx").on(t.userId, t.createdAt)],
);

/** Every admin change to masters, routing rules, roles and settings. Request history lives in apr_approval_events instead. */
export const aprAdminAudit = pgTable(
  "apr_admin_audit",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorUserId: uuid("actor_user_id"),
    actorName: text("actor_name").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    createdAt: createdAt(),
  },
  (t) => [index("apr_admin_audit_created_idx").on(t.createdAt)],
);

/** Hits on rate-limited routes (submit, upload). A table, not memory, because serverless instances do not share memory. */
export const aprRateLimits = pgTable(
  "apr_rate_limits",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    bucket: text("bucket").notNull(),
    userId: uuid("user_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("apr_rate_limits_idx").on(t.bucket, t.userId, t.createdAt)],
);

export type AprRequestType = (typeof aprRequestType.enumValues)[number];
export type AprRequestStatus = (typeof aprRequestStatus.enumValues)[number];
