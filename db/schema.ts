import { sql } from "drizzle-orm";
import type { AnyPgColumn, PgTableExtraConfigValue } from "drizzle-orm/pg-core";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  DEFAULT_EMAIL_BODY_TEMPLATE,
  DEFAULT_EMAIL_SUBJECT_TEMPLATE,
  DEFAULT_WHATSAPP_TEMPLATE,
} from "../lib/reminder-templates";
import {
  DEFAULT_LEAD_EMAIL_BODY_TEMPLATE,
  DEFAULT_LEAD_EMAIL_SUBJECT_TEMPLATE,
  DEFAULT_LEAD_WHATSAPP_TEMPLATE,
} from "../lib/crm/templates";
import {
  DEFAULT_ORDER_EMAIL_BODY_TEMPLATE,
  DEFAULT_ORDER_EMAIL_SUBJECT_TEMPLATE,
  DEFAULT_ORDER_WHATSAPP_TEMPLATE,
} from "../lib/inventory/templates";
import { DEFAULT_READY_WHATSAPP_TEMPLATE } from "../lib/planning/templates";
import {
  DEFAULT_WEBSITE_ACK_BODY,
  DEFAULT_WEBSITE_ACK_SUBJECT,
  DEFAULT_WEBSITE_STAGE_BODY,
  DEFAULT_WEBSITE_STAGE_SUBJECT,
} from "../lib/crm/website-emails";

export const categoryEnum = pgEnum("company_category", ["OEM", "TIER1", "TIER2", "MSME"]);
export const unitTypeEnum = pgEnum("unit_type", ["PER_CC", "PER_HOUR", "PER_SAMPLE", "PER_HOUR_3_SAMPLES", "PER_DAY", "PER_KG", "PER_MONTH", "FULL_CHAMBER", "PER_HOUR_SAMPLES"]);
export const customerStatusEnum = pgEnum("customer_status", ["DRAFT", "ACTIVE"]);
export const quotationStatusEnum = pgEnum("quotation_status", ["DRAFT", "SENT", "ACCEPTED", "REJECTED"]);
export const ticketStageEnum = pgEnum("ticket_stage", ["WAITING_PO", "BILLING", "PAYMENT", "PAID", "CANCELLED"]);
export const fileKindEnum = pgEnum("file_kind", ["PO", "INVOICE", "BILL", "JOB", "WEBSITE", "CRM"]);
export const paymentModeEnum = pgEnum("payment_mode", ["BANK", "UPI", "CHEQUE", "CASH"]);
export const followUpMethodEnum = pgEnum("follow_up_method", ["CALL", "WHATSAPP", "EMAIL", "VISIT", "OTHER"]);
export const exportMethodEnum = pgEnum("export_method", ["EXCEL_MANUAL", "TALLY"]);
export const crmStageTypeEnum = pgEnum("crm_stage_type", ["OPEN", "WON", "LOST"]);
export const invDocTypeEnum = pgEnum("inv_doc_type", ["IN", "OUT", "ADJ"]);
export const machineStatusEnum = pgEnum("machine_status", ["AVAILABLE", "MAINTENANCE", "BREAKDOWN", "INACTIVE"]);
export const machineBlockTypeEnum = pgEnum("machine_block_type", ["MAINTENANCE", "CALIBRATION", "BREAKDOWN", "INTERNAL", "OTHER"]);
export const jobStatusEnum = pgEnum("job_status", ["TO_PLAN", "PLANNED", "RUNNING", "ON_HOLD", "DONE", "HANDED_OVER", "CANCELLED"]);
export const jobPriorityEnum = pgEnum("job_priority", ["NORMAL", "URGENT"]);
export const invCountStatusEnum = pgEnum("inv_count_status", ["IN_PROGRESS", "COMPLETED"]);
export const crmActivityTypeEnum = pgEnum("crm_activity_type", ["CALL", "MEETING", "EMAIL", "WHATSAPP", "SITE_VISIT", "FOLLOW_UP"]);

const money = (name: string) => numeric(name, { precision: 14, scale: 2 });
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const departments = pgTable("departments", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Shared lists: switched off = left out of new choices in every module (Settings > Lists). Never deleted. */
  isActive: boolean("is_active").notNull().default(true),
  /**
   * A lab department offers tests and services (RPT, PPF, ENV, ...): only these appear in the lab screens (quotations, rate card,
   * planning, CRM routing). Office departments (Admin, Finance, HR) are for people, HR, Approvals and Payment Desk.
   */
  isLab: boolean("is_lab").notNull().default(false),
});

/**
 * Shared lists (Settings > Lists): the ERP's branches and designations are the single source for every module
 * (Payment Desk, HR Studio, Approvals). Switched off, never deleted.
 */
export const branches = pgTable("branches", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  code: text("code"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const designations = pgTable("designations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const services = pgTable(
  "services",
  {
    id: serial("id").primaryKey(),
    deptCode: text("dept_code")
      .notNull()
      .references(() => departments.code),
    name: text("name").notNull(),
    unitType: unitTypeEnum("unit_type").notNull(),
    unitLabel: text("unit_label").notNull(),
    rateMsme: money("rate_msme").notNull(),
    rateOem: money("rate_oem").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    /** Module 6: used only to suggest a job's time needed (setup + minutes per billing unit). */
    setupMinutes: integer("setup_minutes"),
    minutesPerUnit: numeric("minutes_per_unit", { precision: 10, scale: 2 }),
    /** Rate Card "No materials needed": the service uses no stock (e.g. a chamber test), so kept after materials is 100%. */
    noMaterialsNeeded: boolean("no_materials_needed").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("services_dept_idx").on(t.deptCode)],
);

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyName: text("company_name").notNull(),
    category: categoryEnum("category").notNull(),
    udyamNo: text("udyam_no"),
    addressLine1: text("address_line1").notNull(),
    addressLine2: text("address_line2"),
    city: text("city").notNull(),
    state: text("state").notNull(),
    stateCode: text("state_code").notNull(),
    pincode: text("pincode").notNull(),
    gstRegistered: boolean("gst_registered").notNull().default(true),
    gstin: text("gstin"),
    pan: text("pan").notNull(),
    tan: text("tan"),
    pocName: text("poc_name").notNull(),
    pocDesignation: text("poc_designation"),
    pocPhone: text("poc_phone").notNull(),
    pocEmail: text("poc_email").notNull(),
    isMcciaMember: boolean("is_mccia_member").notNull().default(false),
    mcciaMembershipId: text("mccia_membership_id"),
    status: customerStatusEnum("status").notNull().default("DRAFT"),
    /** Days the customer gets to pay an invoice. */
    creditDays: integer("credit_days").notNull().default(30),
    /** A draft customer made from a CRM company when it was first quoted (status DRAFT, never listed). */
    crmCompanyId: uuid("crm_company_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t): PgTableExtraConfigValue[] => [
    index("customers_name_idx").on(t.companyName),
    index("customers_crm_company_idx").on(t.crmCompanyId),
    foreignKey({ columns: [t.crmCompanyId], foreignColumns: [crmCompanies.id], name: "customers_crm_company_id_fkey" }).onDelete("set null"),
  ],
);

export const customerDepartments = pgTable(
  "customer_departments",
  {
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    deptCode: text("dept_code")
      .notNull()
      .references(() => departments.code),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.deptCode] })],
);

export const customerServices = pgTable(
  "customer_services",
  {
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    serviceId: integer("service_id")
      .notNull()
      .references(() => services.id),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.serviceId] })],
);

/** Copy of the customer at the moment the quotation was made. */
export type CustomerSnapshot = {
  id: string;
  companyName: string;
  category: "OEM" | "TIER1" | "TIER2" | "MSME";
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  gstRegistered: boolean;
  gstin: string | null;
  pan: string;
  pocName: string;
  pocDesignation: string | null;
  pocPhone: string;
  pocEmail: string;
  isMcciaMember: boolean;
  mcciaMembershipId: string | null;
};

export const quotations = pgTable(
  "quotations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteNo: text("quote_no").notNull(),
    fy: text("fy").notNull(),
    seq: integer("seq").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    customerSnapshot: jsonb("customer_snapshot").$type<CustomerSnapshot>().notNull(),
    priceType: text("price_type").notNull(),
    memberDiscountPct: numeric("member_discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    gstPct: numeric("gst_pct", { precision: 5, scale: 2 }).notNull().default("18"),
    subject: text("subject").notNull(),
    quoteDate: date("quote_date").notNull(),
    validUntil: date("valid_until").notNull(),
    subtotal: money("subtotal").notNull(),
    discountTotal: money("discount_total").notNull(),
    taxableValue: money("taxable_value").notNull(),
    cgst: money("cgst").notNull().default("0"),
    sgst: money("sgst").notNull().default("0"),
    igst: money("igst").notNull().default("0"),
    roundOff: money("round_off").notNull().default("0"),
    grandTotal: money("grand_total").notNull(),
    status: quotationStatusEnum("status").notNull().default("DRAFT"),
    notes: text("notes"),
    terms: text("terms").notNull(),
    /** The CRM enquiry this quotation was made from (Module 4). */
    leadId: uuid("lead_id").references((): AnyPgColumn => leads.id),
    // ---- Module 4: ACDRI's quotation sheet ("ACDRI" layout); a "STANDARD" one is the older rate-card quotation ----
    layout: text("layout").notNull().default("STANDARD"),
    /** The CRM company, copied into companySnapshot so a later change to the company never changes an issued quotation. */
    companyId: uuid("company_id"),
    contactId: uuid("contact_id"),
    deptCode: text("dept_code"),
    companySnapshot: jsonb("company_snapshot").$type<CompanySnapshot>(),
    sacCode: text("sac_code"),
    leadTimeDays: integer("lead_time_days"),
    /** Empty = "tax as applicable" on the sheet (Settings > Quotations). */
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 }),
    /** ACDRI quotations (Issue #113): the facility list's rate the quotation was made at, "MSME" or "OEM" (by the customer's type), or empty (an older quotation, or no list rate used). */
    rateKind: text("rate_kind"),
    taxTotal: money("tax_total").notNull().default(sql`0`),
    refEmailSubject: text("ref_email_subject"),
    refEmailDate: date("ref_email_date"),
    kindAttention: text("kind_attention"),
    contactDetails: text("contact_details"),
    contactEmail: text("contact_email"),
    paymentTermId: uuid("payment_term_id"),
    paymentTermsText: text("payment_terms_text"),
    termsOverridden: boolean("terms_overridden").notNull().default(false),
    /** The ticked discounts: keys of quote_discount_kinds (MCCIA, MSME, STARTUP, INCUBATEE). */
    discountKinds: text("discount_kinds").array().notNull().default(sql`'{}'::text[]`),
    /** A special discount (never a tick box): needs the MD through the approval flow. */
    specialDiscountPct: numeric("special_discount_pct", { precision: 5, scale: 2 }),
    /** Issue #112: the witness charge the quotation was saved with (the percentage and what it was taken on), and its amount. Empty percentage = no witness charge. */
    witnessPct: numeric("witness_pct", { precision: 5, scale: 2 }),
    witnessBase: text("witness_base"),
    witnessCharge: money("witness_charge").notNull().default(sql`0`),
    /** "" for the first issue, then R1, R2... */
    revLabel: text("rev_label").notNull().default(""),
    revisionNo: integer("revision_no").notNull().default(0),
    /** NONE, WAITING, APPROVED or REJECTED: a quotation waiting for approval is not sent out. */
    approvalState: text("approval_state").notNull().default("NONE"),
    approvalRequestId: uuid("approval_request_id"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** The day it was sent to the customer, and the day the follow-up bell notice last went out. */
    sentOn: date("sent_on"),
    followUpRemindedOn: date("follow_up_reminded_on"),
    ...timestamps,
  },
  (t): PgTableExtraConfigValue[] => [
    index("quotations_company_idx").on(t.companyId),
    uniqueIndex("quotations_quote_no_idx").on(t.quoteNo),
    index("quotations_lead_idx").on(t.leadId),
    uniqueIndex("quotations_fy_seq_idx").on(t.fy, t.seq),
    index("quotations_customer_idx").on(t.customerId),
    index("quotations_date_idx").on(t.quoteDate),
    foreignKey({ columns: [t.companyId], foreignColumns: [crmCompanies.id], name: "quotations_company_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.contactId], foreignColumns: [crmContacts.id], name: "quotations_contact_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.paymentTermId], foreignColumns: [crmPaymentTerms.id], name: "quotations_payment_term_id_fkey" }).onDelete("set null"),
  ],
);

export const quotationItems = pgTable(
  "quotation_items",
  {
    id: serial("id").primaryKey(),
    quotationId: uuid("quotation_id")
      .notNull()
      .references(() => quotations.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    serviceId: integer("service_id").references(() => services.id),
    deptCode: text("dept_code"),
    description: text("description").notNull(),
    unitType: unitTypeEnum("unit_type"),
    /** Unit text shown on the quotation, e.g. "per cc" or "per piece" for custom items. */
    unitLabel: text("unit_label").notNull(),
    hours: numeric("hours", { precision: 12, scale: 3 }),
    samples: integer("samples"),
    ccPerPart: numeric("cc_per_part", { precision: 12, scale: 3 }),
    parts: integer("parts"),
    billableQty: numeric("billable_qty", { precision: 14, scale: 3 }).notNull(),
    listRate: money("list_rate").notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    finalRate: money("final_rate").notNull(),
    isCustomRate: boolean("is_custom_rate").notNull().default(false),
    isCustomItem: boolean("is_custom_item").notNull().default(false),
    amount: money("amount").notNull(),
    notes: text("notes"),
    /** ACDRI layout: the facility used, with the rate per unit in finalRate and the quantity in billableQty (and in hours when the unit is an hour). */
    facility: text("facility"),
    /** ACDRI layout (Issue #114): the unit the line is charged in (a code of lib/quotes/units.ts); empty on a line saved before units, which was per hour. */
    unitCode: text("unit_code"),
    /** Where the rate came from: TYPED, LIST, CARD, SPECIAL or CONTRACT. */
    rateSource: text("rate_source"),
    /** Issue #113 (retest): "MSME" or "OEM" on a line priced at the facility's list rate of that kind; empty on every other line and on a line saved before this column. */
    rateKind: text("rate_kind"),
    /** The authorised rate at the time (card or list), so a deviation can be seen later. */
    authorisedRate: money("authorised_rate"),
    /** Outsourced work: the approved price comparison statement (pur_pcs) this line is priced from, and the vendor's price it was saved with. Staff only, never printed. */
    pcsId: uuid("pcs_id"),
    vendorPrice: money("vendor_price"),
    /** The line's HSN / SAC code (Issue #164): its facility's, or typed when the facility has none; "" while still needed; null when the quotation's own code applies. */
    hsnSac: text("hsn_sac"),
  },
  (t) => [index("quotation_items_quotation_idx").on(t.quotationId)],
);

/** Running quotation number per financial year. Never goes backwards, so numbers are never reused. */
export const quoteCounters = pgTable("quote_counters", {
  fy: text("fy").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

export const settings = pgTable("settings", {
  id: integer("id").primaryKey().default(1),
  orgName: text("org_name").notNull(),
  orgAddress: text("org_address").notNull(),
  orgGstin: text("org_gstin").notNull(),
  orgPhone: text("org_phone").notNull(),
  orgEmail: text("org_email").notNull(),
  logoUrl: text("logo_url"),
  /** "Show company name under the logo": off for general demos, so only ERPOne shows in the header. */
  showOrgName: boolean("show_org_name").notNull().default(true),
  /** Settings > Modules: the modules an admin switched off (hidden, never deleted). Keys from lib/modules.ts. */
  disabledModules: text("disabled_modules").array().notNull().default(sql`'{}'::text[]`),
  /** Every module Settings > Modules has been saved with. On the real ERP (APP_ENV=live) a module not listed here is off until an admin switches it on (lib/modules.ts effectiveOff). */
  knownModules: text("known_modules").array().notNull().default(sql`'{}'::text[]`),
  /** Settings > Organisation: the largest emergency goods receipt (in rupees) that may be taken in against an approval instead of a purchase order. ACDRI: Rs 5,000. */
  emergencyReceiptLimit: integer("emergency_receipt_limit").notNull().default(5000),
  /** Settings > CRM: how many days before a discount certificate (MSME, MCCIA) runs out staff are warned. */
  certificateAlertDays: integer("certificate_alert_days").notNull().default(30),
  // ---- Settings > Quotations (Module 4): the sheet's header and footer, numbers, tax, discounts, terms and the TRF ----
  /** Tokens: {prefix} {dept} {mm} {yy} {fy} {seq} {seq3}. */
  quoteNumberPattern: text("quote_number_pattern").notNull().default("{prefix}/{dept}/{mm}{yy}/{seq}"),
  quoteNumberPrefix: text("quote_number_prefix").notNull().default(""),
  /** How the running number counts: INSTITUTE (one for everything) or DEPARTMENT (one for each). Empty until ACDRI has decided. */
  quoteCounterScope: text("quote_counter_scope"),
  /** When the running number starts again at 1: YEAR (the financial year, April to March) or MONTH. Empty until ACDRI has decided. */
  quoteCounterReset: text("quote_counter_reset"),
  quoteIsoLine: text("quote_iso_line").notNull().default(""),
  quoteLetterhead: text("quote_letterhead").notNull().default(""),
  quoteWebsite: text("quote_website").notNull().default(""),
  quoteRegisteredOffice: text("quote_registered_office").notNull().default(""),
  quoteCin: text("quote_cin").notNull().default(""),
  quoteChequePayee: text("quote_cheque_payee").notNull().default(""),
  quoteSacCode: text("quote_sac_code").notNull().default(""),
  /** Who is printed at the foot of a quotation: APPROVERS (the people who really approved it) or FIXED (the role holders of quote_signoffs). */
  quoteSignoffMode: text("quote_signoff_mode").notNull().default("APPROVERS"),
  /** Empty = the sheet says "Tax as applicable". */
  quoteTaxRate: numeric("quote_tax_rate", { precision: 5, scale: 2 }),
  quoteLeadTimeDays: integer("quote_lead_time_days"),
  /** Empty = no limit on the combined discount. */
  quoteMaxDiscountPct: numeric("quote_max_discount_pct", { precision: 5, scale: 2 }),
  /** The witness charge (Issue #112): a percentage of the basic amount. Empty = no witness charge can be added. Only an Admin changes it (quotes.witness). */
  quoteWitnessPct: numeric("quote_witness_pct", { precision: 5, scale: 2 }).default("10"),
  /** What the witness percentage is taken on: AFTER_DISCOUNT (the amount after discounts) or BEFORE_DISCOUNT (the basic amount). */
  quoteWitnessBase: text("quote_witness_base").notNull().default("AFTER_DISCOUNT"),
  quoteDefaultTerms: text("quote_default_terms").notNull().default(""),
  /** Empty = no reminder. */
  trfReminderDays: integer("trf_reminder_days"),
  trfTerms: text("trf_terms").notNull().default(""),
  /** Settings > CRM: ACDRI's own NDA, shared with customers. */
  ndaTemplateFileId: uuid("nda_template_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
  /** Set once the Module 3 lists and sources were added, so a source or list an admin later removes is not put back. */
  crmM3DefaultsAt: timestamp("crm_m3_defaults_at", { withTimezone: true }),
  /** Settings > Meals: the meal app's admin and scanner addresses (https). The meal app runs on its own; the ERP only links to it. */
  mealsAdminUrl: text("meals_admin_url"),
  mealsScannerUrl: text("meals_scanner_url"),
  memberDiscountPct: numeric("member_discount_pct", { precision: 5, scale: 2 }).notNull().default("10"),
  applyDiscountToNonMsme: boolean("apply_discount_to_non_msme").notNull().default(true),
  gstPct: numeric("gst_pct", { precision: 5, scale: 2 }).notNull().default("18"),
  homeStateCode: text("home_state_code").notNull().default("27"),
  quoteValidityDays: integer("quote_validity_days").notNull().default(30),
  quotePrefix: text("quote_prefix").notNull().default("ACDRI/QT"),
  defaultTerms: text("default_terms").notNull(),
  ticketPrefix: text("ticket_prefix").notNull().default("ACDRI/TK"),
  defaultCreditDays: integer("default_credit_days").notNull().default(30),
  whatsappTemplate: text("whatsapp_template").notNull().default(DEFAULT_WHATSAPP_TEMPLATE),
  emailSubjectTemplate: text("email_subject_template").notNull().default(DEFAULT_EMAIL_SUBJECT_TEMPLATE),
  emailBodyTemplate: text("email_body_template").notNull().default(DEFAULT_EMAIL_BODY_TEMPLATE),
  // Module 4: CRM
  leadPrefix: text("lead_prefix").notNull().default("ACDRI/EN"),
  leadWhatsappTemplate: text("lead_whatsapp_template").notNull().default(DEFAULT_LEAD_WHATSAPP_TEMPLATE),
  leadEmailSubjectTemplate: text("lead_email_subject_template").notNull().default(DEFAULT_LEAD_EMAIL_SUBJECT_TEMPLATE),
  leadEmailBodyTemplate: text("lead_email_body_template").notNull().default(DEFAULT_LEAD_EMAIL_BODY_TEMPLATE),
  /** Stage an enquiry moves to when a quotation is created from it. Empty = don't move. */
  quoteCreatedMoveToStageId: uuid("quote_created_move_to_stage_id"),
  // Module 5: Inventory
  invInPrefix: text("inv_in_prefix").notNull().default("ACDRI/IN"),
  invOutPrefix: text("inv_out_prefix").notNull().default("ACDRI/OUT"),
  invAdjPrefix: text("inv_adj_prefix").notNull().default("ACDRI/ADJ"),
  invItemPrefix: text("inv_item_prefix").notNull().default("ITM"),
  invExpiryWarningDays: integer("inv_expiry_warning_days").notNull().default(30),
  invAvgUseDays: integer("inv_avg_use_days").notNull().default(90),
  invSafetyDays: integer("inv_safety_days").notNull().default(7),
  /** Used when an item has no lead time of its own (and none for its supplier). */
  invDefaultLeadTimeDays: integer("inv_default_lead_time_days").notNull().default(14),
  invPriceRiseAlertPct: integer("inv_price_rise_alert_pct").notNull().default(10),
  invMaterialShareAlertPct: integer("inv_material_share_alert_pct").notNull().default(40),
  invOrderWhatsappTemplate: text("inv_order_whatsapp_template").notNull().default(DEFAULT_ORDER_WHATSAPP_TEMPLATE),
  invOrderEmailSubjectTemplate: text("inv_order_email_subject_template").notNull().default(DEFAULT_ORDER_EMAIL_SUBJECT_TEMPLATE),
  invOrderEmailBodyTemplate: text("inv_order_email_body_template").notNull().default(DEFAULT_ORDER_EMAIL_BODY_TEMPLATE),
  // Module 6: Planning (working hours, India time)
  /** ISO weekdays that are working days: 1 = Monday ... 7 = Sunday. */
  workingDays: integer("working_days").array().notNull().default(sql`'{1,2,3,4,5,6}'::integer[]`),
  shiftStart: text("shift_start").notNull().default("09:00"),
  shiftEnd: text("shift_end").notNull().default("18:00"),
  breakStart: text("break_start").default("13:00"),
  breakEnd: text("break_end").default("13:30"),
  tentativeHoldDays: integer("tentative_hold_days").notNull().default(7),
  overrunWarningPct: integer("overrun_warning_pct").notNull().default(50),
  /** Records kept (Module 7): Activity log entries and sign-in attempts older than these are cleaned up each night. */
  activityKeepMonths: integer("activity_keep_months").notNull().default(24),
  signInKeepDays: integer("sign_in_keep_days").notNull().default(90),
  actualVsQuotedAlertPct: integer("actual_vs_quoted_alert_pct").notNull().default(10),
  /** "Machines one person can run at once" (day-and-night machines don't count). Each person can have their own. */
  maxMachinesPerPerson: integer("max_machines_per_person").notNull().default(4),
  readyWhatsappTemplate: text("ready_whatsapp_template").notNull().default(DEFAULT_READY_WHATSAPP_TEMPLATE),
  // Website enquiries (Settings > Website): emails to the visitor, and the "no update" reminder to the team.
  websiteAckEnabled: boolean("website_ack_enabled").notNull().default(true),
  websiteAckSubject: text("website_ack_subject").notNull().default(DEFAULT_WEBSITE_ACK_SUBJECT),
  websiteAckBody: text("website_ack_body").notNull().default(DEFAULT_WEBSITE_ACK_BODY),
  websiteStageEmailsEnabled: boolean("website_stage_emails_enabled").notNull().default(false),
  websiteStageSubject: text("website_stage_subject").notNull().default(DEFAULT_WEBSITE_STAGE_SUBJECT),
  websiteStageBody: text("website_stage_body").notNull().default(DEFAULT_WEBSITE_STAGE_BODY),
  websiteNudgeEnabled: boolean("website_nudge_enabled").notNull().default(true),
  websiteNudgeHours: integer("website_nudge_hours").notNull().default(48),
  // Venues (Settings > Venues): the booking rules. Nothing about bookings is hard-coded.
  /** "AT_BOOKING" (the website's self-service flow) or "AFTER_APPROVAL" (request, approval, then a payment link). */
  venuePaymentMode: text("venue_payment_mode").notNull().default("AT_BOOKING"),
  venuePencilHoldHours: integer("venue_pencil_hold_hours").notNull().default(48),
  venuePencilRemindHours: integer("venue_pencil_remind_hours").notNull().default(24),
  venueCheckoutHoldMinutes: integer("venue_checkout_hold_minutes").notNull().default(15),
  venueDepositMinPct: integer("venue_deposit_min_pct").notNull().default(50),
  venueBalanceDueDays: integer("venue_balance_due_days").notNull().default(7),
  venueApprovalPayDays: integer("venue_approval_pay_days").notNull().default(3),
  venueSecurityRefundDays: integer("venue_security_refund_days").notNull().default(7),
  venueEventReminderDays: integer("venue_event_reminder_days").notNull().default(2),
  /** Cancellation refunds: [{ minDays, pct }], most days first. The first row whose minDays fits applies. */
  venueRefundSlabs: jsonb("venue_refund_slabs")
    .$type<{ minDays: number; pct: number }[]>()
    .notNull()
    .default(sql`'[{"minDays":30,"pct":90},{"minDays":15,"pct":50},{"minDays":0,"pct":0}]'::jsonb`),
  venueTerms: text("venue_terms").notNull().default(""),
  venueBookingPrefix: text("venue_booking_prefix").notNull().default("VB"),
  /** The venue team's inbox: gets a copy of each confirmed booking. */
  venueTeamEmail: text("venue_team_email"),
  /** Visitor email templates by kind ({ on, subject, body }); missing kinds use the defaults in lib/venues/emails.ts. */
  venueEmails: jsonb("venue_emails").$type<Record<string, { on: boolean; subject: string; body: string }>>().notNull().default(sql`'{}'::jsonb`),
  /**
   * Settings > Website: online payments for hall bookings. Off: every website booking is a request
   * (dates held for venueRequestHoldDays), staff approve it and record the payment received; the
   * visitor sees the bank details below. On: as before, driven by venuePaymentMode.
   */
  venueOnlinePayments: boolean("venue_online_payments").notNull().default(false),
  venueRequestHoldDays: integer("venue_request_hold_days").notNull().default(3),
  venueBankAccountName: text("venue_bank_account_name"),
  venueBankName: text("venue_bank_name"),
  venueBankBranch: text("venue_bank_branch"),
  venueBankAccountNo: text("venue_bank_account_no"),
  venueBankIfsc: text("venue_bank_ifsc"),
  venueUpiId: text("venue_upi_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`)
    .$onUpdate(() => new Date()),
});

// ---------------------------------------------------------------------------
// Module 3: Orders & Billing
// ---------------------------------------------------------------------------

/** What a ticket was opened for, copied from the quotation line at that moment. */
export type TicketSnapshot = {
  quoteNo: string;
  companyName: string;
  deptCode: string | null;
  description: string;
  notes: string | null;
  quantityText: string;
  billableQty: string;
  unitLabel: string;
  listRate: string;
  finalRate: string;
  discountPct: string;
  isCustomRate: boolean;
  isCustomItem: boolean;
  intraState: boolean;
  gstPct: string;
  /** Share of the quotation's round off (only ever on the last ticket). */
  roundOff: string;
  /** Issue #112: the quotation's witness charge, included in this ticket's taxable value (only ever on the last ticket). Left out = none. */
  witness?: string;
};

/** Running ticket number per financial year. Never goes backwards, so numbers are never reused. */
export const ticketCounters = pgTable("ticket_counters", {
  fy: text("fy").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

export const files = pgTable("files", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: fileKindEnum("kind").notNull(),
  blobPath: text("blob_path").notNull(),
  fileName: text("file_name").notNull(),
  size: integer("size").notNull(),
  mime: text("mime").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
});

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    poNumber: text("po_number").notNull(),
    poDate: date("po_date").notNull(),
    poAmount: money("po_amount").notNull(),
    fileId: uuid("file_id").references(() => files.id),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("purchase_orders_customer_po_idx").on(t.customerId, t.poNumber)],
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    invoiceNumber: text("invoice_number").notNull(),
    invoiceDate: date("invoice_date").notNull(),
    /** Invoice amount including GST. */
    amount: money("amount").notNull(),
    creditDays: integer("credit_days").notNull(),
    dueDate: date("due_date").notNull(),
    fileId: uuid("file_id").references(() => files.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("invoices_number_idx").on(t.invoiceNumber), index("invoices_customer_idx").on(t.customerId)],
);

export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketNo: text("ticket_no").notNull(),
    fy: text("fy").notNull(),
    seq: integer("seq").notNull(),
    quotationId: uuid("quotation_id")
      .notNull()
      .references(() => quotations.id),
    quotationItemId: integer("quotation_item_id")
      .notNull()
      .references(() => quotationItems.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    snapshot: jsonb("snapshot").$type<TicketSnapshot>().notNull(),
    listAmount: money("list_amount").notNull(),
    discountAmount: money("discount_amount").notNull(),
    taxableValue: money("taxable_value").notNull(),
    cgst: money("cgst").notNull().default("0"),
    sgst: money("sgst").notNull().default("0"),
    igst: money("igst").notNull().default("0"),
    totalAmount: money("total_amount").notNull(),
    stage: ticketStageEnum("stage").notNull().default("WAITING_PO"),
    stageChangedAt: timestamp("stage_changed_at", { withTimezone: true }).notNull().defaultNow(),
    poId: uuid("po_id").references(() => purchaseOrders.id),
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    cancelReason: text("cancel_reason"),
    /** True when cancelled because the quotation stopped being Accepted (re-accepting reopens it). */
    autoCancelled: boolean("auto_cancelled").notNull().default(false),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("tickets_ticket_no_idx").on(t.ticketNo),
    uniqueIndex("tickets_fy_seq_idx").on(t.fy, t.seq),
    uniqueIndex("tickets_quotation_item_idx").on(t.quotationItemId),
    index("tickets_stage_idx").on(t.stage),
    index("tickets_customer_idx").on(t.customerId),
    index("tickets_quotation_idx").on(t.quotationId),
    index("tickets_invoice_idx").on(t.invoiceId),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    amount: money("amount").notNull(),
    tdsAmount: money("tds_amount").notNull().default("0"),
    /** The section the customer deducted TDS under (lib/invoicing/tds.ts): 194J, 194I, 194C or OTHER. Empty: no TDS, or recorded before this was asked. */
    tdsSection: text("tds_section"),
    /** The number of the customer's TDS certificate (Form 16A), typed when it arrives. */
    tdsCertificate: text("tds_certificate"),
    paidOn: date("paid_on").notNull(),
    mode: paymentModeEnum("mode").notNull(),
    reference: text("reference"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("payments_invoice_idx").on(t.invoiceId)],
);

export const followUps = pgTable(
  "follow_ups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    method: followUpMethodEnum("method").notNull(),
    note: text("note").notNull(),
    promisedDate: date("promised_date"),
    nextFollowUpDate: date("next_follow_up_date"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("follow_ups_invoice_idx").on(t.invoiceId)],
);

export const ticketEvents = pgTable(
  "ticket_events",
  {
    id: serial("id").primaryKey(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    message: text("message").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdBy: text("created_by").notNull().default("Demo User"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ticket_events_ticket_idx").on(t.ticketId, t.createdAt)],
);

export const billingExports = pgTable("billing_exports", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketIds: jsonb("ticket_ids").$type<string[]>().notNull(),
  method: exportMethodEnum("method").notNull(),
  status: text("status").notNull().default("DONE"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Module 4: CRM (enquiries pipeline)
// ---------------------------------------------------------------------------

export const crmStages = pgTable(
  "crm_stages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** One of the preset colour keys in lib/crm/stages.ts, e.g. "blue". */
    color: text("color").notNull().default("grey"),
    sortOrder: integer("sort_order").notNull().default(0),
    type: crmStageTypeEnum("type").notNull().default("OPEN"),
    probability: integer("probability").notNull().default(10),
    isFolded: boolean("is_folded").notNull().default(false),
    /** Stable name of a stage ACDRI's set-up made (lib/crm/acdri-stages.ts), so applying the set twice never adds it twice. Null for stages staff made. */
    key: text("key"),
    /** Who is responsible for this step: an authority level (Settings > Organisation) and, if wanted, the named person. */
    ownerLevel: smallint("owner_level"),
    ownerUserId: uuid("owner_user_id").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    /** What staff are asked when an enquiry moves into this stage: "gst", "pending", "nda", "confirmation" (lib/crm/stage-asks.ts). */
    asks: text("asks").array().notNull().default(sql`'{}'::text[]`),
    ...timestamps,
  },
  (t) => [index("crm_stages_sort_idx").on(t.sortOrder), uniqueIndex("crm_stages_key_uq").on(t.key).where(sql`${t.key} is not null`)],
);

/** Who changed the pipeline stages, what and when. */
export const crmStageChanges = pgTable("crm_stage_changes", {
  id: serial("id").primaryKey(),
  action: text("action").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>(),
  createdBy: text("created_by").notNull().default("Demo User"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const crmSources = pgTable("crm_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
});

export const crmLostReasons = pgTable(
  "crm_lost_reasons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    /** NOT_FEASIBLE, NOT_CONVERTED or OTHER (Settings > CRM). A reason added before the kinds existed is OTHER until an admin chooses. */
    kind: text("kind").notNull().default("OTHER"),
  },
  (t) => [check("crm_lost_reasons_kind_check", sql`${t.kind} in ('NOT_FEASIBLE', 'NOT_CONVERTED', 'OTHER')`)],
);

export const crmTags = pgTable("crm_tags", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
});

/** People enquiries can be assigned to. Names only, not sign-in accounts. */
export const teamMembers = pgTable("team_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
});

/** Running enquiry number per financial year. Never goes backwards, so numbers are never reused. */
export const leadCounters = pgTable("lead_counters", {
  fy: text("fy").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadNo: text("lead_no").notNull(),
    fy: text("fy").notNull(),
    seq: integer("seq").notNull(),
    title: text("title").notNull(),
    customerId: uuid("customer_id").references(() => customers.id),
    companyName: text("company_name").notNull(),
    contactName: text("contact_name").notNull(),
    designation: text("designation"),
    phone: text("phone"),
    email: text("email"),
    city: text("city"),
    category: categoryEnum("category"),
    isMcciaMember: boolean("is_mccia_member"),
    mcciaMembershipId: text("mccia_membership_id"),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => crmSources.id),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => crmStages.id),
    priority: integer("priority").notNull().default(0),
    /** Expected value in paise. */
    expectedValue: bigint("expected_value", { mode: "number" }),
    expectedCloseDate: date("expected_close_date"),
    assignedTo: uuid("assigned_to").references(() => teamMembers.id),
    notes: text("notes"),
    lostReasonId: uuid("lost_reason_id").references(() => crmLostReasons.id),
    lostNote: text("lost_note"),
    wonAt: timestamp("won_at", { withTimezone: true }),
    lostAt: timestamp("lost_at", { withTimezone: true }),
    stageChangedAt: timestamp("stage_changed_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    // From the website's enquiry form (empty for enquiries added in the ERP).
    /** The website's own reference (e.g. AC-2026-7K9QXM on imported enquiries, GF-… for the Google Form). */
    websiteRef: text("website_ref"),
    /** The website service the visitor chose (e.g. "rubber-polymer-testing"). */
    websiteTopic: text("website_topic"),
    /** The form's extra answers (part name, sample count…), shown with the website's labels. */
    websiteDetails: jsonb("website_details").$type<Record<string, string | boolean>>(),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    /** The website page the visitor came from. */
    cameFrom: text("came_from"),
    /** When the "no update" reminder was sent to the team (once per enquiry). */
    websiteNudgedAt: timestamp("website_nudged_at", { withTimezone: true }),
    // ---- Module 3 (CRM): the company and contacts behind the enquiry, the project that follows a win ----
    /** The company (crm_companies) this enquiry is for. The text fields above stay as what was typed or chosen for this enquiry. */
    companyId: uuid("company_id").references((): AnyPgColumn => crmCompanies.id, { onDelete: "set null" }),
    contactId: uuid("contact_id").references((): AnyPgColumn => crmContacts.id, { onDelete: "set null" }),
    /** The upper authority at the customer for this project. */
    seniorContactId: uuid("senior_contact_id").references((): AnyPgColumn => crmContacts.id, { onDelete: "set null" }),
    /** The date the enquiry came in (not always the day it was typed in). */
    enquiryDate: date("enquiry_date"),
    /** What is still pending from the customer (drawings, samples, PO...), asked at the Contacted step. */
    pendingDetails: text("pending_details"),
    /** Why "Other" was chosen as the source. */
    sourceOtherReason: text("source_other_reason"),
    /** What the customer is, when the customer type "Other" is chosen. */
    customerTypeOther: text("customer_type_other"),
    /** How the customer confirmed: "PO", "EMAIL" or "ADVANCE", with a short narration. */
    confirmationKind: text("confirmation_kind"),
    confirmationNote: text("confirmation_note"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    /** The customer's PO as typed when they confirmed by PO, and the query it raised when it does not match the quotation (empty: none). */
    poNumber: text("po_number"),
    poDate: date("po_date"),
    poAmount: money("po_amount"),
    /** The customer's PO as a file, and who recorded it. The sales order starts with all of these. */
    poFileId: uuid("po_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
    poRecordedBy: uuid("po_recorded_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    poQuery: text("po_query"),
    poQuerySettledAt: timestamp("po_query_settled_at", { withTimezone: true }),
    poQueryNote: text("po_query_note"),
    /** An outsourced (OS) job adds the vendor steps on the Project board. */
    isOutsourced: boolean("is_outsourced").notNull().default(false),
    /** Why the enquiry was moved to Outsource before it had a project ("Not feasible in-house"), the detail the person chose or wrote, when and by whom. */
    outsourcedReason: text("outsourced_reason"),
    outsourcedDetail: text("outsourced_detail"),
    outsourcedAt: timestamp("outsourced_at", { withTimezone: true }),
    outsourcedBy: uuid("outsourced_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    /** Set once a won enquiry has become a project: its place on the Project board. */
    projectStageId: uuid("project_stage_id").references((): AnyPgColumn => projectStages.id, { onDelete: "set null" }),
    projectStartedAt: timestamp("project_started_at", { withTimezone: true }),
    projectClosedAt: timestamp("project_closed_at", { withTimezone: true }),
    // ---- Module 4: the Test Request Form (TRF) ----
    trfSentOn: date("trf_sent_on"),
    trfReceivedOn: date("trf_received_on"),
    /** When the "TRF has not come back" reminder was sent (once per enquiry). */
    trfRemindedAt: timestamp("trf_reminded_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("leads_company_idx").on(t.companyId),
    index("leads_project_stage_idx").on(t.projectStageId),
    uniqueIndex("leads_lead_no_idx").on(t.leadNo),
    uniqueIndex("leads_website_ref_idx").on(t.websiteRef),
    uniqueIndex("leads_fy_seq_idx").on(t.fy, t.seq),
    index("leads_stage_idx").on(t.stageId),
    index("leads_customer_idx").on(t.customerId),
    index("leads_assigned_idx").on(t.assignedTo),
  ],
);

export const leadDepartments = pgTable(
  "lead_departments",
  {
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    deptCode: text("dept_code")
      .notNull()
      .references(() => departments.code),
  },
  (t) => [primaryKey({ columns: [t.leadId, t.deptCode] })],
);

export const leadServices = pgTable(
  "lead_services",
  {
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    serviceId: integer("service_id")
      .notNull()
      .references(() => services.id),
  },
  (t) => [primaryKey({ columns: [t.leadId, t.serviceId] })],
);

export const leadTags = pgTable(
  "lead_tags",
  {
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => crmTags.id),
  },
  (t) => [primaryKey({ columns: [t.leadId, t.tagId] })],
);

export const crmActivities = pgTable(
  "crm_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    type: crmActivityTypeEnum("type").notNull(),
    dueDate: date("due_date").notNull(),
    dueTime: time("due_time"),
    note: text("note"),
    assignedTo: uuid("assigned_to").references(() => teamMembers.id),
    doneAt: timestamp("done_at", { withTimezone: true }),
    outcome: text("outcome"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("crm_activities_lead_idx").on(t.leadId), index("crm_activities_due_idx").on(t.dueDate)],
);

export const leadEvents = pgTable(
  "lead_events",
  {
    id: serial("id").primaryKey(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    message: text("message").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdBy: text("created_by").notNull().default("Demo User"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Module 5: Inventory
// Quantities numeric(14,3); unit costs numeric(14,4) in rupees; values integer paise.
// ---------------------------------------------------------------------------

const qty = (name: string) => numeric(name, { precision: 14, scale: 3 });
const rate = (name: string) => numeric(name, { precision: 14, scale: 4 });
const listTable = (name: string) =>
  pgTable(name, {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
  });

export const invCategories = listTable("inv_categories");
export const invUnits = listTable("inv_units");
export const invPurposes = listTable("inv_purposes");
export const invAdjustReasons = listTable("inv_adjust_reasons");

/** Running numbers: "IN:2026-27", "OUT:2026-27", "ADJ:2026-27", "ITEM", "COUNT". Never go backwards. */
export const invCounters = pgTable("inv_counters", {
  key: text("key").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

export const invSuppliers = pgTable(
  "inv_suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    contactName: text("contact_name"),
    phone: text("phone"),
    email: text("email"),
    gstin: text("gstin"),
    address: text("address"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    /** Purchase (Module 8): the vendor this supplier is the same company as, filled by matching names. Empty for a supplier with no vendor. */
    vendorId: uuid("vendor_id").references((): AnyPgColumn => vendors.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("inv_suppliers_name_idx").on(t.name), index("inv_suppliers_vendor_idx").on(t.vendorId)],
);

export const invItems = pgTable(
  "inv_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => invCategories.id),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => invUnits.id),
    packName: text("pack_name"),
    packSize: qty("pack_size"),
    reorderLevel: qty("reorder_level").notNull().default("0"),
    reorderQty: qty("reorder_qty").notNull().default("0"),
    leadTimeDays: integer("lead_time_days"),
    preferredSupplierId: uuid("preferred_supplier_id").references(() => invSuppliers.id),
    storagePlace: text("storage_place"),
    trackBatches: boolean("track_batches").notNull().default(false),
    hsnCode: text("hsn_code"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    /** Kept up to date in the same transaction as every movement (fast reads). */
    qtyOnHand: qty("qty_on_hand").notNull().default("0"),
    avgCost: rate("avg_cost").notNull().default("0"),
    lastPurchaseRate: rate("last_purchase_rate"),
    orderedOn: date("ordered_on"),
    orderedSupplierId: uuid("ordered_supplier_id").references(() => invSuppliers.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("inv_items_code_idx").on(t.code), index("inv_items_name_idx").on(t.name)],
);

export const invItemDepartments = pgTable(
  "inv_item_departments",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => invItems.id, { onDelete: "cascade" }),
    deptCode: text("dept_code")
      .notNull()
      .references(() => departments.code),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.deptCode] })],
);

export const invSupplierItems = pgTable(
  "inv_supplier_items",
  {
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => invSuppliers.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => invItems.id),
    lastRate: rate("last_rate"),
    lastRateDate: date("last_rate_date"),
    leadTimeDays: integer("lead_time_days"),
  },
  (t) => [primaryKey({ columns: [t.supplierId, t.itemId] })],
);

export const invBatches = pgTable(
  "inv_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => invItems.id),
    batchNo: text("batch_no").notNull(),
    expiryDate: date("expiry_date"),
    qtyOnHand: qty("qty_on_hand").notNull().default("0"),
    receivedOn: date("received_on").notNull(),
  },
  (t) => [uniqueIndex("inv_batches_item_batch_idx").on(t.itemId, t.batchNo), index("inv_batches_expiry_idx").on(t.expiryDate)],
);

export const invDocuments = pgTable(
  "inv_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docNo: text("doc_no").notNull(),
    fy: text("fy").notNull(),
    seq: integer("seq").notNull(),
    type: invDocTypeEnum("type").notNull(),
    docDate: date("doc_date").notNull(),
    supplierId: uuid("supplier_id").references(() => invSuppliers.id),
    supplierBillNo: text("supplier_bill_no"),
    supplierBillDate: date("supplier_bill_date"),
    fileId: uuid("file_id").references(() => files.id),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    purposeId: uuid("purpose_id").references(() => invPurposes.id),
    reversesDocId: uuid("reverses_doc_id").references((): AnyPgColumn => invDocuments.id),
    reversedByDocId: uuid("reversed_by_doc_id").references((): AnyPgColumn => invDocuments.id),
    doneBy: uuid("done_by").references(() => teamMembers.id),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("inv_documents_no_idx").on(t.docNo),
    uniqueIndex("inv_documents_type_fy_seq_idx").on(t.type, t.fy, t.seq),
    index("inv_documents_date_idx").on(t.docDate),
    index("inv_documents_ticket_idx").on(t.ticketId),
    index("inv_documents_supplier_idx").on(t.supplierId),
  ],
);

export const invMovements = pgTable(
  "inv_movements",
  {
    id: serial("id").primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => invDocuments.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => invItems.id),
    batchId: uuid("batch_id").references(() => invBatches.id),
    qtyIn: qty("qty_in").notNull().default("0"),
    qtyOut: qty("qty_out").notNull().default("0"),
    unitCost: rate("unit_cost").notNull(),
    /** Value in paise (positive), saved at the moment of the movement so job costs never change later. */
    value: bigint("value", { mode: "number" }).notNull(),
    reasonId: uuid("reason_id").references(() => invAdjustReasons.id),
    /** Opening stock (Adjust stock > Opening stock): shown as "Opening stock" in history. */
    isOpening: boolean("is_opening").notNull().default(false),
    note: text("note"),
    /** The item's stock right after this movement (the running balance). */
    balanceAfter: qty("balance_after").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("inv_movements_item_idx").on(t.itemId, t.id), index("inv_movements_document_idx").on(t.documentId)],
);

/** Materials list of a rate-card service: how much of an item per billing unit (suggestions only). */
export const invServiceMaterials = pgTable(
  "inv_service_materials",
  {
    serviceId: integer("service_id")
      .notNull()
      .references(() => services.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => invItems.id),
    qtyPerUnit: rate("qty_per_unit").notNull(),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.itemId] })],
);

export const invCounts = pgTable("inv_counts", {
  id: uuid("id").primaryKey().defaultRandom(),
  countNo: text("count_no").notNull(),
  status: invCountStatusEnum("status").notNull().default("IN_PROGRESS"),
  filter: jsonb("filter").$type<Record<string, unknown>>(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  adjustmentDocId: uuid("adjustment_doc_id").references(() => invDocuments.id),
  doneBy: uuid("done_by").references(() => teamMembers.id),
});

export const invCountLines = pgTable(
  "inv_count_lines",
  {
    id: serial("id").primaryKey(),
    countId: uuid("count_id")
      .notNull()
      .references(() => invCounts.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => invItems.id),
    batchId: uuid("batch_id").references(() => invBatches.id),
    systemQty: qty("system_qty").notNull(),
    countedQty: qty("counted_qty"),
    countedAt: timestamp("counted_at", { withTimezone: true }),
  },
  (t) => [index("inv_count_lines_count_idx").on(t.countId)],
);

export const invReorderSends = pgTable("inv_reorder_sends", {
  id: uuid("id").primaryKey().defaultRandom(),
  supplierId: uuid("supplier_id").references(() => invSuppliers.id),
  items: jsonb("items").$type<{ itemId: string; name: string; qty: string; unit: string }[]>().notNull(),
  method: text("method").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  doneBy: uuid("done_by").references(() => teamMembers.id),
});

// ---------------------------------------------------------------------------
// Module 6: Planning (machines, jobs, bookings)
// ---------------------------------------------------------------------------

export const machines = pgTable(
  "machines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    deptCode: text("dept_code")
      .notNull()
      .references(() => departments.code),
    location: text("location"),
    makeModel: text("make_model"),
    keySpecs: text("key_specs"),
    testStandards: text("test_standards"),
    nablAccredited: boolean("nabl_accredited").notNull().default(false),
    status: machineStatusEnum("status").notNull().default("AVAILABLE"),
    /** "Jobs at the same time". */
    parallelJobs: integer("parallel_jobs").notNull().default(1),
    /** "Runs day and night": ignores working hours and holidays. */
    runsNonstop: boolean("runs_nonstop").notNull().default(false),
    /** "Needs the operator to stay at the machine": while a job runs on it, that person can't run anything else. */
    operatorMustStay: boolean("operator_must_stay").notNull().default(false),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("machines_code_idx").on(t.code), index("machines_dept_idx").on(t.deptCode)],
);

export const machineServices = pgTable(
  "machine_services",
  {
    machineId: uuid("machine_id")
      .notNull()
      .references(() => machines.id, { onDelete: "cascade" }),
    serviceId: integer("service_id")
      .notNull()
      .references(() => services.id),
  },
  (t) => [primaryKey({ columns: [t.machineId, t.serviceId] })],
);

export const machineBlocks = pgTable(
  "machine_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    machineId: uuid("machine_id")
      .notNull()
      .references(() => machines.id, { onDelete: "cascade" }),
    type: machineBlockTypeEnum("type").notNull(),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    note: text("note"),
    invDocumentId: uuid("inv_document_id").references(() => invDocuments.id),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("machine_blocks_machine_idx").on(t.machineId, t.startAt)],
);

export const holidays = pgTable("holidays", {
  id: serial("id").primaryKey(),
  date: date("date").notNull().unique(),
  name: text("name").notNull(),
  /**
   * AUTO_CLUSTER (the institute's own holiday) or NATIONAL. Null = never chosen: the Venues > Holidays tab then
   * decides from the name (lib/venues/holidays.ts), so holidays entered before this column existed still sort sensibly.
   */
  kind: text("kind"),
});

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .unique()
      .references(() => tickets.id),
    status: jobStatusEnum("status").notNull().default("TO_PLAN"),
    hoursNeeded: numeric("hours_needed", { precision: 10, scale: 2 }),
    promisedDate: date("promised_date"),
    priority: jobPriorityEnum("priority").notNull().default("NORMAL"),
    operatorId: uuid("operator_id").references(() => teamMembers.id),
    instructions: text("instructions"),
    holdReason: text("hold_reason"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneNote: text("done_note"),
    qtyDone: text("qty_done"),
    handedOverAt: date("handed_over_at"),
    handedOverTo: text("handed_over_to"),
    /** Backfill: the ticket was already in Billing or Payment follow-up. "Check if work is done" until it is marked done. */
    checkWorkDone: boolean("check_work_done").notNull().default(false),
    ...timestamps,
  },
  (t) => [index("jobs_status_idx").on(t.status)],
);

export const jobFiles = pgTable(
  "job_files",
  {
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.fileId] })],
);

export const jobBookings = pgTable(
  "job_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    machineId: uuid("machine_id")
      .notNull()
      .references(() => machines.id),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    /** Working hours booked (the end is worked out over working hours, or non-stop). */
    hours: numeric("hours", { precision: 10, scale: 2 }).notNull(),
    operatorId: uuid("operator_id").references(() => teamMembers.id),
    isTentative: boolean("is_tentative").notNull().default(false),
    holdUntil: date("hold_until"),
    note: text("note"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [index("job_bookings_machine_idx").on(t.machineId, t.startAt), index("job_bookings_job_idx").on(t.jobId)],
);

export const jobTimeLogs = pgTable(
  "job_time_logs",
  {
    id: serial("id").primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    bookingId: uuid("booking_id").references(() => jobBookings.id),
    machineId: uuid("machine_id").references(() => machines.id),
    operatorId: uuid("operator_id").references(() => teamMembers.id),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Why the running period ended with a pause (empty when it ended with Done). */
    pauseReason: text("pause_reason"),
  },
  (t) => [index("job_time_logs_job_idx").on(t.jobId)],
);

export const jobEvents = pgTable(
  "job_events",
  {
    id: serial("id").primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id),
    type: text("type").notNull(),
    message: text("message").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_events_job_idx").on(t.jobId, t.createdAt)],
);

export type Machine = typeof machines.$inferSelect;
export type MachineStatus = (typeof machineStatusEnum.enumValues)[number];
export type MachineBlockType = (typeof machineBlockTypeEnum.enumValues)[number];
export type Job = typeof jobs.$inferSelect;
export type JobStatus = (typeof jobStatusEnum.enumValues)[number];
export type JobBooking = typeof jobBookings.$inferSelect;

export type InvItem = typeof invItems.$inferSelect;
export type InvSupplier = typeof invSuppliers.$inferSelect;
export type InvBatch = typeof invBatches.$inferSelect;
export type InvDocument = typeof invDocuments.$inferSelect;
export type InvMovement = typeof invMovements.$inferSelect;
export type InvDocType = (typeof invDocTypeEnum.enumValues)[number];

export type Department = typeof departments.$inferSelect;
export type Service = typeof services.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Quotation = typeof quotations.$inferSelect;
export type QuotationItem = typeof quotationItems.$inferSelect;
export type Settings = typeof settings.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
export type TicketStage = (typeof ticketStageEnum.enumValues)[number];
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type FollowUp = typeof followUps.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type TicketEvent = typeof ticketEvents.$inferSelect;
export type CrmStage = typeof crmStages.$inferSelect;
export type CrmStageType = (typeof crmStageTypeEnum.enumValues)[number];
export type CrmActivityType = (typeof crmActivityTypeEnum.enumValues)[number];
export type Lead = typeof leads.$inferSelect;
export type CrmActivity = typeof crmActivities.$inferSelect;
export type LeadEvent = typeof leadEvents.$inferSelect;
export type TeamMember = typeof teamMembers.$inferSelect;

// ---- Module 7: users, roles and sign-in ----------------------------------------------------------
// Better Auth's own tables (its models user / session / account / verification), named auth_* so
// they never clash with ours. Ids are text because Better Auth makes them.

export const authUsers = pgTable("auth_users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  // Added by Better Auth's admin plugin.
  role: text("role"),
  banned: boolean("banned").default(false),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires", { withTimezone: true }),
});

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (t) => [index("auth_sessions_user_idx").on(t.userId)],
);

export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auth_accounts_user_idx").on(t.userId)],
);

export const authVerifications = pgTable("auth_verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * People who use the app (or are assigned work). Linked 1:1 to team_members, so every existing
 * assigned_to / done_by / operator_id keeps working. Name-only people have no auth_user_id.
 */
export const appUsers = pgTable("app_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  authUserId: text("auth_user_id")
    .unique()
    .references(() => authUsers.id),
  teamMemberId: uuid("team_member_id")
    .notNull()
    .unique()
    .references(() => teamMembers.id),
  fullName: text("full_name").notNull(),
  email: text("email").unique(),
  mobile: text("mobile"),
  canSignIn: boolean("can_sign_in").notNull().default(false),
  allDepartments: boolean("all_departments").notNull().default(true),
  /** Shared lists: the person's branch and designation (Settings > Lists), used by Payment Desk, HR Studio and Approvals. */
  branchId: uuid("branch_id").references(() => branches.id),
  designationId: uuid("designation_id").references(() => designations.id),
  /** An account that is not a member of staff (for example the system Admin sign-in): HR Studio's sync stops creating or changing an employee record for it, and the HR overview leaves it out. Nothing is ever deleted. */
  keepOutOfHr: boolean("keep_out_of_hr").notNull().default(false),
  /** This person's own "Machines one person can run at once" (empty = the Settings > Planning number). */
  maxMachines: integer("max_machines"),
  pinHash: text("pin_hash"),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  /** Demo accounts ("Try it as..."): only exist when DEMO_MODE is true. */
  /** Home "Today's activities": MINE (tasks assigned to them) or EVERYONE (for people who may switch). */
  todayView: text("today_view").notNull().default("MINE"),
  isDemo: boolean("is_demo").notNull().default(false),
  deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userDepartments = pgTable(
  "user_departments",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    deptCode: text("dept_code")
      .notNull()
      .references(() => departments.code),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deptCode] })],
);

export const roles = pgTable("roles", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  /** The built-in roles (Admin, Manager, ...). Admin can't lose Users or Settings. */
  isSystem: boolean("is_system").notNull().default(false),
  /** "Can only act on their own departments". */
  scopeOwnDepartments: boolean("scope_own_departments").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  /** 1 to 13 when the role is one of ACDRI's authority levels (lib/org/authority-levels.ts); the approval table refers to levels by this number. */
  authorityLevel: smallint("authority_level"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("roles_authority_level_uq").on(t.authorityLevel).where(sql`${t.authorityLevel} is not null`)]);

/** Settings > Organisation: who heads each department, and its Assistant Managers. One head per department; a head may head several departments. */
export const deptPeople = pgTable(
  "dept_people",
  {
    deptCode: text("dept_code")
      .notNull()
      .references(() => departments.code),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    /** HEAD or ASSISTANT. */
    position: text("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.deptCode, t.userId, t.position] })],
);

/** Settings > Organisation: the people who are the AGM and the MD. Either one of the people listed for a position may give its approval. */
export const orgLeaders = pgTable(
  "org_leaders",
  {
    /** AGM or MD. */
    position: text("position").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.position, t.userId] })],
);

/** Settings > Organisation: the approval table. One row per action (lib/org/approval-table.ts has the 23 starting rows and the meaning of the codes). */
export const approvalRules = pgTable("approval_rules", {
  key: text("key").primaryKey(),
  sortNo: integer("sort_no").notNull(),
  action: text("action").notNull(),
  requestedBy: text("requested_by").array().notNull().default(sql`'{}'::text[]`),
  firstApprovers: text("first_approvers").array().notNull().default(sql`'{}'::text[]`),
  finalApprovers: text("final_approvers").array().notNull().default(sql`'{}'::text[]`),
  note: text("note").notNull().default(""),
  updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: integer("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    roleId: integer("role_id")
      .notNull()
      .references(() => roles.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

export const sharedDevices = pgTable("shared_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  deptCodes: text("dept_codes").array().notNull().default(sql`'{}'::text[]`),
  tokenHash: text("token_hash").notNull().unique(),
  createdBy: uuid("created_by").references(() => appUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const activityLog = pgTable(
  "activity_log",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").references(() => appUsers.id),
    onBehalfOfUserId: uuid("on_behalf_of_user_id").references(() => appUsers.id),
    area: text("area").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    summary: text("summary").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_log_created_idx").on(t.createdAt), index("activity_log_user_idx").on(t.userId, t.createdAt), index("activity_log_entity_idx").on(t.entityType, t.entityId)],
);

export const signInAttempts = pgTable(
  "sign_in_attempts",
  {
    id: serial("id").primaryKey(),
    email: text("email"),
    ip: text("ip"),
    success: boolean("success").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sign_in_attempts_email_idx").on(t.email, t.createdAt), index("sign_in_attempts_ip_idx").on(t.ip, t.createdAt)],
);

export type AppUser = typeof appUsers.$inferSelect;
export type Role = typeof roles.$inferSelect;

// ---------------------------------------------------------------------------
// Website back office: the website's server talks to the ERP through /api/public/v1
// ---------------------------------------------------------------------------

/**
 * Every signed request from the website: refuses replays (the same signature twice) and remembers
 * the answer to each create call by its request key, so a double-submitted form makes one record.
 * Cleaned up each night.
 */
export const apiRequests = pgTable(
  "api_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    keyId: text("key_id").notNull(),
    signature: text("signature").notNull(),
    idempotencyKey: text("idempotency_key"),
    endpoint: text("endpoint").notNull(),
    /** Null while the request is still being handled. */
    status: integer("status"),
    response: jsonb("response"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("api_requests_signature_idx").on(t.keyId, t.signature),
    uniqueIndex("api_requests_idempotency_idx").on(t.keyId, t.idempotencyKey),
    index("api_requests_created_idx").on(t.createdAt),
  ],
);

/** Request counts per visitor connection / website key, in fixed windows. Cleaned up each night. */
export const apiRateHits = pgTable(
  "api_rate_hits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bucket: text("bucket").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [uniqueIndex("api_rate_hits_bucket_idx").on(t.bucket, t.windowStart), index("api_rate_hits_window_idx").on(t.windowStart)],
);

/** Company details found by GSTIN (from the GST lookup service or imported from the website), so each is looked up once. */
export const gstCompanies = pgTable("gst_companies", {
  gstin: text("gstin").primaryKey(),
  legalName: text("legal_name").notNull().default(""),
  tradeName: text("trade_name").notNull().default(""),
  address: text("address").notNull().default(""),
  state: text("state").notNull().default(""),
  pincode: text("pincode").notNull().default(""),
  gstStatus: text("gst_status").notNull().default(""),
  /** "lookup" (the GST service) or "website" (imported). */
  source: text("source").notNull(),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Files a website visitor attaches (drawings, résumés). The website gets only this random token;
 * the file itself is a private `files` row (kind WEBSITE). Confirmed once the upload is seen in storage.
 */
export const websiteFiles = pgTable(
  "website_files",
  {
    token: text("token").primaryKey(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("website_files_file_idx").on(t.fileId)],
);

/** Files attached to an enquiry (from the website form or the import). */
export const leadFiles = pgTable(
  "lead_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id),
    /** "Drawing / CAD file" or "Résumé". */
    label: text("label").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("lead_files_lead_file_idx").on(t.leadId, t.fileId)],
);

/**
 * Settings > Website > Routing: each website topic goes to a department and a default person,
 * with an optional team inbox that also gets the new-enquiry notice. Replaces the website's routing map.
 */
export const websiteRoutes = pgTable("website_routes", {
  /** The website's service id, e.g. "rubber-polymer-testing". */
  serviceId: text("service_id").primaryKey(),
  label: text("label").notNull(),
  deptCode: text("dept_code").references(() => departments.code),
  assigneeId: uuid("assignee_id").references(() => teamMembers.id),
  notifyEmail: text("notify_email"),
  sortOrder: integer("sort_order").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every email the ERP sends (or couldn't send). dedupe_key makes "send once" emails safe to try twice. */
export const emailLog = pgTable(
  "email_log",
  {
    id: serial("id").primaryKey(),
    /** "website-ack", "website-team", "website-stage", "website-nudge" */
    kind: text("kind").notNull(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    bookingId: uuid("booking_id").references((): AnyPgColumn => venueBookings.id, { onDelete: "set null" }),
    toAddress: text("to_address").notNull(),
    subject: text("subject").notNull(),
    /** SENT, FAILED or SKIPPED (email isn't set up on this copy). */
    status: text("status").notNull(),
    detail: text("detail"),
    providerId: text("provider_id"),
    dedupeKey: text("dedupe_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("email_log_dedupe_idx").on(t.dedupeKey), index("email_log_lead_idx").on(t.leadId), index("email_log_booking_idx").on(t.bookingId), index("email_log_created_idx").on(t.createdAt)],
);

// ---------------------------------------------------------------------------
// Venues (hall & event bookings, from the website's back office)
// ---------------------------------------------------------------------------

/** A duration price for hourly halls, e.g. 4 hours for ₹10,000 (paise). */
export type VenueTier = { hours: number; pricePaise: number };

export const venueHalls = pgTable(
  "venue_halls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The website's slug, e.g. "exhibition-centre". */
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    /** People; null when only a floor area is published (Exhibition Centre). */
    capacity: integer("capacity"),
    area: text("area"),
    description: text("description"),
    layouts: text("layouts").array().notNull().default(sql`'{}'::text[]`),
    amenities: text("amenities").array().notNull().default(sql`'{}'::text[]`),
    /** "exhibition": blocks and charges one set-up day before and after the event. Else "standard". */
    hallType: text("hall_type").notNull().default("standard"),
    /** "day" or "hourly". Hourly halls still take the whole date (one booking per hall per date). */
    pricingMode: text("pricing_mode").notNull().default("day"),
    /** Day-priced halls: the day rate (paise). Exhibition halls: the event-day rate. */
    dayPricePaise: bigint("day_price_paise", { mode: "number" }),
    /**
     * The second day rate, for a booking that is an exhibition (stage A7). null = the hall has one rate only, and every booking is charged the day rate above.
     * Only day-priced halls have one. A booking picks one of the two (venue_bookings.rate_kind); the website's booking form always uses the day rate.
     */
    exhibitionDayPricePaise: bigint("exhibition_day_price_paise", { mode: "number" }),
    /** Exhibition halls: the set-up day rate (paise). */
    setupDayPricePaise: bigint("setup_day_price_paise", { mode: "number" }),
    hourlyTiers: jsonb("hourly_tiers").$type<VenueTier[]>().notNull().default(sql`'[]'::jsonb`),
    /** Hourly halls: the earliest start and latest end, India time. */
    openFrom: text("open_from").notNull().default("08:00"),
    openTo: text("open_to").notNull().default("20:00"),
    gstPct: numeric("gst_pct", { precision: 5, scale: 2 }).notNull().default("18"),
    securityDepositPaise: bigint("security_deposit_paise", { mode: "number" }).notNull().default(0),
    /** Pencil booking (pay later, or a deposit) allowed. On for every bookable hall unless staff turn it off. */
    pencilAllowed: boolean("pencil_allowed").notNull().default(true),
    /**
     * Part of a bigger hall that shares the same floor (Hall A and Hall B are part of the Exhibition Centre,
     * "Hall A + B"). Booking a part takes the bigger hall too; booking the bigger hall takes every part. Two
     * parts don't affect each other, so Hall A and Hall B can go to different customers on the same day.
     */
    partOfHallId: uuid("part_of_hall_id").references((): AnyPgColumn => venueHalls.id, { onDelete: "set null" }),
    showOnWebsite: boolean("show_on_website").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    /** Shown beside the rates, e.g. "Sample rates" in the demo. */
    rateNote: text("rate_note"),
    /**
     * The hall's photo: the address of an uploaded one (served from venue_hall_images) or null. With null, the website's
     * own photo for this hall is shown when there is one (lib/venues/hall-photos.ts).
     */
    imageUrl: text("image_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("venue_halls_slug_idx").on(t.slug)],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** An uploaded hall photo, kept in the database so uploading needs no file-storage set-up. One per hall. */
export const venueHallImages = pgTable("venue_hall_images", {
  hallId: uuid("hall_id")
    .primaryKey()
    .references(() => venueHalls.id, { onDelete: "cascade" }),
  mime: text("mime").notNull(),
  bytes: bytea("bytes").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per hall per date, only for dates that aren't plain "open at the usual price" (as the
 * website's calendar). The unique (hall, date) row is the lock: a date can only be claimed once.
 * status: OPEN (only a price override), BLOCKED, STAFF_HOLD; bookings (Phase 5) add HELD,
 * PENCILLED and BOOKED.
 */
export const venueDays = pgTable(
  "venue_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    hallId: uuid("hall_id")
      .notNull()
      .references(() => venueHalls.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    status: text("status").notNull().default("OPEN"),
    reason: text("reason"),
    /** Day-priced halls: this date's day rate (paise); exhibition halls: the event-day rate. */
    pricePaise: bigint("price_paise", { mode: "number" }),
    /** Hourly halls: this date's tier prices. */
    tierPrices: jsonb("tier_prices").$type<VenueTier[]>(),
    priceNote: text("price_note"),
    bookingId: uuid("booking_id").references((): AnyPgColumn => venueBookings.id, { onDelete: "set null" }),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("venue_days_hall_date_idx").on(t.hallId, t.date), index("venue_days_date_idx").on(t.date)],
);

/** Running booking number per financial year. */
export const venueCounters = pgTable("venue_counters", {
  fy: text("fy").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

/** One line of a booking's price (before GST), e.g. "Event day, 12 Jan 2027". */
export type VenuePriceLine = { date: string; label: string; paise: number };

/**
 * A hall booking. Statuses (lib/venues/booking-rules.ts): PAYING (in online checkout, dates held a
 * few minutes), PENCIL, REQUESTED (waiting for an Admin's approval: pay-later, staff and approval-mode bookings),
 * APPROVED (awaiting payment), ADVANCE_PAID, CONFIRMED (shown as "Booked"), COMPLETED, DECLINED, CANCELLED, EXPIRED, RELEASED
 * (taken over by a full payment), FAILED. An hourly hall's booking holds its time slot, not the whole date (no venue_days row).
 */
export const venueBookings = pgTable(
  "venue_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingNo: text("booking_no").notNull(),
    fy: text("fy").notNull(),
    seq: integer("seq").notNull(),
    /** Private code in the visitor's "manage booking" link (the number alone can't open a booking). */
    code: text("code").notNull(),
    hallId: uuid("hall_id")
      .notNull()
      .references(() => venueHalls.id),
    /** WEBSITE or STAFF (phone, walk-in). */
    source: text("source").notNull(),
    /** LATER (pay later: a request), PART (deposit now), FULL, REQUEST (approval mode or online payments off), STAFF. */
    paymentChoice: text("payment_choice").notNull(),
    status: text("status").notNull(),
    eventStart: date("event_start").notNull(),
    eventEnd: date("event_end").notNull(),
    /** With an exhibition hall's set-up days. */
    blockedStart: date("blocked_start").notNull(),
    blockedEnd: date("blocked_end").notNull(),
    tierHours: integer("tier_hours"),
    startTime: text("start_time"),
    endTime: text("end_time"),
    /** true: a department holds the hall for its own programme. No price, no emails; Admin confirms or declines it. */
    internal: boolean("internal").notNull().default(false),
    /** Is a meal part of the booking? Staff are taken to Meal management to arrange it. */
    mealIncluded: boolean("meal_included").notNull().default(false),
    /**
     * Which day rate the booking is charged (stage A7): STANDARD (the hall's day rate) or EXHIBITION (the hall's exhibition day rate, only for a hall that has
     * one). A website booking is always STANDARD. The price itself is kept in price_lines, so a later change of the hall's rates never changes this booking.
     */
    rateKind: text("rate_kind").notNull().default("STANDARD"),
    eventName: text("event_name").notNull(),
    eventDescription: text("event_description"),
    expoType: text("expo_type"),
    layout: text("layout"),
    guests: integer("guests"),
    needs: text("needs"),
    dailySchedule: jsonb("daily_schedule").$type<{ date: string; from: string; to: string }[]>(),
    customerId: uuid("customer_id").references(() => customers.id),
    companyName: text("company_name").notNull(),
    gstin: text("gstin"),
    companyAddress: text("company_address"),
    companyState: text("company_state"),
    pincode: text("pincode"),
    contactName: text("contact_name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    priceLines: jsonb("price_lines").$type<VenuePriceLine[]>().notNull(),
    subtotalPaise: bigint("subtotal_paise", { mode: "number" }).notNull(),
    gstPct: numeric("gst_pct", { precision: 5, scale: 2 }).notNull(),
    gstPaise: bigint("gst_paise", { mode: "number" }).notNull(),
    securityDepositPaise: bigint("security_deposit_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    amountPaidPaise: bigint("amount_paid_paise", { mode: "number" }).notNull().default(0),
    /** While paying online: dates held until then. */
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    /** Pencil: lapses then unless paid (pay later: hold time; deposit paid: balance due date). Request: lapses then unless approved. */
    pencilExpiresAt: timestamp("pencil_expires_at", { withTimezone: true }),
    /** Approved, or advance paid: pay by then. */
    payByAt: timestamp("pay_by_at", { withTimezone: true }),
    decidedByUserId: uuid("decided_by_user_id").references(() => appUsers.id),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    declinedReason: text("declined_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    /** Refund promised on cancelling, release or expiry (paise). */
    refundDuePaise: bigint("refund_due_paise", { mode: "number" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    releasedByBookingId: uuid("released_by_booking_id"),
    securityRefundedAt: timestamp("security_refunded_at", { withTimezone: true }),
    expiringSentAt: timestamp("expiring_sent_at", { withTimezone: true }),
    balanceReminderAt: timestamp("balance_reminder_at", { withTimezone: true }),
    eventReminderAt: timestamp("event_reminder_at", { withTimezone: true }),
    notes: text("notes"),
    createdBy: text("created_by").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => appUsers.id),
    ...timestamps,
  },
  (t) => [
    check("venue_bookings_rate_kind_check", sql`${t.rateKind} in ('STANDARD', 'EXHIBITION')`),
    uniqueIndex("venue_bookings_no_idx").on(t.bookingNo),
    uniqueIndex("venue_bookings_code_idx").on(t.code),
    index("venue_bookings_hall_idx").on(t.hallId, t.blockedStart),
    index("venue_bookings_status_idx").on(t.status),
  ],
);

/** Money received for a booking: online (Razorpay) or recorded by Accounts. */
export const venuePayments = pgTable(
  "venue_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => venueBookings.id),
    /** DEPOSIT, BALANCE, FULL (online), or PAYMENT (recorded). */
    purpose: text("purpose").notNull(),
    /** ONLINE, BANK, UPI, CHEQUE, CASH. */
    method: text("method").notNull(),
    /** CREATED (online order opened), PAID, FAILED. */
    status: text("status").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    razorpayOrderId: text("razorpay_order_id"),
    razorpayPaymentId: text("razorpay_payment_id"),
    reference: text("reference"),
    note: text("note"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    recordedBy: text("recorded_by"),
    recordedByUserId: uuid("recorded_by_user_id").references(() => appUsers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("venue_payments_order_idx").on(t.razorpayOrderId), uniqueIndex("venue_payments_payment_idx").on(t.razorpayPaymentId), index("venue_payments_booking_idx").on(t.bookingId)],
);

/** Money returned: against an online payment (Razorpay refund) or recorded as paid back offline. */
export const venueRefunds = pgTable(
  "venue_refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => venueBookings.id),
    paymentId: uuid("payment_id").references(() => venuePayments.id),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** CANCELLED, RELEASED, EXPIRED, LATE_PAYMENT, SECURITY. */
    reason: text("reason").notNull(),
    note: text("note"),
    /** ONLINE (Razorpay) or OFFLINE. */
    method: text("method").notNull(),
    /** PENDING (to be paid back by hand), DONE, FAILED. */
    status: text("status").notNull(),
    razorpayRefundId: text("razorpay_refund_id"),
    reference: text("reference"),
    createdBy: text("created_by").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => appUsers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    doneAt: timestamp("done_at", { withTimezone: true }),
  },
  (t) => [index("venue_refunds_booking_idx").on(t.bookingId), uniqueIndex("venue_refunds_razorpay_idx").on(t.razorpayRefundId)],
);

/** A booking's history. */
export const venueBookingEvents = pgTable(
  "venue_booking_events",
  {
    id: serial("id").primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => venueBookings.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    message: text("message").notNull(),
    by: text("by").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("venue_booking_events_booking_idx").on(t.bookingId, t.createdAt)],
);

// ---- Job openings (website /careers) -------------------------------------------------------------

/** A job opening. The website's /careers page shows the published ones; applications arrive in job_applications (not the CRM). */
export const jobOpenings = pgTable("job_openings", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  qualification: text("qualification").notNull().default(""),
  experience: text("experience").notNull().default(""),
  summary: text("summary").notNull().default(""),
  /** Number of posts; null when not stated. */
  vacancies: integer("vacancies"),
  /** HR > Recruitment (Issue #92): the department, where the work is, and Full-time / Part-time / Contract / Remote. Not sent to the website. */
  department: text("department").notNull().default(""),
  location: text("location").notNull().default(""),
  employmentType: text("employment_type").notNull().default(""),
  /**
   * DRAFT (open, not on the website), PUBLISHED (open, "Show on website" on), RETIRED (closed: off the website, kept for history).
   * HR > Recruitment is the one list of openings; the website's /careers page reads the PUBLISHED ones.
   */
  status: text("status").notNull().default("DRAFT"),
  sortOrder: integer("sort_order").notNull().default(0),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  updatedBy: text("updated_by"),
  ...timestamps,
});

/** Numbers for job applications per financial year (ACDRI/JA/2026-27/0001), like lead_counters. */
export const jobApplicationCounters = pgTable("job_application_counters", {
  fy: text("fy").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

/**
 * A job application from the website's careers form. Kept apart from the CRM: only careers.applications (HR and Admin)
 * may see it, its CV included (app/api/files/[id]). It is HR > Recruitment's pipeline (Issue #92). Status: NEW (Applied), SHORTLISTED
 * (Interview), OFFERED, HIRED, REJECTED.
 */
export const jobApplications = pgTable(
  "job_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationNo: text("application_no").notNull(),
    fy: text("fy").notNull(),
    seq: integer("seq").notNull(),
    /** The opening applied for, when the role typed matches one; position keeps what the applicant wrote. */
    openingId: uuid("opening_id").references(() => jobOpenings.id, { onDelete: "set null" }),
    position: text("position").notNull().default(""),
    name: text("name").notNull(),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    /** College (students, freshers) or current company (working professionals). */
    collegeOrCompany: text("college_or_company").notNull().default(""),
    applicantType: text("applicant_type").notNull().default(""),
    qualification: text("qualification").notNull().default(""),
    message: text("message").notNull().default(""),
    cvFileId: uuid("cv_file_id").references(() => files.id),
    status: text("status").notNull().default("NEW"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
    statusChangedBy: text("status_changed_by"),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    cameFrom: text("came_from"),
    /** The CRM enquiry number it was moved from (applications that arrived before this table existed). */
    movedFrom: text("moved_from"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("job_applications_no_idx").on(t.applicationNo),
    uniqueIndex("job_applications_fy_seq_idx").on(t.fy, t.seq),
    index("job_applications_opening_idx").on(t.openingId),
    index("job_applications_created_idx").on(t.createdAt),
  ],
);

// ---------------------------------------------------------------------------------------------
// Events: what the organisation holds, registered here and shown on the main website's Events page
// ---------------------------------------------------------------------------------------------

/**
 * An event the organisation holds (exhibition, workshop, seminar, training...). Staff register it under Events; while
 * "show_on_website" is on it is served by the public feed (/api/public/events) and the public page (/website/events),
 * which the main website's Events page reads, so nothing is typed twice. Dates are plain calendar days (India time);
 * times are "HH:MM" text, both optional. status: SCHEDULED or CANCELLED (a cancelled event stays on the page, marked).
 */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Address of the event on the website, e.g. "design-expo-2027-01-12". Made from the title and date; never changes. */
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    category: text("category"),
    /** One or two lines for the card; the long text is `description`. */
    summary: text("summary"),
    description: text("description"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    startTime: text("start_time"),
    endTime: text("end_time"),
    venue: text("venue"),
    address: text("address"),
    /** The poster or banner on the event's card: a web address (https), or "/api/public/events/{slug}/poster?v=…" for a picture uploaded in the ERP (table event_posters). */
    posterUrl: text("poster_url"),
    /** The fee in whole rupees: null = no fee is shown, 0 = Free, otherwise the amount. */
    price: integer("price"),
    /** Where visitors register or find out more (https). */
    registrationUrl: text("registration_url"),
    showOnWebsite: boolean("show_on_website").notNull().default(true),
    status: text("status").notNull().default("SCHEDULED"),
    createdById: uuid("created_by_id").references(() => appUsers.id),
    ...timestamps,
  },
  (t) => [index("events_start_idx").on(t.startDate), index("events_web_idx").on(t.showOnWebsite, t.endDate)],
);

export type EventRow = typeof events.$inferSelect;

/**
 * The page of an event: the text staff write in the Events editor (visual or HTML code) for the event's page on the
 * website. One row per event, made when someone first saves a page. `html` is always the CLEANED html
 * (lib/events/page-html.ts: no scripts, no event handlers, only safe links and styles); `mode` is the editor the
 * author last used ("visual" or "html"), so the editor opens the same way next time. Deleted together with its event.
 */
export const eventPages = pgTable("event_pages", {
  eventId: uuid("event_id")
    .primaryKey()
    .references(() => events.id, { onDelete: "cascade" }),
  mode: text("mode").notNull().default("visual"),
  html: text("html").notNull().default(""),
  updatedById: uuid("updated_by_id").references(() => appUsers.id),
  ...timestamps,
});

export type EventPageRow = typeof eventPages.$inferSelect;

/**
 * A poster picture uploaded in the Events form, kept in the database so the public website can show it without a
 * sign-in (the ERP's own file storage is private). One row per event; `data` is the picture as base64 (already
 * made small in the browser, at most about 400 KB), `contentType` is image/jpeg, image/png or image/webp.
 * Served by /api/public/events/{slug}/poster. Deleted together with its event.
 */
export const eventPosters = pgTable("event_posters", {
  eventId: uuid("event_id")
    .primaryKey()
    .references(() => events.id, { onDelete: "cascade" }),
  contentType: text("content_type").notNull(),
  data: text("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Module 3: CRM. Companies and their contacts, certificates and NDAs, enquiry items and emails, the Project board.
// Lists (customer types, customer tags, payment terms) are Settings lists like the CRM sources.
// ---------------------------------------------------------------------------

export const crmCustomerTypes = listTable("crm_customer_types");
export const crmCustomerTags = listTable("crm_customer_tags");
export const crmPaymentTerms = listTable("crm_payment_terms");

/**
 * A company that has enquired or is a customer. Lighter than `customers` (the billing record, which needs PAN and GST):
 * a company is made at the first enquiry, with whatever is known, and `customerId` links it once it becomes a customer.
 */
export const crmCompanies = pgTable(
  "crm_companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    addressLine1: text("address_line1"),
    addressLine2: text("address_line2"),
    city: text("city"),
    /** The two-digit GST state code (lib/india.ts), like customers. */
    stateCode: text("state_code"),
    country: text("country").notNull().default("India"),
    pincode: text("pincode"),
    /** Null until asked (the Contacted step). */
    gstRegistered: boolean("gst_registered"),
    gstin: text("gstin"),
    pan: text("pan"),
    udyamNo: text("udyam_no"),
    website: text("website"),
    notes: text("notes"),
    customerId: uuid("customer_id").references((): AnyPgColumn => customers.id, { onDelete: "set null" }),
    /** Module 4: set by an approved escalation (approval table row 23); shown on the company and on its quotations. */
    redFlag: boolean("red_flag").notNull().default(false),
    redFlagReason: text("red_flag_reason"),
    redFlagAt: timestamp("red_flag_at", { withTimezone: true }),
    redFlagRequestId: uuid("red_flag_request_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("crm_companies_name_idx").on(t.name), index("crm_companies_customer_idx").on(t.customerId)],
);

export const crmCompanyTypes = pgTable(
  "crm_company_types",
  {
    companyId: uuid("company_id").notNull().references(() => crmCompanies.id, { onDelete: "cascade" }),
    typeId: uuid("type_id").notNull().references(() => crmCustomerTypes.id),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.typeId] })],
);

export const crmCompanyTags = pgTable(
  "crm_company_tags",
  {
    companyId: uuid("company_id").notNull().references(() => crmCompanies.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id").notNull().references(() => crmCustomerTags.id),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.tagId] })],
);

/** A person at a company. Each has several phone numbers and emails (child tables); a mobile number and an email are compulsory. */
export const crmContacts = pgTable(
  "crm_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => crmCompanies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    designation: text("designation"),
    /** "GENERAL", or "ACCOUNTS" for the account contact person. */
    kind: text("kind").notNull().default("GENERAL"),
    /** The upper authority at the company (the one a project's senior contact is chosen from). */
    isSenior: boolean("is_senior").notNull().default(false),
    isPrimary: boolean("is_primary").notNull().default(false),
    notes: text("notes"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Set when the website or an import added this person and an existing contact looks like the same person: staff merge or clear it. */
    possibleMatchOf: uuid("possible_match_of"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t): PgTableExtraConfigValue[] => [
    index("crm_contacts_company_idx").on(t.companyId),
    index("crm_contacts_match_idx").on(t.possibleMatchOf).where(sql`${t.possibleMatchOf} is not null`),
    foreignKey({ columns: [t.possibleMatchOf], foreignColumns: [t.id], name: "crm_contacts_possible_match_of_fkey" }).onDelete("set null"),
  ],
);

export const crmContactPhones = pgTable(
  "crm_contact_phones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contactId: uuid("contact_id").notNull().references(() => crmContacts.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    /** "MOBILE", "OFFICE" or "OTHER". */
    kind: text("kind").notNull().default("MOBILE"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("crm_contact_phones_contact_idx").on(t.contactId), index("crm_contact_phones_number_idx").on(t.number)],
);

export const crmContactEmails = pgTable(
  "crm_contact_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contactId: uuid("contact_id").notNull().references(() => crmContacts.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    label: text("label"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("crm_contact_emails_contact_idx").on(t.contactId), index("crm_contact_emails_email_idx").on(t.email)],
);

/** An MSME or MCCIA certificate: a discount depends on it, so it has an expiry date and a copy of the certificate. */
export const crmCertificates = pgTable(
  "crm_certificates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => crmCompanies.id, { onDelete: "cascade" }),
    /** "MSME" or "MCCIA". */
    kind: text("kind").notNull(),
    number: text("number").notNull(),
    issuedOn: date("issued_on"),
    expiresOn: date("expires_on"),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    note: text("note"),
    ...timestamps,
  },
  (t) => [index("crm_certificates_company_idx").on(t.companyId)],
);

/** An NDA: ACDRI's, shared and then signed (the signed copy is uploaded), or the customer's own (only the document is attached). */
export const crmNdas = pgTable(
  "crm_ndas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => crmCompanies.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    /** "ACDRI" (our NDA) or "CUSTOMER" (theirs). */
    kind: text("kind").notNull(),
    /** "SHARED", "SIGNED" or "ATTACHED". */
    status: text("status").notNull(),
    sharedOn: date("shared_on"),
    signedOn: date("signed_on"),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    note: text("note"),
    createdBy: text("created_by").notNull().default("Demo User"),
    ...timestamps,
  },
  (t) => [index("crm_ndas_company_idx").on(t.companyId), index("crm_ndas_lead_idx").on(t.leadId)],
);

/** One enquiry can have several items, each for a department (and one of its services). */
export const crmLeadItems = pgTable(
  "crm_lead_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    deptCode: text("dept_code").notNull().references(() => departments.code),
    serviceId: integer("service_id").references(() => services.id),
    description: text("description").notNull(),
    /** As written ("20 parts", "2 sets"). */
    quantity: text("quantity"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("crm_lead_items_lead_idx").on(t.leadId)],
);

export const leadCustomerTypes = pgTable(
  "lead_customer_types",
  {
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    typeId: uuid("type_id").notNull().references(() => crmCustomerTypes.id),
  },
  (t) => [primaryKey({ columns: [t.leadId, t.typeId] })],
);

/** An email attached to an enquiry (chosen from the Outlook inbox by a member of staff). Nothing is attached automatically. */
export const crmLeadEmails = pgTable(
  "crm_lead_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    /** The mailbox's own id for the message: the same email is never attached twice. */
    messageId: text("message_id").notNull(),
    subject: text("subject").notNull(),
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    body: text("body").notNull().default(""),
    hasAttachments: boolean("has_attachments").notNull().default(false),
    webLink: text("web_link"),
    attachedBy: text("attached_by").notNull().default("Demo User"),
    attachedAt: timestamp("attached_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("crm_lead_emails_message_idx").on(t.messageId), index("crm_lead_emails_lead_idx").on(t.leadId)],
);

/** The steps of the Project board (material in to payment, then customer feedback), editable like the CRM stages. */
export const projectStages = pgTable(
  "project_stages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stable name of a stage ACDRI's set-up made, so applying the set twice never adds it twice. */
    key: text("key"),
    name: text("name").notNull(),
    color: text("color").notNull().default("grey"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** "ALL" (every project) or "OUTSOURCED" (only outsourced jobs have this step). */
    path: text("path").notNull().default("ALL"),
    /** The first owner level (kept readable for older readers): always the first of `ownerLevels` when that has any. */
    ownerLevel: smallint("owner_level"),
    /** Every authority level that owns this step (Issue #107: Invoice is for Level 3 and Level 11). Empty = use `ownerLevel` alone. */
    ownerLevels: smallint("owner_levels").array().notNull().default(sql`'{}'::smallint[]`),
    ownerUserId: uuid("owner_user_id").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    /** The board column this step sits in (project_columns.key). Null = not chosen yet (the app's default); empty = on purpose no column. */
    boardColumn: text("board_column"),
    ...timestamps,
  },
  (t) => [index("project_stages_sort_idx").on(t.sortOrder), uniqueIndex("project_stages_key_uq").on(t.key).where(sql`${t.key} is not null`)],
);

export type CrmCompany = typeof crmCompanies.$inferSelect;
export type CrmContact = typeof crmContacts.$inferSelect;
export type CrmCertificate = typeof crmCertificates.$inferSelect;
export type CrmNda = typeof crmNdas.$inferSelect;
export type ProjectStage = typeof projectStages.$inferSelect;

// ---------------------------------------------------------------------------
// Module 4: Quotations (ACDRI's sheet), the approval flow, rates and discounts, and the Test Request Form.
// ---------------------------------------------------------------------------

/** The company details copied onto a quotation when it was made. */
export type CompanySnapshot = {
  name: string;
  addressLines: string[];
  gstin: string | null;
  city: string | null;
  pincode: string | null;
};

/**
 * A request to approve something (the approval table, Settings > Organisation). Built by action key, so Quotations, Purchase,
 * Projects and the rest all use the same flow. The people and steps of the rule are copied in when it is raised.
 */
export const flowRequests = pgTable(
  "flow_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** approval_rules.key (e.g. quote_special_rate). */
    ruleKey: text("rule_key").notNull(),
    /** What a module does with the answer (db/flow-hooks.ts), e.g. "quote_revision". */
    subjectKind: text("subject_kind").notNull(),
    subjectId: text("subject_id"),
    subjectLabel: text("subject_label").notNull(),
    link: text("link"),
    deptCode: text("dept_code"),
    summary: text("summary").notNull(),
    reason: text("reason").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    /** WAITING, APPROVED, REJECTED or CANCELLED. */
    status: text("status").notNull().default("WAITING"),
    /** FIRST or FINAL while waiting. */
    stage: text("stage").notNull().default("FIRST"),
    firstTokens: text("first_tokens").array().notNull().default(sql`'{}'::text[]`),
    finalTokens: text("final_tokens").array().notNull().default(sql`'{}'::text[]`),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    index("flow_requests_status_idx").on(t.status, t.stage),
    index("flow_requests_subject_idx").on(t.subjectKind, t.subjectId),
    index("flow_requests_by_idx").on(t.requestedBy),
    foreignKey({ columns: [t.requestedBy], foreignColumns: [appUsers.id], name: "flow_requests_requested_by_fkey" }),
  ],
);

export const flowSteps = pgTable(
  "flow_steps",
  {
    id: serial("id").primaryKey(),
    requestId: uuid("request_id").notNull(),
    /** FIRST, FINAL, or RAISED / CANCELLED. */
    stage: text("stage").notNull(),
    /** RAISE, APPROVE, REJECT or CANCEL. */
    action: text("action").notNull(),
    userId: uuid("user_id"),
    reason: text("reason").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("flow_steps_request_idx").on(t.requestId),
    foreignKey({ columns: [t.requestId], foreignColumns: [flowRequests.id], name: "flow_steps_request_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.userId], foreignColumns: [appUsers.id], name: "flow_steps_user_id_fkey" }).onDelete("set null"),
  ],
);

/** Settings > Quotations: a department's facilities and, once ACDRI fills it in, the rate per hour. */
export const quoteFacilities = pgTable(
  "quote_facilities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deptCode: text("dept_code").notNull(),
    name: text("name").notNull(),
    /** The OEM rate (OEM, Tier 1 and Tier 2 customers), per the facility's unit. Named for the hour it began with (Issue #113 added the MSME rate beside it). */
    ratePerHour: money("rate_per_hour"),
    /** The MSME rate (Issue #113); empty until filled. */
    rateMsme: money("rate_msme"),
    /** The unit both rates are per (Issue #114): a code of lib/quotes/units.ts; empty means per hour. */
    unitCode: text("unit_code"),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    /** Optional machine ID and calibration due date (Settings > Projects); empty until ACDRI gives them. */
    machineCode: text("machine_code"),
    calibrationDueOn: date("calibration_due_on"),
  },
  (t): PgTableExtraConfigValue[] => [
    index("quote_facilities_dept_idx").on(t.deptCode),
    foreignKey({ columns: [t.deptCode], foreignColumns: [departments.code], name: "quote_facilities_dept_code_fkey" }),
  ],
);

/** Terms and conditions (and TRF extras) of one department. */
export const quoteDeptSettings = pgTable("quote_dept_settings", {
  deptCode: text("dept_code").primaryKey(),
  terms: text("terms"),
  trfIntro: text("trf_intro"),
  trfExtraQuestions: text("trf_extra_questions"),
}, (t): PgTableExtraConfigValue[] => [
  foreignKey({ columns: [t.deptCode], foreignColumns: [departments.code], name: "quote_dept_settings_dept_code_fkey" }),
]);

/** The discount tick boxes (MCCIA member, MSME, Startup, Incubatee) and their percentages (empty until ACDRI gives them). */
export const quoteDiscountKinds = pgTable("quote_discount_kinds", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  pct: numeric("pct", { precision: 5, scale: 2 }),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** The sign-off lines of the sheet: Created by, Checked by, Approved by. The person comes from the role (token). */
export const quoteSignoffs = pgTable("quote_signoffs", {
  position: smallint("position").primaryKey(),
  label: text("label").notNull(),
  /** An approval-table token: level:11, agm, md... */
  token: text("token").notNull(),
  signatureFileId: uuid("signature_file_id"),
}, (t): PgTableExtraConfigValue[] => [
  foreignKey({ columns: [t.signatureFileId], foreignColumns: [files.id], name: "quote_signoffs_signature_file_id_fkey" }).onDelete("set null"),
]);

/** What one revision (or the original, or a supplementary quotation) said. Kept for good, so the history stays. */
export type QuoteContent = {
  deptCode: string;
  subject: string;
  quoteDate: string;
  validUntil: string;
  sacCode: string;
  leadTimeDays: number | null;
  taxRate: string | null;
  /**
   * How the tax is split (Issue #100): CGST + SGST for a customer in the institute's own state, IGST for another state or abroad. Left out
   * (undefined) on a quotation saved before the split existed, which keeps its single tax row.
   */
  taxMode?: "CGST_SGST" | "IGST" | null;
  /** CGST and SGST were worked out as two equal halves (29 Dec 2026). Left out on what was saved before, which keeps its figures to the paisa. */
  equalHalves?: boolean;
  company: CompanySnapshot;
  contactId: string | null;
  kindAttention: string;
  contactDetails: string;
  contactEmail: string;
  refEmailSubject: string;
  refEmailDate: string | null;
  /**
   * `hours` is the line's quantity in its own unit (the name is from when every line was per hour). `unitCode` (Issue #114) is that unit, a
   * code of lib/quotes/units.ts; empty on a line saved before units, which was per hour. `samples` is the second number of an
   * hours-times-samples line (then `hours` is the product).
   */
  lines: { testDetails: string; facility: string; ratePaise: number; hours: number; authorisedRatePaise: number | null; rateSource: string; unitCode?: string | null; samples?: number | null; /** Issue #113: the list rate this line used ("MSME" or "OEM"); empty on a line with another rate and on a line saved before it. */ rateKind?: "MSME" | "OEM" | null; /** Outsourced work: the approved PCS the line is priced from. */ pcsId?: string | null; /** The vendor's approved price when saved; staff only, never printed. */ vendorPaise?: number | null; /** Issue #164: the line's HSN / SAC code; "" while it is still needed; empty (null) when the quotation's own applies. */ hsnSac?: string | null }[];
  /** Issue #113: which of the facility list's two rates the list-rate lines were made at, "MSME" or "OEM"; empty when none, or when the lines differ (each line then says). The older way of saying it, kept for quotations saved before the lines said. */
  rateKind?: "MSME" | "OEM" | null;
  discountKinds: string[];
  /** Combined percentage of the ticked discounts, as it was when saved. */
  discountPct: number;
  specialDiscountPct: number | null;
  /**
   * Issue #112: the witness charge, with the percentage and what it is taken on as they were when saved (a later change in Settings never moves a
   * saved quotation). Left out or null = no witness charge on this quotation. The amount is worked out from these (lib/quotes/witness.ts).
   */
  witness?: { pct: number; base: "AFTER_DISCOUNT" | "BEFORE_DISCOUNT" } | null;
  paymentTermId: string | null;
  paymentTermsText: string;
  terms: string;
  termsOverridden: boolean;
};

export const quoteRevisions = pgTable(
  "quote_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quotationId: uuid("quotation_id").notNull(),
    /** ORIGINAL, REVISION, AMENDMENT or SUPPLEMENTARY. */
    kind: text("kind").notNull(),
    no: integer("no").notNull().default(0),
    /** R0 (the original), R1, R2... or S1, S2... */
    label: text("label").notNull(),
    /** APPLIED, WAITING (for approval), REJECTED or CANCELLED. */
    status: text("status").notNull().default("APPLIED"),
    reason: text("reason").notNull(),
    snapshot: jsonb("snapshot").$type<QuoteContent>().notNull(),
    /** An email already logged on the enquiry that the customer sent about this revision. */
    emailId: uuid("email_id"),
    /** The customer's email itself, uploaded with the drag-and-drop box (an EML or MSG file, a PDF or a picture): Issue #32. */
    emailFileId: uuid("email_file_id"),
    /** The customer's revised PO. */
    poFileId: uuid("po_file_id"),
    requestId: uuid("request_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("quote_revisions_quotation_idx").on(t.quotationId),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "quote_revisions_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.emailFileId], foreignColumns: [files.id], name: "quote_revisions_email_file_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.emailId], foreignColumns: [crmLeadEmails.id], name: "quote_revisions_email_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.poFileId], foreignColumns: [files.id], name: "quote_revisions_po_file_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.quotationId], foreignColumns: [quotations.id], name: "quote_revisions_quotation_id_fkey" }).onDelete("cascade"),
  ],
);

export const quoteNegotiations = pgTable(
  "quote_negotiations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quotationId: uuid("quotation_id").notNull(),
    leadId: uuid("lead_id"),
    roundNo: integer("round_no").notNull().default(1),
    heldOn: date("held_on").notNull(),
    note: text("note").notNull(),
    emailId: uuid("email_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("quote_negotiations_quotation_idx").on(t.quotationId),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "quote_negotiations_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.emailId], foreignColumns: [crmLeadEmails.id], name: "quote_negotiations_email_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.leadId], foreignColumns: [leads.id], name: "quote_negotiations_lead_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.quotationId], foreignColumns: [quotations.id], name: "quote_negotiations_quotation_id_fkey" }).onDelete("cascade"),
  ],
);

/** A customer's authorised rate for a facility (a rate card line, or a special rate that needed approval), with its validity. */
export const quoteRates = pgTable(
  "quote_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull(),
    /** CARD or SPECIAL. */
    kind: text("kind").notNull(),
    deptCode: text("dept_code"),
    facility: text("facility").notNull(),
    ratePerHour: money("rate_per_hour").notNull(),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
    note: text("note"),
    /** ACTIVE, WAITING (for approval), REJECTED or CANCELLED. */
    status: text("status").notNull().default("ACTIVE"),
    requestId: uuid("request_id"),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t): PgTableExtraConfigValue[] => [
    index("quote_rates_company_idx").on(t.companyId),
    foreignKey({ columns: [t.companyId], foreignColumns: [crmCompanies.id], name: "quote_rates_company_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "quote_rates_created_by_fkey" }).onDelete("set null"),
  ],
);

export const quoteRateContracts = pgTable(
  "quote_rate_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull(),
    title: text("title").notNull(),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
    note: text("note"),
    fileId: uuid("file_id"),
    /** WAITING, ACTIVE, REJECTED or CANCELLED. */
    status: text("status").notNull().default("WAITING"),
    requestId: uuid("request_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("quote_rate_contracts_company_idx").on(t.companyId),
    foreignKey({ columns: [t.companyId], foreignColumns: [crmCompanies.id], name: "quote_rate_contracts_company_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "quote_rate_contracts_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.fileId], foreignColumns: [files.id], name: "quote_rate_contracts_file_id_fkey" }).onDelete("set null"),
  ],
);

export const companyIssues = pgTable(
  "company_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull(),
    note: text("note").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("company_issues_company_idx").on(t.companyId),
    foreignKey({ columns: [t.companyId], foreignColumns: [crmCompanies.id], name: "company_issues_company_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "company_issues_created_by_fkey" }).onDelete("set null"),
  ],
);

/** What was written into the Test Request Form (see lib/quotes/trf.ts). */
export type TrfData = import("../lib/quotes/trf").TrfData;

export const trfForms = pgTable(
  "trf_forms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull(),
    deptCode: text("dept_code"),
    data: jsonb("data").$type<TrfData>().notNull(),
    /** DRAFT, SENT or RECEIVED. */
    status: text("status").notNull().default("DRAFT"),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t): PgTableExtraConfigValue[] => [
    index("trf_forms_lead_idx").on(t.leadId),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "trf_forms_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.leadId], foreignColumns: [leads.id], name: "trf_forms_lead_id_fkey" }).onDelete("cascade"),
  ],
);

/** The emails waiting to go out. Email is not connected yet: they wait here, with a preview and the Word file to download. */
export const trfOutbox = pgTable(
  "trf_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trfId: uuid("trf_id").notNull(),
    leadId: uuid("lead_id").notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** WAITING, SENT or FAILED. */
    status: text("status").notNull().default("WAITING"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    index("trf_outbox_status_idx").on(t.status),
    foreignKey({ columns: [t.leadId], foreignColumns: [leads.id], name: "trf_outbox_lead_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.trfId], foreignColumns: [trfForms.id], name: "trf_outbox_trf_id_fkey" }).onDelete("cascade"),
  ],
);

export type FlowRequest = typeof flowRequests.$inferSelect;
export type FlowStep = typeof flowSteps.$inferSelect;
export type QuoteFacility = typeof quoteFacilities.$inferSelect;
export type QuoteRevision = typeof quoteRevisions.$inferSelect;
export type QuoteRate = typeof quoteRates.$inferSelect;
export type TrfForm = typeof trfForms.$inferSelect;

// ---------------------------------------------------------------------------
// Module 5: Projects (the Project board, timeline, material in, plans, challans and delivery).
// ---------------------------------------------------------------------------

/** The columns of the Project board (Settings > Projects). Each project step sits in one of them (project_stages.board_column). */
export const projectColumns = pgTable("project_columns", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** Number patterns and choices (empty until ACDRI chooses) and the customer feedback link. One row. */
export const projectSettings = pgTable("project_settings", {
  id: smallint("id").primaryKey().default(1),
  numberPrefix: text("number_prefix"),
  inwardPattern: text("inward_pattern").notNull().default("{prefix}/{dept}/{mm}{yy}/{seq}"),
  inwardScope: text("inward_scope"),
  inwardReset: text("inward_reset"),
  challanOutPattern: text("challan_out_pattern"),
  challanInPattern: text("challan_in_pattern"),
  deliveryPattern: text("delivery_pattern"),
  challanScope: text("challan_scope"),
  challanReset: text("challan_reset"),
  feedbackLink: text("feedback_link"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check("project_settings_one_row", sql`${t.id} = 1`)]);

/** Running numbers by series: never go backwards, so a number is never used twice. */
export const projectCounters = pgTable("project_counters", {
  key: text("key").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

/**
 * The vendor list. Minimal for now (Projects' challans); the Purchase module extends this table.
 *
 * NOTE FOR MODULE 8 (Purchase): there must be ONE vendor list. Keep this table, add the columns Purchase needs (GST, bank, rate and
 * so on) as new nullable columns, and link the existing Inventory supplier rows (inv_suppliers) to it with a new nullable
 * vendor_id column on inv_suppliers, filled by matching names. Do not rename or remove inv_suppliers, vendors or any column of either.
 */
export const vendors = pgTable("vendors", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  address: text("address"),
  isActive: boolean("is_active").notNull().default(true),
  ...timestamps,
});

/** A confirmed enquiry that is now moving along the Project board. Its reference is the accepted quotation's number. */
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull(),
    quotationId: uuid("quotation_id"),
    companyId: uuid("company_id"),
    ref: text("ref").notNull(),
    deptCode: text("dept_code"),
    isOutsourced: boolean("is_outsourced").notNull().default(false),
    ownerUserId: uuid("owner_user_id"),
    /** The date promised to the customer. Changing it needs a reason (kept in the timeline). */
    promiseDate: date("promise_date"),
    /** ACTIVE, ON_HOLD, CANCELLED or CLOSED. */
    status: text("status").notNull().default("ACTIVE"),
    holdReason: text("hold_reason"),
    heldAt: timestamp("held_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelRequestId: uuid("cancel_request_id"),
    confirmedVia: text("confirmed_via"),
    confirmedNote: text("confirmed_note"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    currentStageId: uuid("current_stage_id"),
    openedBy: uuid("opened_by"),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("projects_lead_uq").on(t.leadId),
    index("projects_status_idx").on(t.status),
    index("projects_promise_idx").on(t.promiseDate),
    index("projects_dept_idx").on(t.deptCode),
    index("projects_stage_idx").on(t.currentStageId),
    foreignKey({ columns: [t.companyId], foreignColumns: [crmCompanies.id], name: "projects_company_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.currentStageId], foreignColumns: [projectStages.id], name: "projects_current_stage_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.deptCode], foreignColumns: [departments.code], name: "projects_dept_code_fkey" }),
    foreignKey({ columns: [t.leadId], foreignColumns: [leads.id], name: "projects_lead_id_fkey" }).onDelete("restrict"),
    foreignKey({ columns: [t.openedBy], foreignColumns: [appUsers.id], name: "projects_opened_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.ownerUserId], foreignColumns: [appUsers.id], name: "projects_owner_user_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.quotationId], foreignColumns: [quotations.id], name: "projects_quotation_id_fkey" }).onDelete("set null"),
  ],
);

/** One row per project step: pending or done, by whom and when. */
export const projectSteps = pgTable(
  "project_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    stageId: uuid("stage_id").notNull(),
    /** PENDING or DONE. */
    status: text("status").notNull().default("PENDING"),
    doneBy: uuid("done_by"),
    doneByName: text("done_by_name"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("project_steps_project_stage_uq").on(t.projectId, t.stageId),
    index("project_steps_stage_idx").on(t.stageId),
    foreignKey({ columns: [t.doneBy], foreignColumns: [appUsers.id], name: "project_steps_done_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.projectId], foreignColumns: [projects.id], name: "project_steps_project_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.stageId], foreignColumns: [projectStages.id], name: "project_steps_stage_id_fkey" }).onDelete("restrict"),
  ],
);

/** The timeline of a project, kept for good (the Activity log is cleaned up after a while; this is not). */
export const projectEvents = pgTable(
  "project_events",
  {
    id: serial("id").primaryKey(),
    projectId: uuid("project_id").notNull(),
    kind: text("kind").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    byUserId: uuid("by_user_id"),
    byName: text("by_name").notNull().default(""),
    summary: text("summary").notNull(),
    reason: text("reason"),
    /** The promise date at the time (so a reschedule shows from which date to which). */
    promiseDate: date("promise_date"),
    data: jsonb("data").$type<Record<string, unknown>>(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("project_events_project_idx").on(t.projectId, t.at),
    foreignKey({ columns: [t.byUserId], foreignColumns: [appUsers.id], name: "project_events_by_user_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.projectId], foreignColumns: [projects.id], name: "project_events_project_id_fkey" }).onDelete("cascade"),
  ],
);

/** Material received for a project (the inward register): one entry, with a number, holds its items. */
export const inwardEntries = pgTable(
  "inward_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    number: text("number").notNull(),
    receivedOn: date("received_on").notNull(),
    receivedBy: uuid("received_by"),
    receivedByName: text("received_by_name").notNull(),
    /** Files uploaded with it (files.id). */
    fileIds: uuid("file_ids").array().notNull().default(sql`'{}'::uuid[]`),
    note: text("note"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("inward_entries_number_uq").on(t.number),
    index("inward_entries_project_idx").on(t.projectId),
    index("inward_entries_date_idx").on(t.receivedOn),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "inward_entries_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.projectId], foreignColumns: [projects.id], name: "inward_entries_project_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.receivedBy], foreignColumns: [appUsers.id], name: "inward_entries_received_by_fkey" }).onDelete("set null"),
  ],
);

export const inwardItems = pgTable(
  "inward_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id").notNull(),
    description: text("description").notNull(),
    quantity: qty("quantity").notNull(),
    unit: text("unit"),
    returnable: boolean("returnable").notNull().default(false),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t): PgTableExtraConfigValue[] => [
    index("inward_items_entry_idx").on(t.entryId),
    foreignKey({ columns: [t.entryId], foreignColumns: [inwardEntries.id], name: "inward_items_entry_id_fkey" }).onDelete("cascade"),
  ],
);

/** Material a customer sent for a feasibility check, before there is a project. Same number register; the entry joins the project when it opens. */
export const leadInwards = pgTable(
  "lead_inwards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull(),
    number: text("number").notNull(),
    receivedOn: date("received_on").notNull(),
    receivedBy: uuid("received_by"),
    receivedByName: text("received_by_name").notNull(),
    /** Files uploaded with it (files.id). */
    fileIds: uuid("file_ids").array().notNull().default(sql`'{}'::uuid[]`),
    note: text("note"),
    items: jsonb("items").$type<{ description: string; quantity: number; unit: string | null; returnable: boolean; note: string | null }[]>().notNull(),
    /** Sent back to the customer before any project. */
    returnedOn: date("returned_on"),
    returnedByName: text("returned_by_name"),
    /** The project's inward entry it became. */
    inwardEntryId: uuid("inward_entry_id"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("lead_inwards_number_uq").on(t.number),
    index("lead_inwards_lead_idx").on(t.leadId),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "lead_inwards_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.inwardEntryId], foreignColumns: [inwardEntries.id], name: "lead_inwards_inward_entry_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.leadId], foreignColumns: [leads.id], name: "lead_inwards_lead_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.receivedBy], foreignColumns: [appUsers.id], name: "lead_inwards_received_by_fkey" }).onDelete("set null"),
  ],
);

/** The plan of one department for one project. "Start test" stamps started_at and locks it. */
export const projectPlans = pgTable(
  "project_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    deptCode: text("dept_code").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    startedBy: uuid("started_by"),
    startedByName: text("started_by_name"),
    /** "End test" (Module 6): when the testing ended, and who said so. The job card's testing end date follows it. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    endedByName: text("ended_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("project_plans_project_dept_uq").on(t.projectId, t.deptCode),
    foreignKey({ columns: [t.deptCode], foreignColumns: [departments.code], name: "project_plans_dept_code_fkey" }),
    foreignKey({ columns: [t.projectId], foreignColumns: [projects.id], name: "project_plans_project_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.startedBy], foreignColumns: [appUsers.id], name: "project_plans_started_by_fkey" }).onDelete("set null"),
  ],
);

export const projectPlanEntries = pgTable(
  "project_plan_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id").notNull(),
    facilityId: uuid("facility_id"),
    facilityName: text("facility_name").notNull(),
    activity: text("activity").notNull(),
    planDate: date("plan_date").notNull(),
    startsAt: time("starts_at"),
    endsAt: time("ends_at"),
    note: text("note"),
    /** PLANNED, DONE or REMOVED. */
    status: text("status").notNull().default("PLANNED"),
    createdBy: uuid("created_by"),
    ...timestamps,
  },
  (t): PgTableExtraConfigValue[] => [
    index("project_plan_entries_plan_idx").on(t.planId),
    index("project_plan_entries_date_idx").on(t.planDate),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "project_plan_entries_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.facilityId], foreignColumns: [quoteFacilities.id], name: "project_plan_entries_facility_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.planId], foreignColumns: [projectPlans.id], name: "project_plan_entries_plan_id_fkey" }).onDelete("cascade"),
  ],
);

/** Planning negotiation rounds on a project (a date, a note and an attached email), like the quotation negotiation rounds. */
export const projectPlanNotes = pgTable(
  "project_plan_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    roundNo: integer("round_no").notNull().default(1),
    heldOn: date("held_on").notNull(),
    note: text("note").notNull(),
    emailId: uuid("email_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("project_plan_notes_project_idx").on(t.projectId),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "project_plan_notes_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.emailId], foreignColumns: [crmLeadEmails.id], name: "project_plan_notes_email_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.projectId], foreignColumns: [projects.id], name: "project_plan_notes_project_id_fkey" }).onDelete("cascade"),
  ],
);

/** A returnable challan for an outsourced job: OUT (sent to the vendor) or IN (received back, linked to the OUT one). */
export const projectChallans = pgTable(
  "project_challans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    /** OUT or IN. */
    direction: text("direction").notNull(),
    number: text("number").notNull(),
    challanDate: date("challan_date").notNull(),
    vendorId: uuid("vendor_id"),
    vendorName: text("vendor_name").notNull(),
    purpose: text("purpose"),
    expectedReturnOn: date("expected_return_on"),
    outChallanId: uuid("out_challan_id"),
    /** OUT: the vendor's purchase order (pur_orders) and its PCS (pur_pcs), or why there is none. No foreign key: the Purchase tables are in another file. */
    orderId: uuid("order_id"),
    pcsId: uuid("pcs_id"),
    noOrderReason: text("no_order_reason"),
    /** OUT: OPEN, PARTLY_RETURNED, RETURNED or CANCELLED. IN: RECEIVED or CANCELLED. */
    status: text("status").notNull().default("OPEN"),
    note: text("note"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("project_challans_number_uq").on(t.number),
    index("project_challans_project_idx").on(t.projectId),
    index("project_challans_status_idx").on(t.direction, t.status),
    index("project_challans_order_idx").on(t.orderId),
    foreignKey({ columns: [t.createdBy], foreignColumns: [appUsers.id], name: "project_challans_created_by_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.outChallanId], foreignColumns: [t.id], name: "project_challans_out_challan_id_fkey" }).onDelete("set null"),
    foreignKey({ columns: [t.projectId], foreignColumns: [projects.id], name: "project_challans_project_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.vendorId], foreignColumns: [vendors.id], name: "project_challans_vendor_id_fkey" }).onDelete("set null"),
  ],
);

export const projectChallanItems = pgTable(
  "project_challan_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    challanId: uuid("challan_id").notNull(),
    description: text("description").notNull(),
    quantity: qty("quantity").notNull(),
    unit: text("unit"),
    /** On a challan IN: the line of the challan OUT it brings back. */
    outItemId: uuid("out_item_id"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t): PgTableExtraConfigValue[] => [
    index("project_challan_items_challan_idx").on(t.challanId),
    foreignKey({ columns: [t.challanId], foreignColumns: [projectChallans.id], name: "project_challan_items_challan_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.outItemId], foreignColumns: [t.id], name: "project_challan_items_out_item_id_fkey" }).onDelete("set null"),
  ],
);

/** Material out / delivery of a project (the delivery challan). */
export const projectDeliveries = pgTable(
  "project_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    number: text("number").notNull(),
    deliveredOn: date("delivered_on").notNull(),
    sentBy: uuid("sent_by"),
    sentByName: text("sent_by_name").notNull(),
    itemsNote: text("items_note"),
    note: text("note"),
    /** The invoices and test reports that went with it, with their numbers as they were (printed on the delivery challan). */
    sentWith: jsonb("sent_with").$type<{ kind: "INVOICE" | "REPORT"; id: string; number: string }[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    uniqueIndex("project_deliveries_number_uq").on(t.number),
    index("project_deliveries_project_idx").on(t.projectId),
    foreignKey({ columns: [t.projectId], foreignColumns: [projects.id], name: "project_deliveries_project_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.sentBy], foreignColumns: [appUsers.id], name: "project_deliveries_sent_by_fkey" }).onDelete("set null"),
  ],
);

/** The customer's returnable material that went back with a delivery (Issue #133). */
/** The report a vendor sent with an outsourced job: attached when the material comes back (a challan in, a goods receipt) or later. Taken off with a reason, never deleted. */
export const projectVendorReports = pgTable(
  "project_vendor_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "restrict" }),
    challanId: uuid("challan_id").references((): AnyPgColumn => projectChallans.id, { onDelete: "set null" }),
    /** pur_grns.id, when it came with a goods receipt. */
    grnId: uuid("grn_id"),
    addedBy: uuid("added_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    addedByName: text("added_by_name").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedReason: text("removed_reason"),
  },
  (t) => [index("project_vendor_reports_project_idx").on(t.projectId), index("project_vendor_reports_file_idx").on(t.fileId)],
);

/** The last day a person closed the "follow-ups for today" pop-up: it shows once a day. */
export const followUpPopupSeen = pgTable("follow_up_popup_seen", {
  userId: uuid("user_id").primaryKey().references((): AnyPgColumn => appUsers.id, { onDelete: "cascade" }),
  seenOn: date("seen_on").notNull(),
});

export const inwardReturns = pgTable(
  "inward_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    inwardItemId: uuid("inward_item_id").notNull(),
    deliveryId: uuid("delivery_id").notNull(),
    quantity: qty("quantity").notNull(),
    /** Marked as returned by mistake: the line counts as still here again. */
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    index("inward_returns_item_idx").on(t.inwardItemId),
    index("inward_returns_delivery_idx").on(t.deliveryId),
    foreignKey({ columns: [t.inwardItemId], foreignColumns: [inwardItems.id], name: "inward_returns_inward_item_id_fkey" }).onDelete("cascade"),
    foreignKey({ columns: [t.deliveryId], foreignColumns: [projectDeliveries.id], name: "inward_returns_delivery_id_fkey" }).onDelete("cascade"),
  ],
);

export type Project = typeof projects.$inferSelect;
export type ProjectStep = typeof projectSteps.$inferSelect;
export type ProjectEvent = typeof projectEvents.$inferSelect;
export type ProjectColumn = typeof projectColumns.$inferSelect;
export type ProjectSettings = typeof projectSettings.$inferSelect;
export type Vendor = typeof vendors.$inferSelect;
export type InwardEntry = typeof inwardEntries.$inferSelect;
export type ProjectPlan = typeof projectPlans.$inferSelect;
export type ProjectPlanEntry = typeof projectPlanEntries.$inferSelect;
export type ProjectChallan = typeof projectChallans.$inferSelect;

// ---------------------------------------------------------------------------
// Module 6: Lab work (feasibility forms, job cards, raw data sheets, test reports)
// ---------------------------------------------------------------------------
type LabTemplateDefinition = import("../lib/lab/types").TemplateDefinition;
type LabFieldValues = import("../lib/lab/types").FieldValues;
type LabSheetRowValues = import("../lib/lab/types").SheetRowValues;
type LabReportContent = import("../lib/lab/types").ReportContent;
type LabMaterialSpecField = import("../lib/lab/types").MaterialSpecField;

/** Settings > Lab work: one row. Report numbers, sample retention. Every choice ACDRI has not made yet is empty. */
export const labSettings = pgTable("lab_settings", {
  id: smallint("id").primaryKey().default(1),
  /** The {prefix} of a report number; empty means the Quotations number prefix is used. */
  reportPrefix: text("report_prefix"),
  /** The report number without its sample letter, e.g. {prefix}/{dept}/{mm}{yy}/{seq4}. The letter of the sample is added after it. */
  reportPattern: text("report_pattern").notNull().default("{prefix}/{dept}/{mm}{yy}/{seq4}"),
  /** INSTITUTE or DEPARTMENT, and YEAR or MONTH: empty until ACDRI chooses; a report is not numbered until both are set. */
  reportScope: text("report_scope"),
  reportReset: text("report_reset"),
  /** Samples are kept this many months after the report date. */
  sampleRetentionMonths: integer("sample_retention_months").notNull().default(1),
  /** "Place of issue" on a test report; empty until typed. */
  placeOfIssue: text("place_of_issue"),
  /** May a report (or an amendment) be authorised although a machine has no valid calibration date, when the authoriser records why? On unless switched off. */
  allowExpiredCalibration: boolean("allow_expired_calibration").notNull().default(true),
  // ---- Test report layout (Issue #52, Settings > Lab work > Report layout). Only the two fixed header lines start filled in (ACDRI's own wording, changeable); the rest is empty until typed, and an empty ISO line falls back to the Quotations one. ----
  /** The institute name as the report prints it (a line break gives the two lines); empty: the organisation's name. */
  reportOrgName: text("report_org_name"),
  reportSupportLine: text("report_support_line").default("Supported by Govt. of India, Ministry of Commerce & Industry New Delhi, PCMC & MCCIA"),
  reportIsoLine: text("report_iso_line").default("ISO 9001:2015 CERTIFIED"),
  /** The phone and fax lines of the footer, one per line. */
  reportPhone: text("report_phone"),
  /** The disclaimer paragraph and the sample-keeping paragraph ({months} is the retention period above). */
  reportDisclaimer: text("report_disclaimer"),
  reportKeepingText: text("report_keeping_text"),
  /** The "Sample Condition" line a new sample-wise report starts with. */
  reportSampleCondition: text("report_sample_condition"),
  /** The label printed before the date on the request row of the sample-wise report. */
  reportTrfDateLabel: text("report_trf_date_label"),
  reportLogoFileId: uuid("report_logo_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
  reportSealFileId: uuid("report_seal_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
  /** The labels over the two signature blocks of each layout; empty: the form's own wording. */
  reportSignSampleLeft: text("report_sign_sample_left"),
  reportSignSampleRight: text("report_sign_sample_right"),
  reportSignConsLeft: text("report_sign_cons_left"),
  reportSignConsRight: text("report_sign_cons_right"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What each lab department chooses for its test reports (Settings > Lab work > Report layout): its email (printed in the header), which
 * layout it uses (SAMPLE_WISE or CONSOLIDATED; a department with no row prints CONSOLIDATED) and which cover fields it switches on or off
 * (only the choices that differ from the layout's own are kept). Made by the app when an admin saves; nothing is put here for ACDRI.
 */
export const labDeptReportSettings = pgTable("lab_dept_report_settings", {
  deptCode: text("dept_code").primaryKey().references(() => departments.code),
  email: text("email"),
  reportFormat: text("report_format").notNull().default("CONSOLIDATED"),
  fieldChoices: jsonb("field_choices").$type<Record<string, boolean>>().notNull().default({}),
  /** Issue #96: who may issue this department's test reports besides its head (HOD). Empty: only the head. */
  alternateSignatoryId: uuid("alternate_signatory_id").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Running numbers of the reports: never go backwards, so a number is never used twice. */
export const labCounters = pgTable("lab_counters", {
  key: text("key").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

/** Document-control details of a form: form number, issue number and date, amend number and date (all typed in Settings, empty until then). */
export const labForms = pgTable("lab_forms", {
  /** feasibility, job_card or report. (A data sheet template keeps its own, in lab_templates.) */
  formKey: text("form_key").primaryKey(),
  title: text("title").notNull(),
  formNo: text("form_no"),
  issueNo: text("issue_no"),
  issueDate: date("issue_date"),
  amendNo: text("amend_no"),
  amendDate: date("amend_date"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The dropdown lists of the forms (Settings > Lab work): capability_available, feasibility_decision. */
export const labLists = pgTable(
  "lab_lists",
  {
    id: serial("id").primaryKey(),
    listKey: text("list_key").notNull(),
    value: text("value").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [uniqueIndex("lab_lists_key_value_uq").on(t.listKey, t.value)],
);

/** A raw data sheet template: header fields, test-specific fields and the tables, as set up in Settings > Lab work. */
export const labTemplates = pgTable(
  "lab_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** A fixed name for the two that come with the app (salt_spray, general); null for one an admin makes. */
    code: text("code"),
    name: text("name").notNull(),
    deptCode: text("dept_code").references(() => departments.code),
    isGeneral: boolean("is_general").notNull().default(false),
    formNo: text("form_no"),
    issueNo: text("issue_no"),
    issueDate: date("issue_date"),
    amendNo: text("amend_no"),
    amendDate: date("amend_date"),
    definition: jsonb("definition").$type<LabTemplateDefinition>().notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("lab_templates_name_uq").on(t.name), uniqueIndex("lab_templates_code_uq").on(t.code)],
);

/** The tests a department does, with their standards (Settings > Lab work). A test may point to the template of its data sheet. */
export const labTests = pgTable(
  "lab_tests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deptCode: text("dept_code").notNull().references(() => departments.code),
    name: text("name").notNull(),
    standard: text("standard"),
    templateId: uuid("template_id").references((): AnyPgColumn => labTemplates.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [uniqueIndex("lab_tests_dept_name_uq").on(t.deptCode, t.name)],
);

/** The ULR number prefix of each lab (the accreditation text). The number itself is typed on the report: no rule is known yet. */
export const labUlrPrefixes = pgTable("lab_ulr_prefixes", {
  deptCode: text("dept_code").primaryKey().references(() => departments.code),
  prefix: text("prefix").notNull().default(""),
});

/** The sign-off lines of each form (Checked by, Approved by...): the label shown, the role it follows (an approval-table token) and a signature picture. */
export const labSignoffs = pgTable(
  "lab_signoffs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formKey: text("form_key").notNull(),
    position: smallint("position").notNull(),
    label: text("label").notNull(),
    /** An approval-table token: level:5, dept_head, dept_assistant... Empty means nobody is named for the line. */
    token: text("token").notNull().default(""),
    signatureFileId: uuid("signature_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
  },
  (t) => [uniqueIndex("lab_signoffs_form_pos_uq").on(t.formKey, t.position)],
);

/** What happened to a feasibility form, job card or data sheet after it was checked: an amendment (A1, A2...) or a rework, each with its reason. */
export const labChanges = pgTable(
  "lab_changes",
  {
    id: serial("id").primaryKey(),
    /** lab_feasibility, lab_job_card or lab_sheet. */
    entityKind: text("entity_kind").notNull(),
    entityId: uuid("entity_id").notNull(),
    /** AMENDMENT or REWORK. */
    kind: text("kind").notNull(),
    no: integer("no").notNull(),
    reason: text("reason").notNull(),
    byUserId: uuid("by_user_id").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lab_changes_entity_idx").on(t.entityKind, t.entityId)],
);

// ---- A. Feasibility form (CRM stage 4) ------------------------------------------------------------------------------------

export const labFeasibility = pgTable(
  "lab_feasibility",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").notNull().references((): AnyPgColumn => leads.id, { onDelete: "restrict" }),
    formDate: date("form_date").notNull(),
    deptCode: text("dept_code").references(() => departments.code),
    customerName: text("customer_name").notNull().default(""),
    customerAddress: text("customer_address").notNull().default(""),
    contactPerson: text("contact_person").notNull().default(""),
    contactNumber: text("contact_number").notNull().default(""),
    email: text("email").notNull().default(""),
    technicalRequirement: text("technical_requirement").notNull().default(""),
    isOutsourced: boolean("is_outsourced").notNull().default(false),
    /** A value of the feasibility_decision list; empty until decided. */
    decision: text("decision").notNull().default(""),
    /** When the decision is "not feasible" or "with vendor help": a value of the feasibility_reason list, or "Other" (then reasonNote says why). */
    reason: text("reason").notNull().default(""),
    reasonNote: text("reason_note").notNull().default(""),
    /** DRAFT, CHECKED or APPROVED. */
    status: text("status").notNull().default("DRAFT"),
    amendNo: integer("amend_no").notNull().default(0),
    preparedBy: uuid("prepared_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    preparedByName: text("prepared_by_name").notNull().default(""),
    checkedBy: uuid("checked_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    checkedByName: text("checked_by_name"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    approvedByName: text("approved_by_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("lab_feasibility_lead_uq").on(t.leadId), index("lab_feasibility_status_idx").on(t.status)],
);

export const labFeasibilityRows = pgTable(
  "lab_feasibility_rows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formId: uuid("form_id").notNull().references(() => labFeasibility.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    scopeOfWork: text("scope_of_work").notNull().default(""),
    technicalRequirement: text("technical_requirement").notNull().default(""),
    /** A value of the capability_available list. */
    capabilityAvailable: text("capability_available").notNull().default(""),
    capabilityDetails: text("capability_details").notNull().default(""),
    capabilitySpecification: text("capability_specification").notNull().default(""),
    specialRequirements: text("special_requirements").notNull().default(""),
    /** With "Feasible, with vendor help": this part goes to a vendor (the others are done in the lab). */
    withVendor: boolean("with_vendor").notNull().default(false),
    /** The drawing (any file the upload box takes, STEP, IGES and STL included). */
    drawingFileId: uuid("drawing_file_id").references((): AnyPgColumn => files.id, { onDelete: "set null" }),
  },
  (t) => [index("lab_feasibility_rows_form_idx").on(t.formId)],
);

// ---- B. Job card (Contract Review / Job Card) -----------------------------------------------------------------------------

export const labJobCards = pgTable(
  "lab_job_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "restrict" }),
    cardDate: date("card_date").notNull(),
    testName: text("test_name").notNull().default(""),
    /** The extra material specification of a specialised test: typed fields (the uploads are in lab_job_card_files). */
    materialSpec: jsonb("material_spec").$type<LabMaterialSpecField[]>().notNull().default(sql`'[]'::jsonb`),
    /** The running number part shared by the reports of this job (the letters A, B, C... are added per sample). */
    reportBase: text("report_base"),
    /** DRAFT, CHECKED or APPROVED. */
    status: text("status").notNull().default("DRAFT"),
    amendNo: integer("amend_no").notNull().default(0),
    reworkNo: integer("rework_no").notNull().default(0),
    /** The remarks of the latest rework. */
    reworkRemarks: text("rework_remarks"),
    preparedBy: uuid("prepared_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    preparedByName: text("prepared_by_name").notNull().default(""),
    checkedBy: uuid("checked_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    checkedByName: text("checked_by_name"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    approvedByName: text("approved_by_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("lab_job_cards_project_uq").on(t.projectId), index("lab_job_cards_status_idx").on(t.status)],
);

/** One row of the pre- or post-contract review: the tick, the remark, and a date typed by hand where nothing is linked. */
export const labJobCardRows = pgTable(
  "lab_job_card_rows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cardId: uuid("card_id").notNull().references(() => labJobCards.id, { onDelete: "cascade" }),
    /** testing_requirement_date, feasibility_check, ... (lib/lab/jobcard.ts). */
    rowKey: text("row_key").notNull(),
    /** null: not set by hand (a linked date then ticks it). */
    yes: boolean("yes"),
    remark: text("remark").notNull().default(""),
    manualDate: date("manual_date"),
  },
  (t) => [uniqueIndex("lab_job_card_rows_uq").on(t.cardId, t.rowKey)],
);

export const labJobCardFiles = pgTable(
  "lab_job_card_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cardId: uuid("card_id").notNull().references(() => labJobCards.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull().references((): AnyPgColumn => files.id, { onDelete: "restrict" }),
    label: text("label").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("lab_job_card_files_card_idx").on(t.cardId)],
);

// ---- C. Raw data sheets -------------------------------------------------------------------------------------------------------

export const labSheets = pgTable(
  "lab_sheets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cardId: uuid("card_id").notNull().references(() => labJobCards.id, { onDelete: "restrict" }),
    templateId: uuid("template_id").notNull().references((): AnyPgColumn => labTemplates.id, { onDelete: "restrict" }),
    testName: text("test_name").notNull(),
    /** The template's header fields, and its test-specific fields, by field key. Equipment: a JSON list of facility ids. */
    headerValues: jsonb("header_values").$type<LabFieldValues>().notNull().default(sql`'{}'::jsonb`),
    testValues: jsonb("test_values").$type<LabFieldValues>().notNull().default(sql`'{}'::jsonb`),
    /** DRAFT, CHECKED or APPROVED. */
    status: text("status").notNull().default("DRAFT"),
    amendNo: integer("amend_no").notNull().default(0),
    testedBy: uuid("tested_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    testedByName: text("tested_by_name").notNull().default(""),
    checkedBy: uuid("checked_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    checkedByName: text("checked_by_name"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    approvedByName: text("approved_by_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("lab_sheets_card_idx").on(t.cardId), uniqueIndex("lab_sheets_card_test_uq").on(t.cardId, t.testName)],
);

export const labSheetRows = pgTable(
  "lab_sheet_rows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sheetId: uuid("sheet_id").notNull().references(() => labSheets.id, { onDelete: "cascade" }),
    tableKey: text("table_key").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    values: jsonb("values").$type<LabSheetRowValues>().notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [index("lab_sheet_rows_sheet_idx").on(t.sheetId, t.tableKey)],
);

// ---- D. Test reports ---------------------------------------------------------------------------------------------------------

export const labReports = pgTable(
  "lab_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cardId: uuid("card_id").notNull().references(() => labJobCards.id, { onDelete: "restrict" }),
    deptCode: text("dept_code").references(() => departments.code),
    /** The data sheet the report was made from (optional). */
    sheetId: uuid("sheet_id").references((): AnyPgColumn => labSheets.id, { onDelete: "set null" }),
    /** The full number: base plus the sample letter. Never reused, even when a draft is cancelled. */
    number: text("number").notNull(),
    reportBase: text("report_base").notNull(),
    sampleNo: integer("sample_no").notNull(),
    /** DRAFT, IN_REVIEW, AUTHORISED, ISSUED, AMENDING or CANCELLED. An amendment of an issued report goes AMENDING, IN_REVIEW, AUTHORISED, ISSUED again. */
    status: text("status").notNull().default("DRAFT"),
    amendNo: integer("amend_no").notNull().default(0),
    content: jsonb("content").$type<LabReportContent>().notNull(),
    /**
     * The version the customer holds (Issue #97): the amendment number of the issued version, null until the report is first issued. While an
     * amendment is prepared, reviewed and authorised, this earlier version stays the valid one (it can still be downloaded and sent); when the
     * HOD issues the amendment it moves on and the earlier version is superseded.
     */
    issuedAmendNo: integer("issued_amend_no"),
    /** From Projects, kept when the report is issued so a later change does not rewrite an issued report. */
    inwardNo: text("inward_no"),
    inwardOn: date("inward_on"),
    outwardOn: date("outward_on"),
    testedBy: uuid("tested_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    testedByName: text("tested_by_name").notNull().default(""),
    /** The approval requests: row 9 (review and authorise) and row 8 (an edit after authorisation). */
    reviewRequestId: uuid("review_request_id"),
    editRequestId: uuid("edit_request_id"),
    /** Why the report may be authorised although equipment has no valid calibration date (recorded by the authoriser). */
    calibrationNote: text("calibration_note"),
    calibrationNoteBy: text("calibration_note_by"),
    /** The amendment number the reason was recorded for (0 = the first authorisation), so an amendment needs its own reason. */
    calibrationNoteFor: integer("calibration_note_for"),
    reviewedBy: uuid("reviewed_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    reviewedByName: text("reviewed_by_name"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    authorisedBy: uuid("authorised_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    authorisedByName: text("authorised_by_name"),
    authorisedAt: timestamp("authorised_at", { withTimezone: true }),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    issuedBy: uuid("issued_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    issuedByName: text("issued_by_name"),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** The sample is kept until the retention date; then somebody records that it was disposed of. */
    disposedAt: timestamp("disposed_at", { withTimezone: true }),
    disposedByName: text("disposed_by_name"),
    disposalNote: text("disposal_note"),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [uniqueIndex("lab_reports_number_uq").on(t.number), uniqueIndex("lab_reports_card_sample_uq").on(t.cardId, t.sampleNo), index("lab_reports_status_idx").on(t.status), index("lab_reports_issued_at_idx").on(t.issuedAt)],
);

/** Every version of a report that was authorised, kept for good: "Amendment 1, 2..." shows on the report. */
export const labReportVersions = pgTable(
  "lab_report_versions",
  {
    id: serial("id").primaryKey(),
    reportId: uuid("report_id").notNull().references(() => labReports.id, { onDelete: "cascade" }),
    /** 0 for the report as first authorised, 1 for the one after the first amendment... */
    amendNo: integer("amend_no").notNull(),
    content: jsonb("content").$type<LabReportContent>().notNull(),
    reason: text("reason").notNull().default(""),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** When this version was issued to the customer (Issue #97); empty for a version that was authorised but never issued. */
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    /** When a later amendment was issued in its place: a superseded version is kept, but it is not sent any more. */
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    /** Whether the lab's NABL scope covered the tests on the day this version was issued (Module 11). Empty: the scope was not looked at, and nothing about it is printed. */
    nabl: jsonb("nabl").$type<{ covered: boolean; missing: string[]; certificateNos: string[]; text: string }>(),
  },
  (t) => [index("lab_report_versions_report_idx").on(t.reportId)],
);

/** The emails waiting to go out with a test report. Email is not connected yet: they wait here with a preview and the PDF to download. */
export const labOutbox = pgTable(
  "lab_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reportId: uuid("report_id").notNull().references(() => labReports.id, { onDelete: "cascade" }),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** The version of the report the email goes with (Issue #97). */
    amendNo: integer("amend_no").notNull().default(0),
    /** WAITING, SENT, FAILED or SUPERSEDED (a waiting email of a version that a later amendment replaced: it is not sent). */
    status: text("status").notNull().default("WAITING"),
    error: text("error"),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("lab_outbox_status_idx").on(t.status)],
);

export type LabSettings = typeof labSettings.$inferSelect;
export type LabDeptReportSettings = typeof labDeptReportSettings.$inferSelect;
export type LabForm = typeof labForms.$inferSelect;
export type LabTemplate = typeof labTemplates.$inferSelect;
export type LabTest = typeof labTests.$inferSelect;
export type LabFeasibility = typeof labFeasibility.$inferSelect;
export type LabFeasibilityRow = typeof labFeasibilityRows.$inferSelect;
export type LabJobCard = typeof labJobCards.$inferSelect;
export type LabSheet = typeof labSheets.$inferSelect;
export type LabReport = typeof labReports.$inferSelect;

// ---- Invoicing (Module 7): sales orders, tax invoices, credit and debit notes, payments received ---------------------------------------------
// Money in (Payment Desk is money out). A raised tax invoice also gets its row in the older `invoices` table, in one step, so payments,
// follow-ups and the old ageing keep working on the same table; nothing in the older tables is changed.
type InvoicePartyJson = import("../lib/invoicing/types").InvoiceParty;
type PoHistoryJson = import("../lib/invoicing/types").PoHistoryEntry;
type OutboxAttachmentJson = import("../lib/invoicing/types").OutboxAttachment;

/**
 * Settings > Invoicing: the institute's details that are not already in Settings (PAN, bank, seal and signature pictures), what prints
 * on the documents, GST choices, rounding, copies, and reminders. One row. Every text starts EMPTY: Accounts types the real values.
 */
export const invoiceSettings = pgTable(
  "invoice_settings",
  {
    id: smallint("id").primaryKey().default(1),
    pan: text("pan").notNull().default(""),
    bankAccountName: text("bank_account_name").notNull().default(""),
    bankName: text("bank_name").notNull().default(""),
    bankBranch: text("bank_branch").notNull().default(""),
    bankAccountNo: text("bank_account_no").notNull().default(""),
    bankIfsc: text("bank_ifsc").notNull().default(""),
    logoFileId: uuid("logo_file_id").references(() => files.id, { onDelete: "set null" }),
    sealFileId: uuid("seal_file_id").references(() => files.id, { onDelete: "set null" }),
    signatureFileId: uuid("signature_file_id").references(() => files.id, { onDelete: "set null" }),
    signatoryLabel: text("signatory_label").notNull().default("Authorised Signatory"),
    footerLine: text("footer_line").notNull().default(""),
    /** NONE, NEAREST (to the rupee), UP or DOWN: what is done to the grand total. */
    rounding: text("rounding").notNull().default("NONE"),
    /** Print "Only" after the amount in words. */
    wordsOnly: boolean("words_only").notNull().default(true),
    showPlaceOfSupply: boolean("show_place_of_supply").notNull().default(true),
    showEway: boolean("show_eway").notNull().default(false),
    showTransport: boolean("show_transport").notNull().default(false),
    /** A printable receipt for each payment received (Pratik's answer 6): on unless Accounts switch it off. */
    paymentReceipts: boolean("payment_receipts").notNull().default(true),
    /** The GST tax summary table under the invoice lines (by rate and HSN/SAC): off, because ACDRI's own invoice does not print it. */
    showTaxSummary: boolean("show_tax_summary").notNull().default(false),
    /** The GST rates offered on a line (the default rate is the one in Settings > Quotations). */
    gstRates: jsonb("gst_rates").$type<number[]>().notNull().default(sql`'[0,5,12,18,28]'::jsonb`),
    /** The copies printed, in order: each is one page set labelled at the top right. */
    copies: jsonb("copies").$type<string[]>().notNull().default(sql`'["Original for Recipient","Duplicate for Transporter","Triplicate for Supplier"]'::jsonb`),
    defaultPaymentTerms: text("default_payment_terms").notNull().default(""),
    defaultDeliveryTerms: text("default_delivery_terms").notNull().default(""),
    defaultNotes: text("default_notes").notNull().default(""),
    /** The line about taxes under the totals (quoted rates are without tax; tax is added on top). */
    taxNote: text("tax_note").notNull().default(""),
    declarationText: text("declaration_text").notNull().default(""),
    certificateText: text("certificate_text").notNull().default(""),
    computerGeneratedText: text("computer_generated_text").notNull().default(""),
    remindersOn: boolean("reminders_on").notNull().default(true),
    remindDaysBefore: integer("remind_days_before").notNull().default(3),
    remindEveryDays: integer("remind_every_days").notNull().default(7),
    /** The month (1 to 12) the financial year starts in: 4 = April. Document numbers that start again every financial year restart on its 1st. */
    fyStartMonth: integer("fy_start_month").notNull().default(4),
    /** How the e-invoice details get into an invoice: "manual" (Accounts types them in) until a provider is connected. */
    einvoiceMode: text("einvoice_mode").notNull().default("manual"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("invoice_settings_one_row", sql`${t.id} = 1`),
    check("invoice_settings_rounding_ck", sql`${t.rounding} IN ('NONE', 'NEAREST', 'UP', 'DOWN')`),
    check("invoice_settings_fy_start_month_ck", sql`${t.fyStartMonth} BETWEEN 1 AND 12`),
    check("invoice_settings_einvoice_mode_ck", sql`${t.einvoiceMode} IN ('manual')`),
  ],
);

/** The SAC code of each facility on the rate card (Settings > Quotations facilities), set by Accounts in Settings > Invoicing. */
export const invoiceFacilityCodes = pgTable("invoice_facility_codes", {
  facilityId: uuid("facility_id").primaryKey().references(() => quoteFacilities.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * How each kind of document is numbered: a pattern, a prefix, how the running number counts (institute-wide or each department), when it
 * starts again, and the first number. Pattern, scope and restart are EMPTY until Accounts chooses: nothing is numbered until then.
 * kind: SALES_ORDER, TAX_INVOICE, PROFORMA, CREDIT_NOTE, DEBIT_NOTE.
 */
export const invoiceNumberRules = pgTable(
  "invoice_number_rules",
  {
    kind: text("kind").primaryKey(),
    prefix: text("prefix").notNull().default(""),
    pattern: text("pattern").notNull().default(""),
    scope: text("scope"),
    reset: text("reset"),
    startNo: integer("start_no").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("invoice_number_rules_kind_ck", sql`${t.kind} IN ('SALES_ORDER', 'TAX_INVOICE', 'PROFORMA', 'CREDIT_NOTE', 'DEBIT_NOTE')`), check("invoice_number_rules_start_ck", sql`${t.startNo} >= 1`)],
);

/** The running numbers: one per kind, restart period and department (as the rule chooses). A number is never given twice. */
export const invoiceCounters = pgTable("invoice_counters", {
  key: text("key").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

/** The HSN / SAC list (imported from a sheet or typed): the code, its unit and GST rate, per department. */
export const invoiceTaxCodes = pgTable(
  "invoice_tax_codes",
  {
    id: serial("id").primaryKey(),
    /** The department this item belongs to; empty = any department. */
    deptCode: text("dept_code").notNull().default(""),
    name: text("name").notNull(),
    code: text("code").notNull().default(""),
    uom: text("uom").notNull().default(""),
    /** GST percent; empty until Accounts sets it (the sheet has no rate). */
    gstRate: numeric("gst_rate", { precision: 5, scale: 2 }),
    /** The item number in the sheet it came from, so importing the same sheet again updates instead of doubling. */
    itemNo: text("item_no").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    /** MANUAL or IMPORT. */
    source: text("source").notNull().default("MANUAL"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("invoice_tax_codes_dept_name_uq").on(t.deptCode, t.name), index("invoice_tax_codes_code_idx").on(t.code)],
);

/** A sales order: the customer's order for what a quotation offered, with the PO it came on. Only made from an accepted quotation. */
export const salesOrders = pgTable(
  "sales_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Empty while a draft; given when the order is confirmed. */
    number: text("number"),
    /** DRAFT, CONFIRMED or CANCELLED. A confirmed order is locked; a change is a cancel and a new order. */
    status: text("status").notNull().default("DRAFT"),
    soDate: date("so_date").notNull(),
    quotationId: uuid("quotation_id").notNull().references(() => quotations.id),
    revisionId: uuid("revision_id").references(() => quoteRevisions.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    companyId: uuid("company_id").notNull().references(() => crmCompanies.id),
    deptCode: text("dept_code").notNull().references(() => departments.code),
    billTo: jsonb("bill_to").$type<InvoicePartyJson>().notNull(),
    shipTo: jsonb("ship_to").$type<InvoicePartyJson>().notNull(),
    placeOfSupplyCode: text("place_of_supply_code").notNull().default(""),
    /** CGST_SGST (same state) or IGST (another state). */
    taxMode: text("tax_mode").notNull().default("CGST_SGST"),
    kindAttention: text("kind_attention").notNull().default(""),
    paymentTerms: text("payment_terms").notNull().default(""),
    deliveryTerms: text("delivery_terms").notNull().default(""),
    otherReference: text("other_reference").notNull().default(""),
    dispatchThrough: text("dispatch_through").notNull().default(""),
    destination: text("destination").notNull().default(""),
    /** The institute's own reference (the quotation number), printed as the narration. */
    narration: text("narration").notNull().default(""),
    /** The customer's purchase order. A row in purchase_orders is made only when number, date and amount are all given. */
    poNumber: text("po_number").notNull().default(""),
    poDate: date("po_date"),
    poAmount: money("po_amount"),
    poFileId: uuid("po_file_id").references(() => files.id, { onDelete: "set null" }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, { onDelete: "set null" }),
    poHistory: jsonb("po_history").$type<PoHistoryJson[]>().notNull().default(sql`'[]'::jsonb`),
    subtotal: money("subtotal").notNull().default("0"),
    discountTotal: money("discount_total").notNull().default("0"),
    taxableTotal: money("taxable_total").notNull().default("0"),
    cgst: money("cgst").notNull().default("0"),
    sgst: money("sgst").notNull().default("0"),
    igst: money("igst").notNull().default("0"),
    roundOff: money("round_off").notNull().default("0"),
    grandTotal: money("grand_total").notNull().default("0"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedBy: uuid("confirmed_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelRequestId: uuid("cancel_request_id"),
    /** Confirmed past the PO amount by someone with invoicing.override: why, who and when. */
    overrideReason: text("override_reason"),
    overrideBy: uuid("override_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    overrideAt: timestamp("override_at", { withTimezone: true }),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("sales_orders_number_uq").on(t.number),
    index("sales_orders_quotation_idx").on(t.quotationId),
    index("sales_orders_company_idx").on(t.companyId),
    check("sales_orders_status_ck", sql`${t.status} IN ('DRAFT', 'CONFIRMED', 'CANCELLED')`),
    check("sales_orders_tax_mode_ck", sql`${t.taxMode} IN ('CGST_SGST', 'IGST')`),
  ],
);

export const salesOrderLines = pgTable(
  "sales_order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    salesOrderId: uuid("sales_order_id").notNull().references(() => salesOrders.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    description: text("description").notNull(),
    hsnSac: text("hsn_sac").notNull().default(""),
    /** The date the work is due; starts as the sales order date and can be changed per line. */
    dueOn: date("due_on").notNull(),
    qty: numeric("qty", { precision: 12, scale: 3 }).notNull(),
    uom: text("uom").notNull().default(""),
    unitPrice: money("unit_price").notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    gstPct: numeric("gst_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    taxable: money("taxable").notNull(),
    tax: money("tax").notNull(),
    total: money("total").notNull(),
  },
  (t) => [uniqueIndex("sales_order_lines_order_line_uq").on(t.salesOrderId, t.lineNo)],
);

/**
 * Proforma invoices, tax invoices, credit notes and debit notes: one table, told apart by `kind`. A tax invoice is raised (numbered and
 * locked) in the same step that makes its row in `invoices` (invoice_id). A raised document is never changed or deleted: a change is a
 * cancel with a reason and a new document (replaces_id), and the old number stays.
 */
export const invoiceDocs = pgTable(
  "invoice_docs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** TAX, PROFORMA, CREDIT or DEBIT. */
    kind: text("kind").notNull(),
    /** Empty while a draft; given when raised. */
    number: text("number"),
    /** DRAFT, RAISED or CANCELLED. */
    status: text("status").notNull().default("DRAFT"),
    docDate: date("doc_date").notNull(),
    salesOrderId: uuid("sales_order_id").references(() => salesOrders.id, { onDelete: "set null" }),
    quotationId: uuid("quotation_id").references(() => quotations.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    companyId: uuid("company_id").notNull().references(() => crmCompanies.id),
    customerId: uuid("customer_id").references(() => customers.id),
    deptCode: text("dept_code").notNull().references(() => departments.code),
    billTo: jsonb("bill_to").$type<InvoicePartyJson>().notNull(),
    shipTo: jsonb("ship_to").$type<InvoicePartyJson>().notNull(),
    placeOfSupplyCode: text("place_of_supply_code").notNull().default(""),
    taxMode: text("tax_mode").notNull().default("CGST_SGST"),
    /** The buyer has no GST registration: printed as "Unregistered buyer", no IRN. */
    unregisteredBuyer: boolean("unregistered_buyer").notNull().default(false),
    kindAttention: text("kind_attention").notNull().default(""),
    buyerRef: text("buyer_ref").notNull().default(""),
    buyerRefDate: date("buyer_ref_date"),
    internalRef: text("internal_ref").notNull().default(""),
    internalRefDate: date("internal_ref_date"),
    paymentTerms: text("payment_terms").notNull().default(""),
    deliveryTerms: text("delivery_terms").notNull().default(""),
    notes: text("notes").notNull().default(""),
    creditDays: integer("credit_days").notNull().default(0),
    dueDate: date("due_date"),
    subtotal: money("subtotal").notNull().default("0"),
    discountTotal: money("discount_total").notNull().default("0"),
    taxableTotal: money("taxable_total").notNull().default("0"),
    cgst: money("cgst").notNull().default("0"),
    sgst: money("sgst").notNull().default("0"),
    igst: money("igst").notNull().default("0"),
    roundOff: money("round_off").notNull().default("0"),
    grandTotal: money("grand_total").notNull().default("0"),
    /** The older invoices row of a raised tax invoice (payments and follow-ups attach to it). */
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
    /** A credit or debit note points at the tax invoice it changes. */
    refDocId: uuid("ref_doc_id").references((): AnyPgColumn => invoiceDocs.id, { onDelete: "set null" }),
    /** The cancelled document this one replaces. */
    replacesId: uuid("replaces_id").references((): AnyPgColumn => invoiceDocs.id, { onDelete: "set null" }),
    /** A tax invoice made from a proforma invoice points back at it. */
    proformaId: uuid("proforma_id").references((): AnyPgColumn => invoiceDocs.id, { onDelete: "set null" }),
    // E-invoice details, typed in by Accounts after raising (no outside connection yet).
    irn: text("irn"),
    ackNo: text("ack_no"),
    ackAt: timestamp("ack_at", { withTimezone: true }),
    signedQr: text("signed_qr"),
    ewayNo: text("eway_no"),
    ewayAt: timestamp("eway_at", { withTimezone: true }),
    transportMode: text("transport_mode"),
    einvoiceBy: uuid("einvoice_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    einvoiceAt: timestamp("einvoice_at", { withTimezone: true }),
    raisedAt: timestamp("raised_at", { withTimezone: true }),
    raisedBy: uuid("raised_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelRequestId: uuid("cancel_request_id"),
    /** Raised past the PO balance (an invoice) or past the invoice (a credit note) by someone with invoicing.override: why, who and when. */
    overrideReason: text("override_reason"),
    overrideBy: uuid("override_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    overrideAt: timestamp("override_at", { withTimezone: true }),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("invoice_docs_kind_number_uq").on(t.kind, t.number),
    index("invoice_docs_company_idx").on(t.companyId),
    index("invoice_docs_sales_order_idx").on(t.salesOrderId),
    index("invoice_docs_status_idx").on(t.status),
    index("invoice_docs_ref_idx").on(t.refDocId),
    check("invoice_docs_kind_ck", sql`${t.kind} IN ('TAX', 'PROFORMA', 'CREDIT', 'DEBIT')`),
    check("invoice_docs_status_ck", sql`${t.status} IN ('DRAFT', 'RAISED', 'CANCELLED')`),
    check("invoice_docs_tax_mode_ck", sql`${t.taxMode} IN ('CGST_SGST', 'IGST')`),
  ],
);

export const invoiceDocLines = pgTable(
  "invoice_doc_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docId: uuid("doc_id").notNull().references(() => invoiceDocs.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull(),
    /** The sales order line this bills (partial invoices add up against it). */
    salesOrderLineId: uuid("sales_order_line_id").references(() => salesOrderLines.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    hsnSac: text("hsn_sac").notNull().default(""),
    uom: text("uom").notNull().default(""),
    qty: numeric("qty", { precision: 12, scale: 3 }).notNull(),
    unitPrice: money("unit_price").notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    gstPct: numeric("gst_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    taxable: money("taxable").notNull(),
    tax: money("tax").notNull(),
    total: money("total").notNull(),
  },
  (t) => [uniqueIndex("invoice_doc_lines_doc_line_uq").on(t.docId, t.lineNo), index("invoice_doc_lines_so_line_idx").on(t.salesOrderLineId)],
);

/** The emails waiting to go out with an invoice and its test reports. Email is not connected yet: they wait here with a preview and the PDFs to download. */
export const invoiceOutbox = pgTable(
  "invoice_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    docId: uuid("doc_id").notNull().references(() => invoiceDocs.id, { onDelete: "cascade" }),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    attachments: jsonb("attachments").$type<OutboxAttachmentJson[]>().notNull().default(sql`'[]'::jsonb`),
    /** WAITING, SENT or FAILED. */
    status: text("status").notNull().default("WAITING"),
    error: text("error"),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("invoice_outbox_status_idx").on(t.status)],
);

/**
 * A payment received that was taken out because it was entered wrongly: a full copy of the row as it was, with why, who and when. The row
 * itself is deleted from payments, so balances, ageing and TDS never count it; this keeps the record (it is never changed or deleted).
 */
export const invoicePaymentVoids = pgTable(
  "invoice_payment_voids",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The id the payments row had. */
    paymentId: uuid("payment_id").notNull(),
    docId: uuid("doc_id").notNull().references(() => invoiceDocs.id, { onDelete: "cascade" }),
    amount: money("amount").notNull(),
    tdsAmount: money("tds_amount").notNull().default("0"),
    tdsSection: text("tds_section"),
    tdsCertificate: text("tds_certificate"),
    paidOn: date("paid_on").notNull(),
    mode: text("mode").notNull(),
    reference: text("reference"),
    notes: text("notes"),
    /** When the payment was first entered. */
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    reason: text("reason").notNull(),
    voidedBy: uuid("voided_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    voidedAt: timestamp("voided_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("invoice_payment_voids_doc_idx").on(t.docId)],
);

/** Which due-date reminders went out for which invoice and day, so one is never sent twice. kind: BEFORE_DUE or OVERDUE. */
export const invoiceReminders = pgTable(
  "invoice_reminders",
  {
    id: serial("id").primaryKey(),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    sentOn: date("sent_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("invoice_reminders_once_uq").on(t.invoiceId, t.kind, t.sentOn), check("invoice_reminders_kind_ck", sql`${t.kind} IN ('BEFORE_DUE', 'OVERDUE')`)],
);

export type InvoiceSettings = typeof invoiceSettings.$inferSelect;
export type InvoiceNumberRule = typeof invoiceNumberRules.$inferSelect;
export type InvoiceTaxCode = typeof invoiceTaxCodes.$inferSelect;
export type SalesOrder = typeof salesOrders.$inferSelect;
export type SalesOrderLine = typeof salesOrderLines.$inferSelect;
export type InvoiceDoc = typeof invoiceDocs.$inferSelect;
export type InvoiceDocLine = typeof invoiceDocLines.$inferSelect;
export type InvoiceOutboxRow = typeof invoiceOutbox.$inferSelect;

// ---------------------------------------------------------------------------
// Module 9: Maintenance and calibration (equipment register, calibration, requests, downtime, preventive schedules, AMCs)
// ---------------------------------------------------------------------------

/** Settings > Maintenance: one row. Everything ACDRI has not decided is empty, or a plain starting value Settings shows and changes. */
export const mntSettings = pgTable(
  "mnt_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** How an equipment ID is written, e.g. "XX/MC/{seq2}" ({seq2} to {seq4}: the next number). Empty: an ID is typed as it is. */
    equipmentIdPattern: text("equipment_id_pattern").notNull().default(""),
    /** The start of a request number, e.g. MR gives MR-0001. */
    requestPrefix: text("request_prefix").notNull().default("MR"),
    /** Months between calibrations when a machine has no interval of its own. */
    defaultIntervalMonths: integer("default_interval_months").notNull().default(12),
    /** "Due soon" starts this many days before the calibration due date. */
    calibrationLeadDays: integer("calibration_lead_days").notNull().default(30),
    /** An AMC is "ending soon" this many days before its end date. */
    amcLeadDays: integer("amc_lead_days").notNull().default(30),
    /** A preventive maintenance task is reminded this many days before it is due. */
    pmLeadDays: integer("pm_lead_days").notNull().default(7),
    /** WARN (a warning and a reason: the starting setting), OFF (Lab work only shows its own warning) or BLOCK (refuse an out-of-calibration machine). Read by Lab work only while Maintenance is on. */
    hardBlockPolicy: text("hard_block_policy").notNull().default("WARN"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("mnt_settings_one_row", sql`${t.id} = 1`), check("mnt_settings_policy_check", sql`${t.hardBlockPolicy} in ('OFF', 'WARN', 'BLOCK')`)],
);

/** Running numbers (request numbers, the next equipment ID): never go backwards. */
export const mntCounters = pgTable("mnt_counters", {
  key: text("key").primaryKey(),
  lastSeq: integer("last_seq").notNull().default(0),
});

/** The equipment register: one row per machine. Retired machines stay (their history and certificates are kept). */
export const mntEquipment = pgTable(
  "mnt_equipment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The machine's own ID as printed on reports (unique, ignoring capital letters). */
    equipmentId: text("equipment_id").notNull(),
    name: text("name").notNull(),
    deptCode: text("dept_code").notNull().references(() => departments.code),
    makeModel: text("make_model").notNull().default(""),
    serialNo: text("serial_no").notNull().default(""),
    location: text("location").notNull().default(""),
    /** IN_SERVICE, UNDER_MAINTENANCE, OUT_OF_CALIBRATION or RETIRED. */
    status: text("status").notNull().default("IN_SERVICE"),
    purchaseDate: date("purchase_date"),
    /** The rate-card facility this machine provides (Settings > Quotations). The hourly rate is never copied: it stays there. */
    facilityId: uuid("facility_id").references(() => quoteFacilities.id, { onDelete: "set null" }),
    notes: text("notes").notNull().default(""),
    photoFileId: uuid("photo_file_id").references(() => files.id, { onDelete: "set null" }),
    /** A machine that is never calibrated is not shown as due or overdue. */
    needsCalibration: boolean("needs_calibration").notNull().default(true),
    /** Months between calibrations; empty: the Settings default. */
    intervalMonths: integer("interval_months"),
    /** Kept in step with the calibration history: the latest calibration that has not been voided. */
    lastCalibratedOn: date("last_calibrated_on"),
    /** The date the calibration is due: the latest calibration's, or one typed by hand (due_manual, with its reason). */
    nextDueOn: date("next_due_on"),
    dueManual: boolean("due_manual").notNull().default(false),
    dueReason: text("due_reason"),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    retiredReason: text("retired_reason"),
    retiredByName: text("retired_by_name"),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("mnt_equipment_id_uq").on(sql`lower(${t.equipmentId})`),
    uniqueIndex("mnt_equipment_facility_uq").on(t.facilityId).where(sql`${t.facilityId} is not null and ${t.status} <> 'RETIRED'`),
    index("mnt_equipment_dept_idx").on(t.deptCode),
    index("mnt_equipment_due_idx").on(t.nextDueOn),
    check("mnt_equipment_status_check", sql`${t.status} in ('IN_SERVICE', 'UNDER_MAINTENANCE', 'OUT_OF_CALIBRATION', 'RETIRED')`),
    check("mnt_equipment_interval_check", sql`${t.intervalMonths} is null or (${t.intervalMonths} >= 1 and ${t.intervalMonths} <= 120)`),
  ],
);

/** One calibration of a machine. Never changed or deleted: a wrong entry is voided with a reason. */
export const mntCalibrations = pgTable(
  "mnt_calibrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    equipmentId: uuid("equipment_id").notNull().references(() => mntEquipment.id, { onDelete: "restrict" }),
    calibratedOn: date("calibrated_on").notNull(),
    /** What this calibration made due: calibrated_on plus the interval, or a date typed from the certificate (due_manual, with due_reason). */
    nextDueOn: date("next_due_on").notNull(),
    intervalMonths: integer("interval_months").notNull(),
    dueManual: boolean("due_manual").notNull().default(false),
    dueReason: text("due_reason"),
    agencyVendorId: uuid("agency_vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    /** The agency's name as typed or as it was when picked from the vendor list. */
    agencyName: text("agency_name").notNull().default(""),
    certificateNo: text("certificate_no").notNull().default(""),
    nablRef: text("nabl_ref").notNull().default(""),
    certificateFileId: uuid("certificate_file_id").references(() => files.id, { onDelete: "set null" }),
    notes: text("notes").notNull().default(""),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    voidedByName: text("voided_by_name"),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("mnt_calibrations_equipment_idx").on(t.equipmentId, t.calibratedOn),
    check("mnt_calibrations_due_check", sql`${t.nextDueOn} >= ${t.calibratedOn}`),
    check("mnt_calibrations_void_check", sql`(${t.voidedAt} is null) = (${t.voidReason} is null)`),
  ],
);

/** A repeating preventive task of a machine ("every 3 months"). When it falls due a request is made for it. */
export const mntPmSchedules = pgTable(
  "mnt_pm_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    equipmentId: uuid("equipment_id").notNull().references(() => mntEquipment.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    everyN: integer("every_n").notNull(),
    /** DAYS or MONTHS. */
    unit: text("unit").notNull().default("MONTHS"),
    nextDueOn: date("next_due_on").notNull(),
    lastDoneOn: date("last_done_on"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index("mnt_pm_schedules_equipment_idx").on(t.equipmentId),
    check("mnt_pm_schedules_every_check", sql`${t.everyN} >= 1 and ${t.everyN} <= 999`),
    check("mnt_pm_schedules_unit_check", sql`${t.unit} in ('DAYS', 'MONTHS')`),
  ],
);

/** A maintenance, breakdown or preventive request for a machine, with the action taken. */
export const mntRequests = pgTable(
  "mnt_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requestNo: text("request_no").notNull(),
    equipmentId: uuid("equipment_id").notNull().references(() => mntEquipment.id, { onDelete: "restrict" }),
    /** The machine's department when the request was raised. */
    deptCode: text("dept_code").notNull().references(() => departments.code),
    /** BREAKDOWN, MAINTENANCE or PREVENTIVE. */
    kind: text("kind").notNull().default("BREAKDOWN"),
    problem: text("problem").notNull(),
    /** LOW, NORMAL or URGENT. */
    urgency: text("urgency").notNull().default("NORMAL"),
    noticedAt: timestamp("noticed_at", { withTimezone: true }).notNull().defaultNow(),
    /** The machine cannot be used until it is fixed: a downtime period opens with the request. */
    machineDown: boolean("machine_down").notNull().default(false),
    /** OPEN, IN_PROGRESS, DONE or CANCELLED. */
    status: text("status").notNull().default("OPEN"),
    raisedBy: uuid("raised_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    raisedByName: text("raised_by_name").notNull().default(""),
    assignedTo: uuid("assigned_to").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    assignedToName: text("assigned_to_name"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    actionTaken: text("action_taken").notNull().default(""),
    partsUsed: text("parts_used").notNull().default(""),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    vendorName: text("vendor_name").notNull().default(""),
    fixedAt: timestamp("fixed_at", { withTimezone: true }),
    closedByName: text("closed_by_name"),
    cancelReason: text("cancel_reason"),
    pmScheduleId: uuid("pm_schedule_id").references(() => mntPmSchedules.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("mnt_requests_no_uq").on(t.requestNo),
    index("mnt_requests_status_idx").on(t.status),
    index("mnt_requests_equipment_idx").on(t.equipmentId),
    check("mnt_requests_kind_check", sql`${t.kind} in ('BREAKDOWN', 'MAINTENANCE', 'PREVENTIVE')`),
    check("mnt_requests_urgency_check", sql`${t.urgency} in ('LOW', 'NORMAL', 'URGENT')`),
    check("mnt_requests_status_check", sql`${t.status} in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')`),
  ],
);

/** Out-of-service time of a machine: a planned maintenance range, or a breakdown (ends_at empty until it is back). */
export const mntDowntime = pgTable(
  "mnt_downtime",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    equipmentId: uuid("equipment_id").notNull().references(() => mntEquipment.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    reason: text("reason").notNull(),
    requestId: uuid("request_id").references(() => mntRequests.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    endedByName: text("ended_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mnt_downtime_equipment_idx").on(t.equipmentId, t.startsAt), check("mnt_downtime_range_check", sql`${t.endsAt} is null or ${t.endsAt} >= ${t.startsAt}`)],
);

/** An annual maintenance contract with a vendor, for one or more machines. */
export const mntAmcs = pgTable(
  "mnt_amcs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractNo: text("contract_no").notNull().default(""),
    vendorId: uuid("vendor_id").notNull().references(() => vendors.id, { onDelete: "restrict" }),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    /** MONTHLY, QUARTERLY, HALF_YEARLY, YEARLY or ON_CALL. */
    frequency: text("frequency").notNull().default("QUARTERLY"),
    location: text("location").notNull().default(""),
    amount: money("amount"),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    notes: text("notes").notNull().default(""),
    /** ACTIVE or CANCELLED. */
    status: text("status").notNull().default("ACTIVE"),
    cancelReason: text("cancel_reason"),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("mnt_amcs_ends_idx").on(t.endsOn),
    check("mnt_amcs_range_check", sql`${t.endsOn} >= ${t.startsOn}`),
    check("mnt_amcs_frequency_check", sql`${t.frequency} in ('MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'ON_CALL')`),
    check("mnt_amcs_status_check", sql`${t.status} in ('ACTIVE', 'CANCELLED')`),
  ],
);

/** The machines an AMC covers (its departments follow from them). */
export const mntAmcMachines = pgTable(
  "mnt_amc_machines",
  {
    amcId: uuid("amc_id").notNull().references(() => mntAmcs.id, { onDelete: "cascade" }),
    equipmentId: uuid("equipment_id").notNull().references(() => mntEquipment.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.amcId, t.equipmentId] }), index("mnt_amc_machines_equipment_idx").on(t.equipmentId)],
);

/** A visit the AMC vendor made, with what was done and the visit report. */
export const mntAmcVisits = pgTable(
  "mnt_amc_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    amcId: uuid("amc_id").notNull().references(() => mntAmcs.id, { onDelete: "restrict" }),
    visitedOn: date("visited_on").notNull(),
    done: text("done").notNull(),
    reportFileId: uuid("report_file_id").references(() => files.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mnt_amc_visits_amc_idx").on(t.amcId, t.visitedOn)],
);

/** History of machines, calibrations, requests and AMCs: who did what and when, with the reason where one was asked for. */
export const mntHistory = pgTable(
  "mnt_history",
  {
    id: serial("id").primaryKey(),
    /** equipment, calibration, request, amc or settings. */
    entityKind: text("entity_kind").notNull(),
    entityId: uuid("entity_id").notNull(),
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    reason: text("reason"),
    byUserId: uuid("by_user_id").references((): AnyPgColumn => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mnt_history_entity_idx").on(t.entityKind, t.entityId)],
);

export type MntSettings = typeof mntSettings.$inferSelect;
export type MntEquipment = typeof mntEquipment.$inferSelect;
export type MntCalibration = typeof mntCalibrations.$inferSelect;
export type MntRequest = typeof mntRequests.$inferSelect;
export type MntDowntime = typeof mntDowntime.$inferSelect;
export type MntPmSchedule = typeof mntPmSchedules.$inferSelect;
export type MntAmc = typeof mntAmcs.$inferSelect;
export type MntAmcVisit = typeof mntAmcVisits.$inferSelect;
