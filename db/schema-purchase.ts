import { bigint, boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUsers, departments, files, flowRequests, invCategories, invDocuments, invItems, leads, projects, vendors } from "./schema";
import { paRequests } from "./schema-payadv";

/**
 * ERPOne Module 8: Purchase. Every table here is prefixed pur_, because "purchase_orders" in the main schema is the CUSTOMER's order
 * (Orders & Billing). Nothing here changes a host table except one new nullable column, inv_suppliers.vendor_id (db/schema.ts).
 *
 * Money is whole paise (bigint) where a total is kept, and rupees with four decimals (numeric(14,4)) for a unit rate, as in Inventory.
 * Quantities are numeric(14,3), as in Inventory. People are app users; their names are kept beside them so a document keeps its signatures.
 * A request, a PCS, an order and a receipt are never deleted: they end Rejected, Cancelled or Closed, with a reason.
 */

const qty = (name: string) => numeric(name, { precision: 14, scale: 3 });
const rate = (name: string) => numeric(name, { precision: 14, scale: 4 });
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---- Settings -----------------------------------------------------------------------------------------------------------------------

/** One row (Settings > Purchase). Empty means "not chosen yet" and nothing depends on it until it is. */
export const purSettings = pgTable(
  "pur_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** A PCS compares at least this many suppliers (1 to 3); fewer needs a written reason. */
    minSuppliers: integer("min_suppliers").notNull().default(3),
    /** A request above this amount (paise) needs an approved PCS before it becomes an order. Empty until ACDRI chooses: nothing is enforced. */
    pcsRequiredAbovePaise: bigint("pcs_required_above_paise", { mode: "number" }),
    /** A request waiting for approval this many days gets a reminder (to Purchase and the person who asked). */
    waitDays: integer("wait_days").notNull().default(3),
    /** A vendor agreement that is about to end is told about this many days before its last day, and again at the second number (always closer to the end). */
    contractWarnFirstDays: integer("contract_warn_first_days").notNull().default(30),
    contractWarnSecondDays: integer("contract_warn_second_days").notNull().default(7),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("pur_settings_one_row", sql`${t.id} = 1`),
    check("pur_settings_min_suppliers_ck", sql`${t.minSuppliers} between 1 and 3`),
    check("pur_settings_pcs_above_ck", sql`${t.pcsRequiredAbovePaise} is null or ${t.pcsRequiredAbovePaise} > 0`),
    check("pur_settings_wait_days_ck", sql`${t.waitDays} between 1 and 60`),
    check(
      "pur_settings_contract_warn_ck",
      sql`${t.contractWarnFirstDays} between 1 and 365 and ${t.contractWarnSecondDays} between 1 and 365 and ${t.contractWarnSecondDays} < ${t.contractWarnFirstDays}`,
    ),
  ],
);

/** One row per numbered document: REQUEST, PCS, PO, GRN. Scope and restart stay empty until ACDRI chooses; nothing is numbered until both are set. */
export const purNumberSeries = pgTable(
  "pur_number_series",
  {
    series: text("series").primaryKey(),
    prefix: text("prefix"),
    pattern: text("pattern").notNull().default("{prefix}/{fy}/{seq4}"),
    /** INSTITUTE or DEPARTMENT. */
    scope: text("scope"),
    /** YEAR or MONTH. */
    reset: text("reset"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("pur_number_series_series_ck", sql`${t.series} in ('REQUEST', 'PCS', 'PO', 'GRN')`),
    check("pur_number_series_scope_ck", sql`${t.scope} is null or ${t.scope} in ('INSTITUTE', 'DEPARTMENT')`),
    check("pur_number_series_reset_ck", sql`${t.reset} is null or ${t.reset} in ('YEAR', 'MONTH')`),
  ],
);

/** Running numbers: key is SERIES|period|scope. They never go backwards. */
export const purCounters = pgTable("pur_counters", {
  key: text("key").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

/**
 * The Approval Form's budget bands, kept as GUIDANCE shown on a purchase request (not enforced). Empty until typed in Settings > Purchase:
 * an amount range, the method required (as plain text) and the signatories (plain text, they include roles outside the 13 authority levels).
 */
export const purBands = pgTable(
  "pur_bands",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    amountFromPaise: bigint("amount_from_paise", { mode: "number" }).notNull().default(0),
    /** Empty means "and above". */
    amountToPaise: bigint("amount_to_paise", { mode: "number" }),
    method: text("method").notNull().default(""),
    signatories: text("signatories").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    check("pur_bands_from_ck", sql`${t.amountFromPaise} >= 0`),
    check("pur_bands_range_ck", sql`${t.amountToPaise} is null or ${t.amountToPaise} > ${t.amountFromPaise}`),
  ],
);

// ---- Vendors ------------------------------------------------------------------------------------------------------------------------

/**
 * The supplier registration cum selection format, one row per vendor (the vendors table stays the one vendor list). A vendor without a
 * row here has not been registered yet.
 */
export const purVendorProfiles = pgTable(
  "pur_vendor_profiles",
  {
    vendorId: uuid("vendor_id").primaryKey().references(() => vendors.id, { onDelete: "restrict" }),
    /** DRAFT, ASKED (waiting for approval), APPROVED or REJECTED. Orders go only to an APPROVED vendor. */
    status: text("status").notNull().default("DRAFT"),
    contactPerson: text("contact_person"),
    designation: text("designation"),
    mobile: text("mobile"),
    landline: text("landline"),
    turnover: text("turnover"),
    employees: integer("employees"),
    scopeOfSupply: text("scope_of_supply"),
    certification: text("certification"),
    pan: text("pan"),
    cin: text("cin"),
    gstin: text("gstin"),
    customerDetails: text("customer_details"),
    machineryDetails: text("machinery_details"),
    termsPayment: text("terms_payment"),
    termsDelivery: text("terms_delivery"),
    termsForwarding: text("terms_forwarding"),
    termsTesting: text("terms_testing"),
    termsOther: text("terms_other"),
    auditObservation: text("audit_observation"),
    qualitySystem: text("quality_system"),
    orderHandling: text("order_handling"),
    materialHandling: text("material_handling"),
    postAuditScore: numeric("post_audit_score", { precision: 7, scale: 2 }),
    approvalComments: text("approval_comments"),
    auditedBy: text("audited_by"),
    approvedByName: text("approved_by_name"),
    agreementFileId: uuid("agreement_file_id").references(() => files.id, { onDelete: "set null" }),
    agreementSignedOn: date("agreement_signed_on"),
    /** Why the vendor was deactivated (vendors.is_active false). */
    inactiveReason: text("inactive_reason"),
    registeredBy: uuid("registered_by").references(() => appUsers.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check("pur_vendor_profiles_status_ck", sql`${t.status} in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED')`),
    check("pur_vendor_profiles_score_ck", sql`${t.postAuditScore} is null or ${t.postAuditScore} >= 0`),
    check("pur_vendor_profiles_employees_ck", sql`${t.employees} is null or ${t.employees} >= 0`),
    index("pur_vendor_profiles_status_idx").on(t.status),
  ],
);

/** The services or item groups a vendor may provide (approval row 16). */
export const purVendorServices = pgTable(
  "pur_vendor_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    categoryId: uuid("category_id").references(() => invCategories.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pur_vendor_services_vendor_label_uq").on(t.vendorId, t.label)],
);

// ---- Purchase requests (approval row 12) ---------------------------------------------------------------------------------------------

export const purRequests = pgTable(
  "pur_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestNo: text("request_no").notNull(),
    deptCode: text("dept_code").notNull().references(() => departments.code, { onDelete: "restrict" }),
    requestedBy: uuid("requested_by").references(() => appUsers.id, { onDelete: "set null" }),
    requestedByName: text("requested_by_name").notNull().default(""),
    title: text("title").notNull(),
    reason: text("reason").notNull().default(""),
    /** NORMAL or URGENT. */
    urgency: text("urgency").notNull().default("NORMAL"),
    requiredBy: date("required_by"),
    estimatedPaise: bigint("estimated_paise", { mode: "number" }).notNull().default(0),
    /** DRAFT, ASKED, APPROVED, REJECTED or CONVERTED (an order was made from it). */
    status: text("status").notNull().default("DRAFT"),
    /** Outsourced work: the project or enquiry this purchase is for. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    askedAt: timestamp("asked_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("pur_requests_no_uq").on(t.requestNo),
    index("pur_requests_status_idx").on(t.status),
    index("pur_requests_dept_idx").on(t.deptCode),
    check("pur_requests_status_ck", sql`${t.status} in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED', 'CONVERTED')`),
    check("pur_requests_urgency_ck", sql`${t.urgency} in ('NORMAL', 'URGENT')`),
    check("pur_requests_amount_ck", sql`${t.estimatedPaise} >= 0`),
  ],
);

export const purRequestLines = pgTable(
  "pur_request_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id").notNull().references(() => purRequests.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    itemId: uuid("item_id").references(() => invItems.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    quantity: qty("quantity").notNull(),
    unit: text("unit").notNull().default(""),
  },
  (t) => [uniqueIndex("pur_request_lines_no_uq").on(t.requestId, t.lineNo), check("pur_request_lines_qty_ck", sql`${t.quantity} > 0`)],
);

export const purRequestFiles = pgTable(
  "pur_request_files",
  {
    requestId: uuid("request_id").notNull().references(() => purRequests.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.fileId] })],
);

/** The vendors the person asking would prefer the goods or the work to come from (MOM). A hint for Purchase, not a rule: Purchase still compares quotations. */
export const purRequestVendors = pgTable(
  "pur_request_vendors",
  {
    requestId: uuid("request_id").notNull().references(() => purRequests.id, { onDelete: "cascade" }),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "restrict" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.vendorId] }), index("pur_request_vendors_vendor_idx").on(t.vendorId)],
);

// ---- Vendor quotations and the price comparison statement (approval row 13) -------------------------------------------------------------

export const purQuotes = pgTable(
  "pur_quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestId: uuid("request_id").notNull().references(() => purRequests.id, { onDelete: "restrict" }),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "restrict" }),
    basePaise: bigint("base_paise", { mode: "number" }).notNull(),
    paymentDays: integer("payment_days"),
    warrantyMonths: integer("warranty_months"),
    freightPaise: bigint("freight_paise", { mode: "number" }).notNull().default(0),
    taxPaise: bigint("tax_paise", { mode: "number" }).notNull().default(0),
    packingPaise: bigint("packing_paise", { mode: "number" }).notNull().default(0),
    leadWeeks: numeric("lead_weeks", { precision: 6, scale: 1 }),
    remark: text("remark").notNull().default(""),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("pur_quotes_request_vendor_uq").on(t.requestId, t.vendorId),
    check("pur_quotes_amounts_ck", sql`${t.basePaise} >= 0 and ${t.freightPaise} >= 0 and ${t.taxPaise} >= 0 and ${t.packingPaise} >= 0`),
    check("pur_quotes_terms_ck", sql`(${t.paymentDays} is null or ${t.paymentDays} >= 0) and (${t.warrantyMonths} is null or ${t.warrantyMonths} >= 0) and (${t.leadWeeks} is null or ${t.leadWeeks} >= 0)`),
  ],
);

export const purPcs = pgTable(
  "pur_pcs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pcsNo: text("pcs_no").notNull(),
    requestId: uuid("request_id").notNull().references(() => purRequests.id, { onDelete: "restrict" }),
    /** DRAFT, ASKED, APPROVED or REJECTED. */
    status: text("status").notNull().default("DRAFT"),
    chosenQuoteId: uuid("chosen_quote_id").references(() => purQuotes.id, { onDelete: "set null" }),
    /** Written when fewer suppliers than the minimum were compared. */
    fewerReason: text("fewer_reason"),
    /** Written when the chosen supplier is not the lowest price before GST. */
    notLowestReason: text("not_lowest_reason"),
    /** Outsourced work: what the customer pays, what the vendor charges and what ACDRI charges (paise). */
    customerName: text("customer_name"),
    projectCostPaise: bigint("project_cost_paise", { mode: "number" }),
    vendorCostPaise: bigint("vendor_cost_paise", { mode: "number" }),
    acdriCostPaise: bigint("acdri_cost_paise", { mode: "number" }),
    remark: text("remark").notNull().default(""),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("pur_pcs_no_uq").on(t.pcsNo),
    uniqueIndex("pur_pcs_request_uq").on(t.requestId),
    check("pur_pcs_status_ck", sql`${t.status} in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED')`),
    check("pur_pcs_costs_ck", sql`(${t.projectCostPaise} is null or ${t.projectCostPaise} >= 0) and (${t.vendorCostPaise} is null or ${t.vendorCostPaise} >= 0) and (${t.acdriCostPaise} is null or ${t.acdriCostPaise} >= 0)`),
  ],
);

/** What an approved statement held, kept when it is opened again to negotiate with the vendor. */
export interface PcsSnapshot {
  chosenQuoteId: string | null;
  fewerReason: string | null;
  notLowestReason: string | null;
  customerName: string | null;
  projectCostPaise: number | null;
  vendorCostPaise: number | null;
  acdriCostPaise: number | null;
  remark: string;
  quotes: { id: string; vendorId: string; basePaise: number; freightPaise: number; taxPaise: number; packingPaise: number; paymentDays: number | null; warrantyMonths: number | null; leadWeeks: string | null; remark: string; fileId: string | null }[];
}

/** The earlier approved versions of a statement: one each time an approved PCS is opened again. */
export const purPcsVersions = pgTable(
  "pur_pcs_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pcsId: uuid("pcs_id").notNull().references(() => purPcs.id, { onDelete: "cascade" }),
    versionNo: integer("version_no").notNull(),
    /** REPLACED (a new price was negotiated, or still is) or KEPT (the vendor did not move, so the approval stayed). */
    status: text("status").notNull().default("REPLACED"),
    vendorName: text("vendor_name").notNull(),
    vendorPaise: bigint("vendor_paise", { mode: "number" }).notNull(),
    snapshot: jsonb("snapshot").$type<PcsSnapshot>().notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    flowRequestId: uuid("flow_request_id"),
    /** Why it was opened again. */
    reason: text("reason").notNull(),
    byUser: uuid("by_user").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pur_pcs_versions_no_uq").on(t.pcsId, t.versionNo), check("pur_pcs_versions_status_ck", sql`${t.status} in ('REPLACED', 'KEPT')`)],
);

// ---- Outsourced pricing and vendor rate contracts (Pratik's answer 2) -------------------------------------------------------------------

/**
 * What ACDRI adds to a vendor's cost on outsourced work, in percent, one row per department (Settings > Purchase). A department without a
 * row has no margin chosen yet. The PCS suggests ACDRI's charge from the vendor's cost with it; the person can still type their own.
 */
export const purDeptMargins = pgTable(
  "pur_dept_margins",
  {
    deptCode: text("dept_code").primaryKey().references(() => departments.code, { onDelete: "cascade" }),
    marginPct: numeric("margin_pct", { precision: 6, scale: 2 }).notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("pur_dept_margins_pct_ck", sql`${t.marginPct} >= 0 and ${t.marginPct} <= 1000`)],
);

/**
 * A fixed-rate contract with a vendor for a set period (approval row 17, "rate contract"). While one is active and covers the order's
 * vendor, department and day, the order does not need a new vendor quotation or an approved PCS.
 */
export const purVendorContracts = pgTable(
  "pur_vendor_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "restrict" }),
    /** Empty: it covers every department. */
    deptCode: text("dept_code").references(() => departments.code, { onDelete: "restrict" }),
    title: text("title").notNull(),
    /** What the contract covers, in plain words. */
    scope: text("scope").notNull().default(""),
    /** The fixed rate in rupees, and what it is for ("hour", "piece"). Empty when the price is written in the scope instead. */
    rate: rate("rate"),
    unit: text("unit").notNull().default(""),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to").notNull(),
    /** WAITING (for approval), ACTIVE, REJECTED, ENDED (stopped early, with a reason) or CANCELLED (withdrawn before approval). */
    status: text("status").notNull().default("WAITING"),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    endedReason: text("ended_reason"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    ...timestamps,
  },
  (t) => [
    index("pur_vendor_contracts_vendor_idx").on(t.vendorId),
    index("pur_vendor_contracts_status_idx").on(t.status),
    check("pur_vendor_contracts_status_ck", sql`${t.status} in ('WAITING', 'ACTIVE', 'REJECTED', 'ENDED', 'CANCELLED')`),
    check("pur_vendor_contracts_period_ck", sql`${t.validTo} >= ${t.validFrom}`),
    check("pur_vendor_contracts_rate_ck", sql`${t.rate} is null or ${t.rate} >= 0`),
  ],
);

/** What a vendor said in each round of negotiating a quotation (Pratik's answer 6 for Module 9): the price offered and a note. Goes with the quotation if that is removed. */
export const purNegotiations = pgTable(
  "pur_negotiations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteId: uuid("quote_id").notNull().references(() => purQuotes.id, { onDelete: "cascade" }),
    roundNo: integer("round_no").notNull(),
    /** The quotation's base price (before tax, freight and packing) when this round was recorded, whole paise. */
    wasPaise: bigint("was_paise", { mode: "number" }).notNull(),
    /** The base price the vendor offered in this round, whole paise. */
    offeredPaise: bigint("offered_paise", { mode: "number" }).notNull(),
    note: text("note").notNull().default(""),
    byUser: uuid("by_user").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pur_negotiations_round_uq").on(t.quoteId, t.roundNo), check("pur_negotiations_offer_ck", sql`${t.wasPaise} >= 0 and ${t.offeredPaise} >= 0`)],
);

// ---- Purchase orders (approval rows 14 and 15) ------------------------------------------------------------------------------------------

export const purOrders = pgTable(
  "pur_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    poNo: text("po_no").notNull(),
    /** Goes up by one each time an approved amendment is applied; the earlier versions are kept in pur_order_versions. */
    version: integer("version").notNull().default(1),
    requestId: uuid("request_id").references(() => purRequests.id, { onDelete: "restrict" }),
    pcsId: uuid("pcs_id").references(() => purPcs.id, { onDelete: "restrict" }),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "restrict" }),
    deptCode: text("dept_code").notNull().references(() => departments.code, { onDelete: "restrict" }),
    /** DRAFT, ASKED, APPROVED, REJECTED, CLOSED or CANCELLED. */
    status: text("status").notNull().default("DRAFT"),
    deliveryDate: date("delivery_date"),
    paymentTerms: text("payment_terms").notNull().default(""),
    deliveryTerms: text("delivery_terms").notNull().default(""),
    notes: text("notes").notNull().default(""),
    /** The total with tax, whole paise, kept in step with the lines. */
    totalPaise: bigint("total_paise", { mode: "number" }).notNull().default(0),
    /** The fixed-rate contract this order is placed under: it needs no new quotation or PCS. */
    contractId: uuid("contract_id").references(() => purVendorContracts.id, { onDelete: "set null" }),
    /** Files uploaded with it (files.id). */
    fileIds: uuid("file_ids").array().notNull().default(sql`'{}'::uuid[]`),
    closedReason: text("closed_reason"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("pur_orders_no_uq").on(t.poNo),
    index("pur_orders_status_idx").on(t.status),
    index("pur_orders_vendor_idx").on(t.vendorId),
    check("pur_orders_status_ck", sql`${t.status} in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED', 'CLOSED', 'CANCELLED')`),
    check("pur_orders_total_ck", sql`${t.totalPaise} >= 0`),
  ],
);

export const purOrderLines = pgTable(
  "pur_order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => purOrders.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    itemId: uuid("item_id").references(() => invItems.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    quantity: qty("quantity").notNull(),
    unit: text("unit").notNull().default(""),
    /** Rupees per unit before tax. */
    rate: rate("rate").notNull(),
    taxPct: numeric("tax_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    deliveryDate: date("delivery_date"),
  },
  (t) => [
    uniqueIndex("pur_order_lines_no_uq").on(t.orderId, t.lineNo),
    check("pur_order_lines_qty_ck", sql`${t.quantity} > 0`),
    check("pur_order_lines_rate_ck", sql`${t.rate} >= 0`),
    check("pur_order_lines_tax_ck", sql`${t.taxPct} between 0 and 100`),
  ],
);

/** The order as it was before each approved amendment (header and lines as JSON), so the old version is always there. */
export const purOrderVersions = pgTable(
  "pur_order_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => purOrders.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    reason: text("reason").notNull().default(""),
    changedBy: uuid("changed_by").references(() => appUsers.id, { onDelete: "set null" }),
    changedByName: text("changed_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pur_order_versions_uq").on(t.orderId, t.version)],
);

/** A proposed change to an approved order, waiting for approval row 15. It is applied only when approved. */
export const purOrderAmendments = pgTable(
  "pur_order_amendments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => purOrders.id, { onDelete: "restrict" }),
    baseVersion: integer("base_version").notNull(),
    proposal: jsonb("proposal").notNull(),
    reason: text("reason").notNull(),
    /** ASKED, APPROVED, REJECTED or CANCELLED. */
    status: text("status").notNull().default("ASKED"),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    askedBy: uuid("asked_by").references(() => appUsers.id, { onDelete: "set null" }),
    askedByName: text("asked_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("pur_order_amendments_order_idx").on(t.orderId),
    check("pur_order_amendments_status_ck", sql`${t.status} in ('ASKED', 'APPROVED', 'REJECTED', 'CANCELLED')`),
  ],
);

// ---- Vendor enquiries (CRM workflow, outsource case step 4; no approval row: nothing is bought) -------------------------------------------------

/** Purchase asks several vendors at once whether they can do the work of an Outsource enquiry. Several of these may be made for one enquiry (V1, V2, ...). */
export const purEnquiries = pgTable(
  "pur_enquiries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "restrict" }),
    /** 1, 2, ... within the enquiry; shown as <enquiry number>/V<no>. */
    no: integer("no").notNull(),
    question: text("question").notNull(),
    replyBy: date("reply_by"),
    /** OPEN, CLOSED or CANCELLED; the note says why it ended. Never deleted. */
    status: text("status").notNull().default("OPEN"),
    closedNote: text("closed_note"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("pur_enquiries_lead_no_uq").on(t.leadId, t.no),
    index("pur_enquiries_status_idx").on(t.status),
    check("pur_enquiries_status_ck", sql`${t.status} in ('OPEN', 'CLOSED', 'CANCELLED')`),
  ],
);

/** The design files (STEP, IGES, STL, drawings) that go to every vendor of an enquiry. */
export const purEnquiryFiles = pgTable(
  "pur_enquiry_files",
  {
    enquiryId: uuid("enquiry_id").notNull().references(() => purEnquiries.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by").references(() => appUsers.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.enquiryId, t.fileId] }), index("pur_enquiry_files_file_idx").on(t.fileId)],
);

/** One vendor asked, and what they answered. The answer is not a PCS: the PCS (approval row 13) is still what a quotation uses. */
export const purEnquiryVendors = pgTable(
  "pur_enquiry_vendors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enquiryId: uuid("enquiry_id").notNull().references(() => purEnquiries.id, { onDelete: "cascade" }),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "restrict" }),
    /** TO_SEND (waiting in the outbox; email is not connected), SENT or REPLIED. */
    status: text("status").notNull().default("TO_SEND"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentBy: uuid("sent_by").references(() => appUsers.id, { onDelete: "set null" }),
    /** YES, PARTLY or NO; empty until the vendor answers. */
    feasible: text("feasible"),
    /** The vendor's price if they gave one, whole paise. */
    pricePaise: bigint("price_paise", { mode: "number" }),
    leadDays: integer("lead_days"),
    validTill: date("valid_till"),
    remark: text("remark").notNull().default(""),
    replyFileId: uuid("reply_file_id").references(() => files.id, { onDelete: "set null" }),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    repliedBy: uuid("replied_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pur_enquiry_vendors_enquiry_vendor_uq").on(t.enquiryId, t.vendorId),
    index("pur_enquiry_vendors_vendor_idx").on(t.vendorId),
    check("pur_enquiry_vendors_status_ck", sql`${t.status} in ('TO_SEND', 'SENT', 'REPLIED')`),
    check("pur_enquiry_vendors_feasible_ck", sql`${t.feasible} is null or ${t.feasible} in ('YES', 'PARTLY', 'NO')`),
    check("pur_enquiry_vendors_price_ck", sql`${t.pricePaise} is null or ${t.pricePaise} > 0`),
    check("pur_enquiry_vendors_days_ck", sql`${t.leadDays} is null or ${t.leadDays} between 0 and 3650`),
  ],
);

/** Email to the vendor is not connected yet: an order's email waits here with a preview and a download. */
export const purOutbox = pgTable(
  "pur_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => purOrders.id, { onDelete: "cascade" }),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** WAITING, SENT or FAILED. */
    status: text("status").notNull().default("WAITING"),
    error: text("error"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("pur_outbox_status_idx").on(t.status), check("pur_outbox_status_ck", sql`${t.status} in ('WAITING', 'SENT', 'FAILED')`)],
);

// ---- Goods receipt (GRN; approval rows 10 and 11) --------------------------------------------------------------------------------------

export const purGrns = pgTable(
  "pur_grns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    grnNo: text("grn_no").notNull(),
    /** Empty for an emergency receipt (no purchase order). */
    orderId: uuid("order_id").references(() => purOrders.id, { onDelete: "restrict" }),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "restrict" }),
    /** The department the goods are for: the order's, or chosen for an emergency receipt. Its head gives the first approval (rows 10 and 11). */
    deptCode: text("dept_code").notNull().references(() => departments.code, { onDelete: "restrict" }),
    emergency: boolean("emergency").notNull().default(false),
    /** DRAFT, ASKED (an emergency receipt waiting for row 11), ACCEPTED, REJECTED (not approved), REVERSAL_ASKED, REVERSED or CANCELLED (a draft nobody needs). */
    status: text("status").notNull().default("DRAFT"),
    receivedOn: date("received_on").notNull(),
    challanNo: text("challan_no"),
    challanDate: date("challan_date"),
    billNo: text("bill_no"),
    billDate: date("bill_date"),
    challanFileId: uuid("challan_file_id").references(() => files.id, { onDelete: "set null" }),
    /** NOT_DONE, PASSED, PARTLY or FAILED. */
    inspectionResult: text("inspection_result").notNull().default("NOT_DONE"),
    inspectionRemark: text("inspection_remark").notNull().default(""),
    inspectionFileId: uuid("inspection_file_id").references(() => files.id, { onDelete: "set null" }),
    note: text("note").notNull().default(""),
    /** The accepted goods' value before tax, whole paise (the emergency limit is checked against it). */
    totalPaise: bigint("total_paise", { mode: "number" }).notNull().default(0),
    /** The Inventory record made when the receipt was accepted. */
    invDocumentId: uuid("inv_document_id").references(() => invDocuments.id, { onDelete: "set null" }),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    reversalFlowRequestId: uuid("reversal_flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    reversalReason: text("reversal_reason"),
    /** The stock adjustment that took the goods out again. */
    reversalDocumentId: uuid("reversal_document_id").references(() => invDocuments.id, { onDelete: "set null" }),
    receivedBy: uuid("received_by").references(() => appUsers.id, { onDelete: "set null" }),
    receivedByName: text("received_by_name").notNull().default(""),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("pur_grns_no_uq").on(t.grnNo),
    index("pur_grns_order_idx").on(t.orderId),
    index("pur_grns_status_idx").on(t.status),
    index("pur_grns_dept_idx").on(t.deptCode),
    check("pur_grns_status_ck", sql`${t.status} in ('DRAFT', 'ASKED', 'ACCEPTED', 'REJECTED', 'REVERSAL_ASKED', 'REVERSED', 'CANCELLED')`),
    check("pur_grns_inspection_ck", sql`${t.inspectionResult} in ('NOT_DONE', 'PASSED', 'PARTLY', 'FAILED')`),
    check("pur_grns_total_ck", sql`${t.totalPaise} >= 0`),
  ],
);

export const purGrnLines = pgTable(
  "pur_grn_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    grnId: uuid("grn_id").notNull().references(() => purGrns.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    orderLineId: uuid("order_line_id").references(() => purOrderLines.id, { onDelete: "set null" }),
    itemId: uuid("item_id").references(() => invItems.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    unit: text("unit").notNull().default(""),
    receivedQty: qty("received_qty").notNull(),
    acceptedQty: qty("accepted_qty").notNull().default("0"),
    rejectedQty: qty("rejected_qty").notNull().default("0"),
    /** Rupees per unit before tax (from the order line, or typed for an emergency receipt). */
    rate: rate("rate").notNull().default("0"),
    batchNo: text("batch_no"),
    expiryDate: date("expiry_date"),
  },
  (t) => [
    uniqueIndex("pur_grn_lines_no_uq").on(t.grnId, t.lineNo),
    check("pur_grn_lines_qty_ck", sql`${t.receivedQty} >= 0 and ${t.acceptedQty} >= 0 and ${t.rejectedQty} >= 0 and ${t.acceptedQty} + ${t.rejectedQty} <= ${t.receivedQty}`),
    check("pur_grn_lines_rate_ck", sql`${t.rate} >= 0`),
  ],
);

// ---- Payment Desk link (Pratik's answer 3) -----------------------------------------------------------------------------------------------

/**
 * A payment advice in Payment Desk that pays for a purchase order or a goods receipt. Purchase only links and shows where the payment is:
 * it has no payment flow of its own. A link is to an order or to a receipt, not both.
 */
export const purPaymentLinks = pgTable(
  "pur_payment_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paymentRequestId: uuid("payment_request_id").notNull().references(() => paRequests.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").references(() => purOrders.id, { onDelete: "cascade" }),
    grnId: uuid("grn_id").references(() => purGrns.id, { onDelete: "cascade" }),
    linkedBy: uuid("linked_by").references(() => appUsers.id, { onDelete: "set null" }),
    linkedByName: text("linked_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pur_payment_links_order_uq").on(t.paymentRequestId, t.orderId).where(sql`${t.orderId} is not null`),
    uniqueIndex("pur_payment_links_grn_uq").on(t.paymentRequestId, t.grnId).where(sql`${t.grnId} is not null`),
    index("pur_payment_links_order_idx").on(t.orderId),
    index("pur_payment_links_grn_idx").on(t.grnId),
    check("pur_payment_links_target_ck", sql`(${t.orderId} is null) <> (${t.grnId} is null)`),
  ],
);

// ---- Row types -----------------------------------------------------------------------------------------------------------------------

export type PurSettings = typeof purSettings.$inferSelect;
export type PurNumberSeries = typeof purNumberSeries.$inferSelect;
export type PurBand = typeof purBands.$inferSelect;
export type PurVendorProfile = typeof purVendorProfiles.$inferSelect;
export type PurVendorService = typeof purVendorServices.$inferSelect;
export type PurRequest = typeof purRequests.$inferSelect;
export type PurRequestLine = typeof purRequestLines.$inferSelect;
export type PurQuote = typeof purQuotes.$inferSelect;
export type PurPcs = typeof purPcs.$inferSelect;
export type PurOrder = typeof purOrders.$inferSelect;
export type PurOrderLine = typeof purOrderLines.$inferSelect;
export type PurOrderVersion = typeof purOrderVersions.$inferSelect;
export type PurOrderAmendment = typeof purOrderAmendments.$inferSelect;
export type PurOutbox = typeof purOutbox.$inferSelect;
export type PurGrn = typeof purGrns.$inferSelect;
export type PurGrnLine = typeof purGrnLines.$inferSelect;
export type PurDeptMargin = typeof purDeptMargins.$inferSelect;
export type PurVendorContract = typeof purVendorContracts.$inferSelect;
export type PurNegotiation = typeof purNegotiations.$inferSelect;
export type PurPaymentLink = typeof purPaymentLinks.$inferSelect;
