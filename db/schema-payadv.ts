/**
 * Payment Desk (Payment Advice, Cash Voucher, Staff Reimbursement, Refund): database tables.
 *
 * Everything here is NEW and additive: no existing ERP1 table is changed. Every table is prefixed
 * `pa_`. The module is multi-organisation: every row except `pa_organizations` itself carries
 * `org_id`, and every query in db/payadv/* filters on it (tests/payadv-isolation.db.test.ts checks
 * that no table is missing the column).
 *
 * The request tables follow the original Payment Advice application column for column (so every
 * rule that was driven by a timestamp there is driven by the same timestamp here). What is
 * different: nothing is ACME-specific, branches / departments / authorities / numbering / document
 * rules / approval stages are rows an organisation edits in its back office.
 */
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { appUsers, branches, departments, designations, invSuppliers } from "./schema";

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });
const orgId = () => uuid("org_id").notNull().references(() => paOrganizations.id);

// ---------------------------------------------------------------------------------------------
// Organisations, people and access
// ---------------------------------------------------------------------------------------------

export const paOrganizations = pgTable("pa_organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Short code used in numbers, e.g. "ACME" gives ACME/2026-27/0001. Unique across organisations. */
  code: text("code").notNull().unique(),
  address: text("address").notNull().default(""),
  email: text("email"),
  phone: text("phone"),
  gstin: text("gstin"),
  logoUrl: text("logo_url"),
  /** Heading printed on the PDFs (e.g. the full legal name). Empty = the organisation name. */
  letterheadTitle: text("letterhead_title"),
  /** The paper form number printed on the Payment Advice PDF, if the organisation has one. */
  formNumber: text("form_number"),
  /** Organisation settings (token lifetimes, stale-after days ...), validated in lib/payadv/org-settings.ts. */
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
});

export const paDepartments = pgTable(
  "pa_departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text("name").notNull(),
    code: text("code"),
    /** The department head (used by approval stages that go to "the department head"). */
    headEmployeeId: uuid("head_employee_id").references((): AnyPgColumn => paEmployees.id),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
    /** ERPOne shared lists: the ERP department this row mirrors (name and on/off come from Settings > Lists). */
    erpCode: text("erp_code").references(() => departments.code),
  },
  (t) => [unique("pa_departments_org_name").on(t.orgId, t.name), unique("pa_departments_org_erp").on(t.orgId, t.erpCode)],
);

export const paBranches = pgTable(
  "pa_branches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text("name").notNull(),
    code: text("code"),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
    /** ERPOne shared lists: the ERP branch this row mirrors. */
    erpId: uuid("erp_id").references(() => branches.id),
  },
  (t) => [unique("pa_branches_org_name").on(t.orgId, t.name), unique("pa_branches_org_erp").on(t.orgId, t.erpId)],
);

export const paDesignations = pgTable(
  "pa_designations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
    /** ERPOne shared lists: the ERP designation this row mirrors. */
    erpId: uuid("erp_id").references(() => designations.id),
  },
  (t) => [unique("pa_designations_org_name").on(t.orgId, t.name), unique("pa_designations_org_erp").on(t.orgId, t.erpId)],
);

/** The roster of people who submit (the original "staff_members"), with department, branch, designation and reporting manager. */
export const paEmployees = pgTable(
  "pa_employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    fullName: text("full_name").notNull(),
    email: text("email"),
    departmentId: uuid("department_id").references(() => paDepartments.id),
    branchId: uuid("branch_id").references(() => paBranches.id),
    designationId: uuid("designation_id").references(() => paDesignations.id),
    reportingManagerId: uuid("reporting_manager_id").references((): AnyPgColumn => paEmployees.id),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
    updatedAt: ts("updated_at"),
    /** ERPOne shared lists: the ERP user this staff member is (name, email, department, branch, designation and on/off follow the ERP). */
    appUserId: uuid("app_user_id").references(() => appUsers.id),
  },
  (t) => [index("pa_employees_org_idx").on(t.orgId, t.fullName), unique("pa_employees_org_user").on(t.orgId, t.appUserId)],
);

/** The original "recommending_authorities": the officers whose recommendation a request waits for. */
export const paAuthorities = pgTable(
  "pa_authorities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text("name").notNull(),
    email: text("email"),
    employeeId: uuid("employee_id").references(() => paEmployees.id),
    /** Executive authority (the original "DG"): sees the executive dashboard, cannot reject finally. */
    isExecutive: boolean("is_executive").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
  },
  (t) => [index("pa_authorities_org_idx").on(t.orgId)],
);

/** Which authorities apply to which employee, in order (sort_order 1 = default). The original "staff_authority_options". */
export const paEmployeeAuthorities = pgTable(
  "pa_employee_authorities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid("employee_id").notNull().references(() => paEmployees.id, { onDelete: "cascade" }),
    authorityId: uuid("authority_id").notNull().references(() => paAuthorities.id),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [unique("pa_employee_authorities_uq").on(t.employeeId, t.authorityId)],
);

/** A person (an ERP1 sign-in) who belongs to an organisation. The ONLY link between the global user list and an organisation. */
export const paOrgMembers = pgTable(
  "pa_org_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    appUserId: uuid("app_user_id").notNull().references(() => appUsers.id),
    employeeId: uuid("employee_id").references(() => paEmployees.id),
    /** The authority this person acts as (for the Recommending Authority role). */
    authorityId: uuid("authority_id").references(() => paAuthorities.id),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
  },
  (t) => [unique("pa_org_members_uq").on(t.orgId, t.appUserId), index("pa_org_members_user_idx").on(t.appUserId)],
);

/** Roles of an organisation. Seeded from the original roles, then edited freely by the organisation. */
export const paRoles = pgTable(
  "pa_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    /** Stable key for the seeded roles (ORG_ADMIN, FINANCE_ALL ...); null for roles the organisation made. */
    key: text("key"),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    permissions: text("permissions").array().notNull().default(sql`'{}'::text[]`),
    /** "branch" / "department" / "self" make dashboard access scoped; null = whole organisation. */
    dashboardScope: text("dashboard_scope"),
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: created(),
  },
  (t) => [unique("pa_roles_org_name").on(t.orgId, t.name)],
);

export const paMemberRoles = pgTable(
  "pa_member_roles",
  {
    orgId: orgId(),
    memberId: uuid("member_id").notNull().references(() => paOrgMembers.id, { onDelete: "cascade" }),
    roleId: uuid("role_id").notNull().references(() => paRoles.id, { onDelete: "cascade" }),
    /** Exact branch name or department name for roles whose dashboard scope is "branch" / "department". */
    scopeValue: text("scope_value"),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.roleId] })],
);

// ---------------------------------------------------------------------------------------------
// Configuration: request types, numbering, documents, dropdown lists
// ---------------------------------------------------------------------------------------------

/** Per organisation and request type: on/off, wording and the number prefix. Types: PAYMENT_ADVICE, CASH_VOUCHER, REIMBURSEMENT, REFUND. */
export const paRequestTypes = pgTable(
  "pa_request_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    type: text("type").notNull(),
    label: text("label").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Number prefix. The number is `<prefix>/<financial year>/<4 digits>`, e.g. CASH/ACME/2026-27/0001. */
    serialPrefix: text("serial_prefix").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [unique("pa_request_types_uq").on(t.orgId, t.type)],
);

/** Gapless number counters (SELECT ... FOR UPDATE), per organisation, financial year and series. */
export const paSerialCounters = pgTable(
  "pa_serial_counters",
  {
    orgId: orgId(),
    financialYear: text("financial_year").notNull(),
    series: text("series").notNull(),
    lastNumber: integer("last_number").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.financialYear, t.series] })],
);

/** Which documents a request type asks for, how many, and whether they are required. */
export const paDocumentRules = pgTable(
  "pa_document_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    requestType: text("request_type").notNull(),
    docType: text("doc_type").notNull(),
    label: text("label").notNull(),
    minCount: integer("min_count").notNull().default(0),
    maxCount: integer("max_count").notNull().default(1),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [unique("pa_document_rules_uq").on(t.orgId, t.requestType, t.docType)],
);

/** Editable dropdown lists, e.g. list_key TDS_RATE ("0", "1", "2", "5", "10", "31.2"). */
export const paOptions = pgTable(
  "pa_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    listKey: text("list_key").notNull(),
    label: text("label").notNull(),
    value: text("value").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [unique("pa_options_uq").on(t.orgId, t.listKey, t.value)],
);

// ---------------------------------------------------------------------------------------------
// Approval workflows
// ---------------------------------------------------------------------------------------------

/**
 * A chain of approval stages for a request type, optionally only for one department. The most
 * specific active workflow wins (department + type, then type alone). A request copies the chain
 * into pa_requests.stage_plan when it is submitted, so later changes never touch requests already in flight.
 */
export const paWorkflows = pgTable(
  "pa_workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text("name").notNull(),
    requestType: text("request_type").notNull(),
    departmentId: uuid("department_id").references(() => paDepartments.id),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
    updatedAt: ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (t) => [index("pa_workflows_org_idx").on(t.orgId, t.requestType)],
);

/**
 * kind: AUTHORITY (recommendation by the authority chosen on the form), RECEIVE, VERIFY, PAYMENT
 * (the original Finance steps) or APPROVAL (an extra level the organisation adds).
 * approverMode (APPROVAL only): USER, ROLE, REPORTING_MANAGER, DEPARTMENT_HEAD.
 */
export const paWorkflowStages = pgTable(
  "pa_workflow_stages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    workflowId: uuid("workflow_id").notNull().references(() => paWorkflows.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    approverMode: text("approver_mode"),
    approverMemberId: uuid("approver_member_id").references(() => paOrgMembers.id),
    approverRoleId: uuid("approver_role_id").references(() => paRoles.id),
    /** A second person who may act in place of the first (used while the first is away). */
    alternateMemberId: uuid("alternate_member_id").references(() => paOrgMembers.id),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [unique("pa_workflow_stages_pos").on(t.workflowId, t.position)],
);

// ---------------------------------------------------------------------------------------------
// Vendors
// ---------------------------------------------------------------------------------------------

export const paVendors = pgTable(
  "pa_vendors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    companyName: text("company_name").notNull(),
    contactPerson: text("contact_person"),
    contactPhone: text("contact_phone"),
    address: text("address"),
    email: text("email"),
    gstin: text("gstin"),
    udyamNumber: text("udyam_number"),
    isMsme: boolean("is_msme").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: created(),
    updatedAt: ts("updated_at"),
    /** ERPOne shared lists: the ERP supplier this vendor is (company, contact, phone, email, GSTIN, address and on/off are shared). */
    invSupplierId: uuid("inv_supplier_id").references(() => invSuppliers.id),
  },
  (t) => [index("pa_vendors_org_idx").on(t.orgId, t.companyName), unique("pa_vendors_org_supplier").on(t.orgId, t.invSupplierId)],
);

export const paVendorBankAccounts = pgTable(
  "pa_vendor_bank_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    vendorId: uuid("vendor_id").notNull().references(() => paVendors.id),
    bankAccountNo: text("bank_account_no").notNull(),
    bankIfsc: text("bank_ifsc").notNull(),
    beneficiaryName: text("beneficiary_name").notNull(),
    sourceRequestId: uuid("source_request_id").references((): AnyPgColumn => paRequests.id),
    lastUsedAt: ts("last_used_at"),
    /** Empty = visible to everyone; otherwise only a submitter whose email is listed may use this account. */
    restrictedToEmails: text("restricted_to_emails").array(),
    createdAt: created(),
  },
  (t) => [unique("pa_vendor_bank_accounts_uq").on(t.vendorId, t.bankAccountNo, t.bankIfsc)],
);

/** A submitter's request to add a new vendor, filed with a Payment Advice. Stage is derived from the nullable timestamps. */
export const paVendorRequests = pgTable(
  "pa_vendor_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    requestedName: text("requested_name").notNull(),
    requestedAddress: text("requested_address").notNull(),
    requestedGstin: text("requested_gstin"),
    msmeStatus: text("msme_status"),
    msmeDocumentUrl: text("msme_document_url"),
    msmeDocumentType: text("msme_document_type"),
    requestedVendorEmail: text("requested_vendor_email").notNull(),
    requestedByName: text("requested_by_name").notNull(),
    requestedByEmail: text("requested_by_email").notNull(),
    msmeEmailSentAt: ts("msme_email_sent_at"),
    msmeEmailMessageId: text("msme_email_message_id"),
    requestId: uuid("request_id").notNull().references((): AnyPgColumn => paRequests.id),
    approvedAt: ts("approved_at"),
    approvedBy: text("approved_by"),
    approvedVendorId: uuid("approved_vendor_id").references(() => paVendors.id),
    sentBackAt: ts("sent_back_at"),
    sentBackBy: text("sent_back_by"),
    sentBackRemarks: text("sent_back_remarks"),
    createdAt: created(),
  },
  (t) => [index("pa_vendor_requests_org_idx").on(t.orgId, t.createdAt)],
);

// ---------------------------------------------------------------------------------------------
// Requests: Payment Advice (NEFT), Cash Voucher, Staff Reimbursement
// ---------------------------------------------------------------------------------------------

/** The stage chain copied from the workflow at submission. */
export type StagePlanItem = {
  id: string;
  position: number;
  kind: "AUTHORITY" | "RECEIVE" | "VERIFY" | "PAYMENT" | "APPROVAL";
  name: string;
  approverMode?: "USER" | "ROLE" | "REPORTING_MANAGER" | "DEPARTMENT_HEAD" | null;
  approverMemberId?: string | null;
  approverRoleId?: string | null;
  alternateMemberId?: string | null;
};

/**
 * One row per request. Column for column the original `payment_advices`, minus the Advance and
 * unused phase-2 columns, plus org_id, request_type, the workflow and the stage plan. The pipeline
 * stage is derived from the nullable timestamps exactly as in the original.
 */
export const paRequests = pgTable(
  "pa_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    /** PAYMENT_ADVICE (NEFT) | CASH_VOUCHER | REIMBURSEMENT (cash or online) */
    requestType: text("request_type").notNull(),
    serialNo: text("serial_no").notNull(),
    financialYear: text("financial_year").notNull(),
    status: text("status").notNull(), // SUBMITTED | SENT_BACK | REJECTED | APPROVED
    formDate: date("form_date").notNull(),

    vendorId: uuid("vendor_id").references(() => paVendors.id),
    pendingVendorRequestId: uuid("pending_vendor_request_id").references((): AnyPgColumn => paVendorRequests.id),
    payeeName: text("payee_name").notNull(),
    payeeAddress: text("payee_address").notNull(),
    payeeEmail: text("payee_email"),
    payeeContactPerson: text("payee_contact_person"),
    payeeContactPhone: text("payee_contact_phone"),
    payeeGstin: text("payee_gstin"),
    payeeUdyamNumber: text("payee_udyam_number"),

    poNumber: text("po_number"),
    poDate: date("po_date"),
    deliveryChallanNo: text("delivery_challan_no"),
    deliveryChallanDate: date("delivery_challan_date"),
    billNo: text("bill_no").notNull(),
    billDate: date("bill_date").notNull(),

    amount: money("amount").notNull(),
    billPassedFor: money("bill_passed_for"),
    basicAmount: money("basic_amount"),
    gstAmount: money("gst_amount"),
    gstSettled: boolean("gst_settled").notNull().default(false),
    gstSettledBy: text("gst_settled_by"),
    gstSettledAt: ts("gst_settled_at"),
    arrearsAmount: money("arrears_amount"),
    arrearsTdsPercent: numeric("arrears_tds_percent", { precision: 5, scale: 2 }),
    currentTdsPercent: numeric("current_tds_percent", { precision: 5, scale: 2 }),
    payableAmount: money("payable_amount"),
    totalPaid: money("total_paid").notNull().default("0"),

    natureOfExpenditure: text("nature_of_expenditure").notNull(),
    enclosures: text("enclosures"),
    specialRemarks: text("special_remarks"),

    paymentMode: text("payment_mode").notNull(), // NEFT | CASH
    bankAccountNo: text("bank_account_no"),
    bankIfsc: text("bank_ifsc"),
    beneficiaryName: text("beneficiary_name"),
    bankName: text("bank_name"),
    bankDetailsMismatch: boolean("bank_details_mismatch").notNull().default(false),
    cashVoucherNo: text("cash_voucher_no"),

    submittedByName: text("submitted_by_name").notNull(),
    submittedByEmail: text("submitted_by_email").notNull(),
    submittedByDepartment: text("submitted_by_department").notNull(),
    branch: text("branch"),
    submittedByMemberId: uuid("submitted_by_member_id").references(() => paOrgMembers.id),
    recommendingAuthorityId: uuid("recommending_authority_id").notNull().references(() => paAuthorities.id),

    submittedAt: ts("submitted_at").notNull(),
    approvedAt: ts("approved_at"),
    approvedByName: text("approved_by_name"),
    sentBackAt: ts("sent_back_at"),
    adminRemarks: text("admin_remarks"),
    editToken: text("edit_token").unique(),
    editTokenExpiresAt: ts("edit_token_expires_at"),
    revisionCount: integer("revision_count").notNull().default(0),
    rejectedAt: ts("rejected_at"),
    rejectedBy: text("rejected_by"),
    rejectionRemarks: text("rejection_remarks"),

    authorityApprovedAt: ts("authority_approved_at"),
    authorityRejectedAt: ts("authority_rejected_at"),
    authorityRemarks: text("authority_remarks"),
    authorityToken: text("authority_token").unique(),
    authorityTokenExpiresAt: ts("authority_token_expires_at"),

    financeReceivedAt: ts("finance_received_at"),
    verifiedAt: ts("verified_at"),
    verifiedBy: text("verified_by"),
    paymentDoneAt: ts("payment_done_at"),
    paymentDoneBy: text("payment_done_by"),

    workflowId: uuid("workflow_id").references(() => paWorkflows.id),
    stagePlan: jsonb("stage_plan").$type<StagePlanItem[]>().notNull().default([]),

    createdAt: created(),
    updatedAt: ts("updated_at"),
  },
  (t) => [
    unique("pa_requests_serial_uq").on(t.orgId, t.serialNo),
    index("pa_requests_org_status_idx").on(t.orgId, t.status, t.submittedAt),
    index("pa_requests_authority_idx").on(t.orgId, t.recommendingAuthorityId),
    check("pa_requests_type_check", sql`${t.requestType} in ('PAYMENT_ADVICE', 'CASH_VOUCHER', 'REIMBURSEMENT')`),
  ],
);

export const paAttachments = pgTable(
  "pa_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    requestId: uuid("request_id").notNull().references(() => paRequests.id, { onDelete: "cascade" }),
    docType: text("doc_type").notNull(),
    fileName: text("file_name").notNull(),
    blobPathname: text("blob_pathname").notNull(),
    blobUrl: text("blob_url").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedAt: created().$defaultFn(() => new Date()),
  },
  (t) => [index("pa_attachments_request_idx").on(t.requestId)],
);

/** Itemised "Nature of Expenditure" rows (Cash Voucher and Reimbursement). */
export const paCashVoucherItems = pgTable("pa_cash_voucher_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: orgId(),
  requestId: uuid("request_id").notNull().references(() => paRequests.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  amount: money("amount").notNull(),
  billNo: text("bill_no"),
  billDate: date("bill_date"),
  attachmentId: uuid("attachment_id").references(() => paAttachments.id, { onDelete: "set null" }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: created(),
});

/** Multi-part NEFT payments recorded by Finance. Their sum is mirrored into pa_requests.total_paid in the same transaction. */
export const paPaymentEntries = pgTable("pa_payment_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: orgId(),
  requestId: uuid("request_id").notNull().references(() => paRequests.id, { onDelete: "cascade" }),
  amount: money("amount").notNull(),
  remarks: text("remarks").notNull(),
  paidAt: ts("paid_at").notNull().defaultNow(),
  paidBy: text("paid_by").notNull(),
  createdAt: created(),
});

/**
 * Approvals by the extra (APPROVAL) stages an organisation adds. One row per stage per submission
 * round (revision). Rows are never overwritten or deleted, so history survives workflow changes.
 * Either request_id (Payment Advice family) or refund_id is set.
 */
export const paRequestApprovals = pgTable(
  "pa_request_approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    requestId: uuid("request_id").references(() => paRequests.id, { onDelete: "cascade" }),
    refundId: uuid("refund_id").references((): AnyPgColumn => paRefundRequests.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull().default(0),
    stageId: text("stage_id").notNull(),
    stageName: text("stage_name").notNull(),
    position: integer("position").notNull(),
    decision: text("decision").notNull(), // APPROVED | SENT_BACK | REJECTED
    actedByName: text("acted_by_name").notNull(),
    actedByMemberId: uuid("acted_by_member_id").references(() => paOrgMembers.id),
    remarks: text("remarks"),
    actedAt: ts("acted_at").notNull().defaultNow(),
  },
  (t) => [
    index("pa_request_approvals_request_idx").on(t.requestId),
    index("pa_request_approvals_refund_idx").on(t.refundId),
    check("pa_request_approvals_target_check", sql`(${t.requestId} is not null) <> (${t.refundId} is not null)`),
    check("pa_request_approvals_decision_check", sql`${t.decision} in ('APPROVED', 'SENT_BACK', 'REJECTED')`),
  ],
);

// ---------------------------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------------------------

export type RefundDocument = { type: "EMAIL_COPY" | "CANCELLED_CHEQUE" | "OTHER"; fileName: string; blobPathname: string; blobUrl: string; sizeBytes: number };

export const paRefundRequests = pgTable(
  "pa_refund_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    serialNo: text("serial_no").notNull(),
    financialYear: text("financial_year").notNull(),
    requestDate: date("request_date").notNull(),
    submittedByName: text("submitted_by_name").notNull(),
    submittedByEmail: text("submitted_by_email").notNull(),
    submittedByDepartment: text("submitted_by_department").notNull(),
    branch: text("branch").notNull(),
    /** The authority's name as chosen on the form (kept as text, like the original) and the authority row it resolves to. */
    recommendingAuthority: text("recommending_authority").notNull(),
    authorityId: uuid("authority_id").references(() => paAuthorities.id),
    payeeName: text("payee_name").notNull(),
    payeeAddress: text("payee_address"),
    payeeContactPerson: text("payee_contact_person"),
    payeeContactPhone: text("payee_contact_phone"),
    payeeEmail: text("payee_email"),
    payeeGstin: text("payee_gstin"),
    payeeUdyamNumber: text("payee_udyam_number"),
    basicAmount: money("basic_amount").notNull(),
    gstAmount: money("gst_amount").notNull(),
    totalAmount: money("total_amount").notNull(),
    natureOfExpenditure: text("nature_of_expenditure").notNull(),
    fromDate: date("from_date").notNull(),
    bankName: text("bank_name"),
    beneficiaryName: text("beneficiary_name"),
    bankAccountNo: text("bank_account_no"),
    bankIfsc: text("bank_ifsc"),
    enclosures: text("enclosures"),
    specialRemarks: text("special_remarks"),
    documents: jsonb("documents").$type<RefundDocument[]>().notNull().default([]),
    submittedByMemberId: uuid("submitted_by_member_id").references(() => paOrgMembers.id),
    workflowId: uuid("workflow_id").references(() => paWorkflows.id),
    stagePlan: jsonb("stage_plan").$type<StagePlanItem[]>().notNull().default([]),
    revisionCount: integer("revision_count").notNull().default(0),
    createdAt: created(),
  },
  (t) => [
    unique("pa_refund_requests_serial_uq").on(t.orgId, t.serialNo),
    index("pa_refund_requests_org_idx").on(t.orgId, t.createdAt),
    check("pa_refund_basic_check", sql`${t.basicAmount} >= 0`),
    check("pa_refund_gst_check", sql`${t.gstAmount} >= 0`),
    check("pa_refund_total_positive_check", sql`${t.totalAmount} > 0`),
    check("pa_refund_total_matches_check", sql`${t.totalAmount} = ${t.basicAmount} + ${t.gstAmount}`),
    check("pa_refund_from_date_check", sql`${t.fromDate} <= ${t.requestDate}`),
    check("pa_refund_ifsc_check", sql`${t.bankIfsc} is null or ${t.bankIfsc} ~ '^[A-Z]{4}0[A-Z0-9]{6}$'`),
    check("pa_refund_gstin_check", sql`${t.payeeGstin} is null or ${t.payeeGstin} ~ '^[0-9A-Z]{15}$'`),
    check("pa_refund_documents_check", sql`jsonb_typeof(${t.documents}) = 'array'`),
  ],
);

/** The authority's decision on a refund: one row per refund, only once it is decided (no row = waiting). */
export const paRefundReviews = pgTable(
  "pa_refund_reviews",
  {
    refundId: uuid("refund_id").primaryKey().references(() => paRefundRequests.id),
    orgId: orgId(),
    decision: text("decision").notNull(), // RECOMMENDED | SENT_BACK | REJECTED
    decidedByName: text("decided_by_name").notNull(),
    decidedByAuthorityId: uuid("decided_by_authority_id").references(() => paAuthorities.id),
    decidedAt: ts("decided_at").notNull().defaultNow(),
    remarks: text("remarks"),
  },
  (t) => [
    check("pa_refund_reviews_decision_check", sql`${t.decision} in ('RECOMMENDED', 'SENT_BACK', 'REJECTED')`),
    check("pa_refund_reviews_reason_check", sql`${t.decision} = 'RECOMMENDED' or (${t.remarks} is not null and length(btrim(${t.remarks})) > 0)`),
  ],
);

/** Past decisions on a refund that was sent back and resubmitted (the review row is replaced on each decision). */
export const paRefundReviewHistory = pgTable(
  "pa_refund_review_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    refundId: uuid("refund_id").notNull().references(() => paRefundRequests.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    decision: text("decision").notNull(),
    decidedByName: text("decided_by_name").notNull(),
    decidedAt: ts("decided_at").notNull(),
    remarks: text("remarks"),
  },
  (t) => [index("pa_refund_review_history_idx").on(t.refundId)],
);

// ---------------------------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------------------------

export const paAuditLog = pgTable(
  "pa_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: orgId(),
    requestId: uuid("request_id").references(() => paRequests.id),
    refundId: uuid("refund_id").references(() => paRefundRequests.id),
    vendorRequestId: uuid("vendor_request_id").references(() => paVendorRequests.id),
    action: text("action").notNull(),
    actor: text("actor").notNull(),
    actorUserId: uuid("actor_user_id").references(() => appUsers.id),
    ipAddress: text("ip_address"),
    details: jsonb("details"),
    createdAt: created(),
  },
  (t) => [index("pa_audit_log_org_idx").on(t.orgId, t.createdAt), index("pa_audit_log_request_idx").on(t.requestId, t.createdAt)],
);

export type PaOrganization = typeof paOrganizations.$inferSelect;
export type PaRequest = typeof paRequests.$inferSelect;
export type PaRefundRequest = typeof paRefundRequests.$inferSelect;
export type PaVendor = typeof paVendors.$inferSelect;
export type PaAuthority = typeof paAuthorities.$inferSelect;
export type PaEmployee = typeof paEmployees.$inferSelect;
export type PaOrgMember = typeof paOrgMembers.$inferSelect;
export type PaRole = typeof paRoles.$inferSelect;
export type PaWorkflow = typeof paWorkflows.$inferSelect;
export type PaWorkflowStage = typeof paWorkflowStages.$inferSelect;
