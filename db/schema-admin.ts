import { bigint, boolean, check, date, index, integer, numeric, pgTable, serial, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUsers, crmCompanies, departments, files, flowRequests, invoiceDocs, vendors } from "./schema";
import { paRequests } from "./schema-payadv";

/**
 * ERPOne Module 10, part 1: Admin. Every table here is prefixed adm_. This file starts with the module's settings; the tenants, spaces, agreements,
 * rates, expenses, bills and maintenance requests are added by later stages, each with its own file in db/manual.
 */

/** Settings > Admin: one row. */
export const admSettings = pgTable(
  "adm_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** The first reminder that an agreement is about to end, this many days before its end (the Admin department is told). */
    expiryReminderFirstDays: integer("expiry_reminder_first_days").notNull().default(60),
    /** The second, closer reminder: always fewer days before the end than the first. */
    expiryReminderSecondDays: integer("expiry_reminder_second_days").notNull().default(30),
    /** The yearly rise in rent, in percent: empty until Admin fills it in (stage A2 uses it for the revised periods). */
    annualEscalationPct: numeric("annual_escalation_pct", { precision: 5, scale: 2 }),
    /** Rent bills (stage A3): the department the bills are made under, which decides their number series. Empty until chosen. */
    billDeptCode: text("bill_dept_code").references(() => departments.code, { onDelete: "set null" }),
    /** The state the rented property is in = the place of supply of a rent bill (the two-digit GST state code). Empty until chosen. */
    billPlaceOfSupply: text("bill_place_of_supply"),
    /** The HSN / SAC code and the GST rate of the rent line and of the electricity line. Empty until Accounts says. */
    rentHsnSac: text("rent_hsn_sac").notNull().default(""),
    rentGstPct: numeric("rent_gst_pct", { precision: 5, scale: 2 }),
    electricityHsnSac: text("electricity_hsn_sac").notNull().default(""),
    electricityGstPct: numeric("electricity_gst_pct", { precision: 5, scale: 2 }),
    /** The days a tenant has to pay a bill; empty = the usual days of Settings > Invoicing. */
    billCreditDays: integer("bill_credit_days"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_settings_one_row", sql`${t.id} = 1`),
    check(
      "adm_settings_bill_check",
      sql`(${t.rentGstPct} is null or (${t.rentGstPct} >= 0 and ${t.rentGstPct} <= 100)) and (${t.electricityGstPct} is null or (${t.electricityGstPct} >= 0 and ${t.electricityGstPct} <= 100)) and (${t.billCreditDays} is null or (${t.billCreditDays} >= 0 and ${t.billCreditDays} <= 365))`,
    ),
    check("adm_settings_escalation_check", sql`${t.annualEscalationPct} is null or (${t.annualEscalationPct} >= 0 and ${t.annualEscalationPct} <= 100)`),
    check(
      "adm_settings_reminder_days_check",
      sql`${t.expiryReminderFirstDays} between 1 and 365 and ${t.expiryReminderSecondDays} between 1 and 365 and ${t.expiryReminderSecondDays} < ${t.expiryReminderFirstDays}`,
    ),
  ],
);

/** A rentable space (a shop, a hall, an office room): the Admin department's own list. Never deleted: a space that is no longer let is made inactive. */
export const admSpaces = pgTable(
  "adm_spaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    areaSqFt: numeric("area_sq_ft", { precision: 10, scale: 2 }),
    location: text("location").notNull().default(""),
    notes: text("notes").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("adm_spaces_name_key").on(t.name)],
);

/** Someone who rents a space: the company's details, typed. Never deleted: a tenant who left is marked Ended, with every agreement and note kept. */
export const admTenants = pgTable(
  "adm_tenants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    contactName: text("contact_name").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    pan: text("pan").notNull().default(""),
    gstin: text("gstin").notNull().default(""),
    address: text("address").notNull().default(""),
    /** ACTIVE or ENDED. */
    status: text("status").notNull().default("ACTIVE"),
    /** The company in the shared company list that bills and payments are made out to (stage A3): made from this tenant with its first rent bill, or an existing one a person linked. */
    companyId: uuid("company_id").references(() => crmCompanies.id, { onDelete: "set null" }),
    /** true when the company was made from this tenant (it is then left out of the CRM's counts and enquiry pickers); false for an existing company that was linked. */
    companyMade: boolean("company_made").notNull().default(false),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("adm_tenants_status_check", sql`${t.status} in ('ACTIVE', 'ENDED')`), index("adm_tenants_status_idx").on(t.status), index("adm_tenants_company_idx").on(t.companyId)],
);

/** One agreement: a tenant has a space for a stretch of time. Every rent period of it is kept in adm_agreement_periods. */
export const admAgreements = pgTable(
  "adm_agreements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => admTenants.id, { onDelete: "restrict" }),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => admSpaces.id, { onDelete: "restrict" }),
    agreementNo: text("agreement_no").notNull().default(""),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    areaSqFt: numeric("area_sq_ft", { precision: 10, scale: 2 }),
    /** ACTIVE, or ENDED when it was ended before its date (with a reason). A past end date alone does not change the status. */
    status: text("status").notNull().default("ACTIVE"),
    endedOn: date("ended_on"),
    endReason: text("end_reason"),
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    notes: text("notes").notNull().default(""),
    /** When the first and the second "about to end" reminder went out (the job sends each once). */
    reminderFirstAt: timestamp("reminder_first_at", { withTimezone: true }),
    reminderSecondAt: timestamp("reminder_second_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_agreements_range_check", sql`${t.endsOn} >= ${t.startsOn}`),
    check("adm_agreements_status_check", sql`${t.status} in ('ACTIVE', 'ENDED')`),
    index("adm_agreements_tenant_idx").on(t.tenantId),
    index("adm_agreements_space_idx").on(t.spaceId),
    index("adm_agreements_ends_idx").on(t.endsOn),
  ],
);

/** The rent of an agreement for a stretch of its time, in whole paise a month. A revised rate is a new row, never an overwrite. */
export const admAgreementPeriods = pgTable(
  "adm_agreement_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agreementId: uuid("agreement_id")
      .notNull()
      .references(() => admAgreements.id, { onDelete: "cascade" }),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    monthlyRentPaise: bigint("monthly_rent_paise", { mode: "number" }).notNull(),
    reason: text("reason").notNull().default(""),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_agreement_periods_range_check", sql`${t.toDate} >= ${t.fromDate}`),
    check("adm_agreement_periods_rent_check", sql`${t.monthlyRentPaise} > 0`),
    index("adm_agreement_periods_agreement_idx").on(t.agreementId, t.fromDate),
  ],
);

/** What Admin noted about a tenant (the feedback on their stay), with the date and who wrote it. */
export const admTenantNotes = pgTable(
  "adm_tenant_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => admTenants.id, { onDelete: "cascade" }),
    note: text("note").notNull(),
    byUserId: uuid("by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("adm_tenant_notes_tenant_idx").on(t.tenantId, t.createdAt)],
);

/** What was done to a space, a tenant or an agreement, by whom and when (the History panels read this). */
export const admHistory = pgTable(
  "adm_history",
  {
    id: serial("id").primaryKey(),
    /** space, tenant, agreement or settings. */
    entityKind: text("entity_kind").notNull(),
    entityId: uuid("entity_id").notNull(),
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    reason: text("reason"),
    byUserId: uuid("by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** A file kept with the entry: the old bill of an expense or a vendor bill when a change replaced or removed it (Issues #189, #190). */
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
  },
  (t) => [index("adm_history_entity_idx").on(t.entityKind, t.entityId)],
);

/**
 * The electricity arrangement of an agreement for a stretch of its time: a fixed amount a month, or the units read on the tenant's meter times a price per
 * unit. Like a rent period it is kept, never overwritten: a change (asked for and approved, stage A2) cuts the last term and starts a new one.
 */
export const admElectricityTerms = pgTable(
  "adm_electricity_terms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agreementId: uuid("agreement_id")
      .notNull()
      .references(() => admAgreements.id, { onDelete: "cascade" }),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    /** FIXED (a fixed amount a month) or METER (units read times the price per unit). */
    mode: text("mode").notNull(),
    fixedMonthlyPaise: bigint("fixed_monthly_paise", { mode: "number" }),
    /** The price of one unit, in paise with two decimals (a rate of 9.375 rupees is 937.50). */
    unitRatePaise: numeric("unit_rate_paise", { precision: 14, scale: 2 }),
    reason: text("reason").notNull().default(""),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_electricity_terms_range_check", sql`${t.toDate} >= ${t.fromDate}`),
    check(
      "adm_electricity_terms_mode_check",
      sql`(${t.mode} = 'FIXED' and ${t.fixedMonthlyPaise} is not null and ${t.fixedMonthlyPaise} > 0 and ${t.unitRatePaise} is null) or (${t.mode} = 'METER' and ${t.unitRatePaise} is not null and ${t.unitRatePaise} > 0 and ${t.fixedMonthlyPaise} is null)`,
    ),
    index("adm_electricity_terms_agreement_idx").on(t.agreementId, t.fromDate),
  ],
);

/** What a tenant's meter showed on a day. The units used are the difference from the reading before; a wrong reading is corrected (with a reason in History), never deleted. */
export const admMeterReadings = pgTable(
  "adm_meter_readings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agreementId: uuid("agreement_id")
      .notNull()
      .references(() => admAgreements.id, { onDelete: "restrict" }),
    readOn: date("read_on").notNull(),
    reading: numeric("reading", { precision: 14, scale: 2 }).notNull(),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("adm_meter_readings_reading_check", sql`${t.reading} >= 0`), uniqueIndex("adm_meter_readings_day_key").on(t.agreementId, t.readOn)],
);

/**
 * A request to change a rent or an electricity rate. It goes through the approval table's row 21 (asked by Admin, first approved by the HR and Admin
 * head, then by the MD); only when it is approved does it become a new rent period or electricity term. The narration says why.
 */
export const admRateRequests = pgTable(
  "adm_rate_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agreementId: uuid("agreement_id")
      .notNull()
      .references(() => admAgreements.id, { onDelete: "restrict" }),
    /** RENT or ELECTRICITY. */
    kind: text("kind").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    newRentPaise: bigint("new_rent_paise", { mode: "number" }),
    newMode: text("new_mode"),
    newFixedMonthlyPaise: bigint("new_fixed_monthly_paise", { mode: "number" }),
    newUnitRatePaise: numeric("new_unit_rate_paise", { precision: 14, scale: 2 }),
    narration: text("narration").notNull(),
    /** WAITING, APPROVED, REJECTED or CANCELLED (withdrawn). */
    status: text("status").notNull().default("WAITING"),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    requestedBy: uuid("requested_by").references(() => appUsers.id, { onDelete: "set null" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    check("adm_rate_requests_status_check", sql`${t.status} in ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED')`),
    check(
      "adm_rate_requests_kind_check",
      sql`(${t.kind} = 'RENT' and ${t.newRentPaise} is not null and ${t.newRentPaise} > 0 and ${t.newMode} is null and ${t.newFixedMonthlyPaise} is null and ${t.newUnitRatePaise} is null) or (${t.kind} = 'ELECTRICITY' and ${t.newRentPaise} is null and ((${t.newMode} = 'FIXED' and ${t.newFixedMonthlyPaise} is not null and ${t.newFixedMonthlyPaise} > 0 and ${t.newUnitRatePaise} is null) or (${t.newMode} = 'METER' and ${t.newUnitRatePaise} is not null and ${t.newUnitRatePaise} > 0 and ${t.newFixedMonthlyPaise} is null)))`,
    ),
    index("adm_rate_requests_agreement_idx").on(t.agreementId, t.status),
    index("adm_rate_requests_flow_idx").on(t.flowRequestId),
  ],
);

/**
 * The monthly rent bill of an agreement: one draft invoice (made in Invoicing without a quotation, stage A3) for each agreement and month. The draft itself
 * is an invoice document; this row says which month it is for. A discarded draft takes its row with it, so the month can be billed again; a cancelled
 * invoice leaves its row until a new draft takes its place.
 */
export const admRentBills = pgTable(
  "adm_rent_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agreementId: uuid("agreement_id")
      .notNull()
      .references(() => admAgreements.id, { onDelete: "restrict" }),
    /** The first day of the month billed. */
    month: date("month").notNull(),
    docId: uuid("doc_id")
      .notNull()
      .references(() => invoiceDocs.id, { onDelete: "cascade" }),
    rentPaise: bigint("rent_paise", { mode: "number" }).notNull().default(0),
    electricityPaise: bigint("electricity_paise", { mode: "number" }).notNull().default(0),
    /** The month has no usable meter reading: the draft has no electricity line yet and cannot be raised until it is filled in or left out with a reason. */
    electricityPending: boolean("electricity_pending").notNull().default(false),
    /** What the person should look at on the draft (a rent that starts or ends or changes in the month, a reading that was missing). */
    notes: text("notes").notNull().default(""),
    /** The meter readings the electricity line runs from and to (and the days they were read); empty when the bill has no meter electricity. A RAISED bill's readings decide where the next bill starts (Issue #165). */
    meterFromReading: numeric("meter_from_reading", { precision: 14, scale: 2 }),
    meterFromOn: date("meter_from_on"),
    meterToReading: numeric("meter_to_reading", { precision: 14, scale: 2 }),
    meterToOn: date("meter_to_on"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_rent_bills_month_check", sql`extract(day from ${t.month}) = 1`),
    check("adm_rent_bills_amounts_check", sql`${t.rentPaise} >= 0 and ${t.electricityPaise} >= 0`),
    uniqueIndex("adm_rent_bills_month_key").on(t.agreementId, t.month),
    index("adm_rent_bills_doc_idx").on(t.docId),
  ],
);

/**
 * Stage A4, Settings > Admin: the heads an expense is booked under (electricity of the common area, repairs, cleaning material...). Admin's own list, empty until
 * it is filled in. A head is never deleted: one that is no longer used is made inactive, and the old expenses keep it.
 */
export const admExpenseHeads = pgTable(
  "adm_expense_heads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("adm_expense_heads_name_key").on(sql`lower(${t.name})`)],
);

/**
 * Stage A4: one expense of the building, for a space or (no space) for the whole building, which is not split between spaces. A record and a report only:
 * nothing here goes on a rent bill. Never deleted: a wrong entry is changed with a reason, and the old values stay in Admin's History.
 */
export const admExpenses = pgTable(
  "adm_expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Empty = the whole building. */
    spaceId: uuid("space_id").references(() => admSpaces.id, { onDelete: "restrict" }),
    headId: uuid("head_id")
      .notNull()
      .references(() => admExpenseHeads.id, { onDelete: "restrict" }),
    /** The date of the expense (never in the future): it decides which month the expense belongs to. */
    spentOn: date("spent_on").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    narration: text("narration").notNull().default(""),
    /** The bill or voucher, uploaded with the drag-and-drop box. */
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_expenses_amount_check", sql`${t.amountPaise} > 0`),
    index("adm_expenses_spent_idx").on(t.spentOn),
    index("adm_expenses_space_idx").on(t.spaceId, t.spentOn),
    index("adm_expenses_head_idx").on(t.headId),
  ],
);

/**
 * Stage A5, Settings > Admin: the services of the housekeeping and security register (housekeeping, security...). Admin's own list, empty until it is filled
 * in. A service is never deleted: one no longer used is made inactive, and the old bills keep it.
 */
export const admBillServices = pgTable(
  "adm_bill_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("adm_bill_services_name_key").on(sql`lower(${t.name})`)],
);

/**
 * Stage A5: one bill of a vendor (from Purchase's vendor list) for a service, for the month it covers. A register only: nothing is paid or approved here.
 * The optional Payment Desk request is read, never written: the register shows its status. A revision is this same bill changed with a reason; the old values
 * stay in Admin's History. Never deleted.
 */
export const admVendorBills = pgTable(
  "adm_vendor_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vendorId: uuid("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "restrict" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => admBillServices.id, { onDelete: "restrict" }),
    /** The first day of the month the bill covers. */
    month: date("month").notNull(),
    billNo: text("bill_no").notNull(),
    billDate: date("bill_date").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    narration: text("narration").notNull().default(""),
    /** The bill itself, uploaded with the drag-and-drop box. */
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    /** The Payment Desk request this bill was sent for, found by its number: read only here. */
    paymentRequestId: uuid("payment_request_id").references(() => paRequests.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_vendor_bills_month_check", sql`extract(day from ${t.month}) = 1`),
    check("adm_vendor_bills_amount_check", sql`${t.amountPaise} > 0`),
    index("adm_vendor_bills_month_idx").on(t.month),
    index("adm_vendor_bills_vendor_idx").on(t.vendorId, t.serviceId, t.month),
    index("adm_vendor_bills_request_idx").on(t.paymentRequestId),
  ],
);

/**
 * Stage A6, Settings > Admin: the two lists a maintenance request is filed under: categories (building, electrical...) and places (where in the building).
 * Admin's own lists; the categories start with five names, the places start empty. An entry is never deleted: one no longer used is made inactive.
 */
export const admRequestLists = pgTable(
  "adm_request_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** CATEGORY or PLACE. */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("adm_request_lists_kind_check", sql`${t.kind} in ('CATEGORY', 'PLACE')`), uniqueIndex("adm_request_lists_name_key").on(t.kind, sql`lower(${t.name})`)],
);

/**
 * Stage A6: a maintenance request to the Admin department (the building: a tap, a light, a lock). Raised by a head of department or someone in Admin; handled
 * by the Admin department: Open, In progress, Done or Cancelled. "Action taken" says what was done, with the date it was done. Never deleted. A request carries
 * no cost (costs go in the A4 expenses). Machine maintenance is Module 9's, not this.
 */
export const admRequests = pgTable(
  "adm_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** A running number people can quote ("ADM-0012"). */
    no: serial("no").notNull(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => admRequestLists.id, { onDelete: "restrict" }),
    placeId: uuid("place_id").references(() => admRequestLists.id, { onDelete: "restrict" }),
    /** Where exactly, in the person's own words ("second floor, near the lift"). */
    whereText: text("where_text").notNull().default(""),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** OPEN, IN_PROGRESS, DONE or CANCELLED. */
    status: text("status").notNull().default("OPEN"),
    actionTaken: text("action_taken").notNull().default(""),
    doneOn: date("done_on"),
    /** One optional photo or file. */
    fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
    raisedBy: uuid("raised_by").references(() => appUsers.id, { onDelete: "set null" }),
    raisedByName: text("raised_by_name").notNull().default(""),
    raisedAt: timestamp("raised_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_requests_status_check", sql`${t.status} in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')`),
    check("adm_requests_done_check", sql`${t.status} <> 'DONE' or ${t.doneOn} is not null`),
    uniqueIndex("adm_requests_no_key").on(t.no),
    index("adm_requests_status_idx").on(t.status, t.raisedAt),
    index("adm_requests_raised_by_idx").on(t.raisedBy),
  ],
);

export type AdmSettings = typeof admSettings.$inferSelect;
export type AdmRequestList = typeof admRequestLists.$inferSelect;
export type AdmRequest = typeof admRequests.$inferSelect;
export type AdmBillService = typeof admBillServices.$inferSelect;
export type AdmVendorBill = typeof admVendorBills.$inferSelect;
export type AdmExpenseHead = typeof admExpenseHeads.$inferSelect;
export type AdmExpense = typeof admExpenses.$inferSelect;
export type AdmRentBill = typeof admRentBills.$inferSelect;
export type AdmSpace = typeof admSpaces.$inferSelect;
export type AdmTenant = typeof admTenants.$inferSelect;
export type AdmAgreement = typeof admAgreements.$inferSelect;
export type AdmAgreementPeriod = typeof admAgreementPeriods.$inferSelect;
export type AdmTenantNote = typeof admTenantNotes.$inferSelect;
export type AdmHistoryRow = typeof admHistory.$inferSelect;
export type AdmElectricityTerm = typeof admElectricityTerms.$inferSelect;
export type AdmMeterReading = typeof admMeterReadings.$inferSelect;
export type AdmRateRequest = typeof admRateRequests.$inferSelect;
