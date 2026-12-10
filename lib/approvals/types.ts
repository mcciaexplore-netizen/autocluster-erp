/**
 * Approval System: the shapes of the things it works with (requests, steps, masters, settings...).
 *
 * These are plain TypeScript types, NOT a database schema. The Approval System was built in the MCCIA App Hub on its own `apr_*` tables;
 * ERP1 does not carry those tables, migrations or Drizzle table definitions (see APPROVAL-SYSTEM-INTEGRATION.md). The types keep the same
 * field names and meanings as the original rows so the original logic reads unchanged, and so a later persistence layer has an exact contract
 * to fill in (see lib/approvals/store/).
 *
 * Money is integer paise. People are referenced by user id with a snapshot of their name next to it.
 */

/* ------------------------------------------------------------------ enums (values and types) */

// The type list is meant to grow (reimbursement, events, car booking). "budget": an event's budget, sent to one approver the requester
// picks; each revision of an approved budget is a request of its own, linked to the original by parentRequestId.
export const APR_REQUEST_TYPES = ["hr", "expenditure_small", "expenditure_large", "budget"] as const;
export type AprRequestType = (typeof APR_REQUEST_TYPES)[number];

// "returned": an approver sent the request back to the person who raised it, to be corrected and resubmitted to the same approver.
// "historical": an archived record imported from an older approval system; it never takes part in the live workflow.
export const APR_REQUEST_STATUSES = ["draft", "pending", "approved", "rejected", "withdrawn", "returned", "historical"] as const;
export type AprRequestStatus = (typeof APR_REQUEST_STATUSES)[number];

export const APR_STEP_STATUSES = ["waiting", "pending", "approved", "rejected", "skipped", "returned"] as const;
export type AprStepStatus = (typeof APR_STEP_STATUSES)[number];

export const APR_ATTACHMENT_SLOTS = ["file_upload", "file_upload_2", "tax_invoice", "quotation", "supporting"] as const;
export type AprAttachmentSlot = (typeof APR_ATTACHMENT_SLOTS)[number];

export const APR_EVENT_ACTIONS = ["submitted", "assigned", "approved", "rejected", "withdrawn", "resubmitted", "reassigned", "comment", "viewed", "returned"] as const;
export type AprEventAction = (typeof APR_EVENT_ACTIONS)[number];

export const APR_WATCHER_FORMS = ["hr", "expenditure", "budget"] as const;
export type AprWatcherForm = (typeof APR_WATCHER_FORMS)[number];

/* ------------------------------------------------------------------ masters */

export type AprCategory = {
  id: string;
  name: string;
  active: boolean;
  sort: number;
  /** Old spellings from Zoho, so imported records land on the right category. */
  aliases: string[];
  /** Likely duplicates share a group name and show a Merge action in the admin screen. */
  duplicateGroup: string | null;
  /** Set when this category was merged into another one; it is then inactive. */
  mergedIntoId: string | null;
  createdAt: Date;
};
export type AprHrCategory = { id: string; name: string; active: boolean; sort: number; createdAt: Date };
/** The Budget form's Department list, kept by the Approval System itself (the host's own departments are offered beside these). */
export type AprDepartment = { id: string; name: string; active: boolean; sort: number; createdAt: Date };
export type AprBranch = { id: string; name: string; active: boolean; sort: number; createdAt: Date };
export type AprPublicationType = { id: string; name: string; active: boolean; sort: number; createdAt: Date };
export type AprPublication = { id: string; publicationTypeId: string; name: string; active: boolean; createdAt: Date };
/** Legacy per-branch budget (left unused by the original). */
export type AprBudget = { id: string; financialYear: string; branchId: string; categoryId: string; allocatedPaise: number; createdAt: Date };
/** The budget of an expense category for a financial year ("2026-27"). What is used is always the sum of the approved requests. */
export type AprCategoryBudget = { id: string; financialYear: string; categoryId: string; allocatedPaise: number; updatedByName: string | null; updatedAt: Date };
export type AprApproverRule = {
  id: string;
  requestType: AprRequestType;
  stepNo: number;
  stepLabel: string;
  minAmountPaise: number;
  /** null = no upper bound. */
  maxAmountPaise: number | null;
  approverUserIds: string[];
  active: boolean;
};
export type AprSetting = { key: string; value: string; updatedAt: Date };
/** Module roles that cannot be derived from the host: viewer and approvals_admin. */
export type AprUserRole = { userId: string; role: string; grantedById: string | null; grantedAt: Date };
/**
 * Watching rules: users who may read requests of one approval type, print and export them, and are told of each new one, but never decide
 * anything. A rule is either an approval type (formType, with category for Expenditure) or every request one person submits (watchedUserId).
 */
export type AprWatcher = {
  id: string;
  formType: AprWatcherForm | null;
  userId: string;
  category: string | null;
  watchedUserId: string | null;
  addedById: string | null;
  createdAt: Date;
};
/** Serial numbers: one row per prefix and financial year, for example "EXP-2026-27". */
export type AprCounter = { key: string; lastValue: number };

/* ------------------------------------------------------------------ requests */

/**
 * What a budget request holds besides its amount (AprRequest.amountPaise is the total budget requested). Money is integer paise.
 * Income and expenses are lists of named rows; budgets raised before that have the four fixed income lines in `income` instead.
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
  /** Each vendor with its amount. Budgets raised before vendors had amounts have none. */
  vendorLines?: { name: string; amountPaise: number }[];
  /** Revisions only: why the budget had to change. */
  revisionReason?: string | null;
};

export type CustomValue = { key: string; label: string; value: string; ref?: string };

export type AprRequest = {
  id: string;
  /** Set at submit, so drafts have none. Serial per prefix per financial year, for example EXP-2026-27-0001. */
  requestNo: string | null;
  type: AprRequestType;
  status: AprRequestStatus;
  requesterUserId: string;
  requesterName: string;
  requesterEmail: string;
  requestedAt: Date;
  financialYear: string | null;
  currentStep: number;
  totalSteps: number;
  currentApproverUserId: string | null;
  decidedAt: Date | null;
  decisionComment: string | null;
  amountPaise: number | null;
  /** Answers to the extra fields the Support Admin added to the form, each kept with the label it had when answered. */
  customValues: CustomValue[];
  /** Expenditure only: the amount was more than the budget left, or no budget exists. */
  overBudget: boolean;
  /** Resubmit clones a rejected request into a new draft and links back to the original. */
  resubmittedFromId: string | null;
  budgetDetails: BudgetDetails | null;
  /** A revision of an approved budget points at the original budget request and is numbered 1, 2, 3... */
  parentRequestId: string | null;
  revisionNo: number | null;
  /** The record's ID in the system it was imported from (historical tickets). */
  legacyId: string | null;
  reminderLastSentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * How the request forms are laid out, set by the Support Admin. A row either overrides one of the built-in fields of a form (label, order,
 * whether shown) or is an extra field the Support Admin added (builtin = false). Forms: hr, large, small.
 */
export type AprFormField = {
  id: string;
  form: string;
  key: string;
  label: string;
  builtin: boolean;
  /** Extra fields only: text, textarea, number, date or select. */
  kind: string;
  required: boolean;
  hidden: boolean;
  sortOrder: number;
  options: string[];
  createdAt: Date;
};

export type AprExpenditureDetails = {
  requestId: string;
  categoryId: string;
  natureOfExpenditure: string | null;
  /** Old requests keep the branch they were raised with; new ones have none. */
  branchId: string | null;
  budgetAllocatedPaise: number | null;
  budgetAvailablePaise: number | null;
  budgetRemainingPaise: number | null;
  differencePaise: number | null;
  vendorName: string | null;
  taxInvoiceDate: string | null;
  expenseDate: string | null;
  publicationTypeId: string | null;
  publicationId: string | null;
};

export type AprHrDetails = {
  requestId: string;
  firstName: string;
  lastName: string;
  hrCategoryId: string;
  description: string | null;
  branchId: string | null;
  budgetCategoryId: string | null;
  budgetAllocatedPaise: number | null;
  budgetAvailablePaise: number | null;
  budgetRemainingPaise: number | null;
};

export type AprAttachment = {
  id: string;
  requestId: string;
  slot: AprAttachmentSlot;
  fileName: string;
  mime: string;
  size: number;
  storageKey: string;
  uploadedBy: string;
  uploadedAt: Date;
};

/** An uploaded file's record. "attached" once a submitted request points at it; unattached ones are leftovers a cleanup can drop. */
export type AprFile = {
  id: string;
  uploadedBy: string;
  fileName: string;
  mime: string;
  size: number;
  chunkCount: number;
  attached: boolean;
  createdAt: Date;
};

/** Created at submit from the routing rules, so later rule changes never alter requests already in flight. */
export type AprRequestStep = {
  id: string;
  requestId: string;
  stepNo: number;
  stepLabel: string;
  approverUserId: string;
  approverName: string;
  status: AprStepStatus;
  comment: string | null;
  assignedAt: Date | null;
  decidedAt: Date | null;
};

/** Append only: the request's history. */
export type AprApprovalEvent = {
  id: number;
  requestId: string;
  action: AprEventAction;
  stepNo: number | null;
  actorUserId: string | null;
  actorName: string;
  fromStatus: AprRequestStatus | null;
  toStatus: AprRequestStatus | null;
  comment: string | null;
  createdAt: Date;
};

/* ------------------------------------------------------------------ historical imports */

/** One upload of old approval records, the decisions made about it and what happened to every record. */
export type AprImportBatch = {
  id: string;
  sourceKey: string;
  sourceSystem: string;
  fileName: string;
  fileSha256: string;
  recordCount: number;
  /** The file as uploaded (parsed JSON), kept for auditing. */
  raw: unknown;
  /** Category decisions: { "<source category>": { "categoryId": "..." } | { "created": "<new category id>" } }. */
  mapping: unknown;
  /** Counts and one line per record that was not imported. */
  summary: unknown;
  importedById: string | null;
  importedByName: string;
  createdAt: Date;
  undoneAt: Date | null;
  undoneByName: string | null;
};

export type HistoricalTimelineEntry = { key: string; label: string; at: string | null; sourceText: string | null; actor: string | null; note: string | null };
/**
 * A source value kept as label and text. Two kinds carry more:
 *   "attachment"  a file the source names (value: its file name); attachmentId is set once an administrator attaches a recovered copy.
 *   "listed_by"   when the source has no request date: the time the ticket is sorted and filtered by instead.
 */
export type HistoricalField = { label: string; value: string; kind?: "attachment" | "listed_by"; attachmentId?: string | null; note?: string };
/** What a historical ticket keeps from its source record, beside the ordinary request row (status "historical"). */
export type AprHistoricalRecord = {
  requestId: string;
  batchId: string;
  sourceSystem: string;
  legacyId: string;
  sourceStatus: string;
  requester: { name: string; email: string; linkedUserId: string | null; linkedName: string | null; note: string | null };
  category: { name: string; sourceId: string | null; hubCategoryId: string | null; hubName: string | null };
  sourceDates: HistoricalField[];
  timeline: HistoricalTimelineEntry[];
  notes: string[];
  extra: HistoricalField[];
  sourceRecord: unknown;
  importedAt: Date;
};

/* ------------------------------------------------------------------ notifications, audit */

/** The bell: one row per person per thing that happened. */
export type AprNotification = {
  id: string;
  userId: string;
  requestId: string | null;
  title: string;
  body: string | null;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
};

/** Every admin change to masters, routing rules, roles and settings. */
export type AprAdminAudit = {
  id: number;
  actorUserId: string | null;
  actorName: string;
  entity: string;
  entityId: string | null;
  action: string;
  summary: string;
  before: unknown;
  after: unknown;
  createdAt: Date;
};

/** Hits on rate-limited routes (submit, upload). */
export type AprRateLimit = { id: number; bucket: string; userId: string; createdAt: Date };
