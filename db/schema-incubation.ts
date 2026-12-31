import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, serial, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appUsers, departments, flowRequests } from "./schema";
import { admAgreements, admTenants } from "./schema-admin";

/**
 * ERPOne Module 10: Incubation. Every table here is prefixed inc_. An incubatee IS one of Admin's tenants (adm_tenants) with a profile on top, so its space,
 * agreement, electricity, meter readings, rent changes and rent bills are Admin's own and nothing is kept twice. Nothing here is ever deleted.
 */

/** Settings > Incubation: one row. */
export const incSettings = pgTable(
  "inc_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** The body that bills the incubatees; empty: the institute itself (its name in Settings). */
    entityName: text("entity_name").notNull().default(""),
    /** true: the institute bills them, so the rent bill drafts are made in Invoicing. false: another body does, and no draft is made here (an invoice carries the institute's GST number and bank account). */
    billedHere: boolean("billed_here").notNull().default(true),
    /** The department the rent bills are made under: it decides the number series. */
    billDeptCode: text("bill_dept_code").notNull().default("INC"),
    stages: jsonb("stages").$type<string[]>().notNull().default(["Idea", "Prototype", "First customers", "Growing"]),
    /** The seats of the incubation centre; empty: not counted. */
    seatsTotal: integer("seats_total"),
    /** The usual length of a stay, offered on a new agreement. */
    stayMonths: integer("stay_months").notNull().default(18),
    /** The registration fee: before GST, with the GST rate and the code Accounts confirm. Empty until they do. */
    feePaise: bigint("fee_paise", { mode: "number" }),
    feeGstPct: numeric("fee_gst_pct", { precision: 5, scale: 2 }),
    feeHsnSac: text("fee_hsn_sac").notNull().default(""),
    /** What a jury marks from 1 to 5. */
    juryCriteria: jsonb("jury_criteria").$type<string[]>().notNull().default(["Idea", "Team", "Market", "Readiness"]),
    feedbackQuestions: jsonb("feedback_questions").$type<string[]>().notNull().default(["Space and facilities", "Mentoring", "Services and support", "Overall"]),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("inc_settings_seats_check", sql`${t.seatsTotal} is null or ${t.seatsTotal} between 0 and 10000`), check("inc_settings_stay_check", sql`${t.stayMonths} between 1 and 120`), check("inc_settings_fee_check", sql`(${t.feePaise} is null or ${t.feePaise} > 0) and (${t.feeGstPct} is null or ${t.feeGstPct} between 0 and 100)`), check("inc_settings_one_row", sql`${t.id} = 1`)],
);

/** Running numbers of the service requests, one row per financial year. */
export const incCounters = pgTable("inc_counters", { kind: text("kind").notNull(), fy: text("fy").notNull(), last: integer("last").notNull().default(0) }, (t) => [primaryKey({ name: "inc_counters_pk", columns: [t.kind, t.fy] })]);

/** What makes a tenant an incubatee. */
export const incProfiles = pgTable(
  "inc_profiles",
  {
    tenantId: uuid("tenant_id").primaryKey().references(() => admTenants.id, { onDelete: "restrict" }),
    founders: text("founders").notNull().default(""),
    sector: text("sector").notNull().default(""),
    stage: text("stage").notNull().default(""),
    /** The government's start-up recognition number (DPIIT), when they have one. */
    startupNo: text("startup_no").notNull().default(""),
    about: text("about").notNull().default(""),
    /** How many seats of the incubation centre they use (Settings > Incubation has how many there are). */
    seats: integer("seats").notNull().default(0),
    joinedOn: date("joined_on").notNull(),
    /** ACTIVE, GRADUATED or LEFT. */
    status: text("status").notNull().default("ACTIVE"),
    leftOn: date("left_on"),
    leftReason: text("left_reason").notNull().default(""),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("inc_profiles_seats_check", sql`${t.seats} between 0 and 10000`), check("inc_profiles_status_check", sql`${t.status} in ('ACTIVE', 'GRADUATED', 'LEFT')`)],
);

/** The one refundable security deposit of an agreement. It is held money, not income: it is never on an invoice and has no GST. */
export const incDeposits = pgTable(
  "inc_deposits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agreementId: uuid("agreement_id").notNull().references(() => admAgreements.id, { onDelete: "restrict" }),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    receivedOn: date("received_on"),
    receivedMode: text("received_mode").notNull().default(""),
    receivedRef: text("received_ref").notNull().default(""),
    refundedOn: date("refunded_on"),
    refundPaise: bigint("refund_paise", { mode: "number" }),
    deductPaise: bigint("deduct_paise", { mode: "number" }),
    deductReason: text("deduct_reason").notNull().default(""),
    refundMode: text("refund_mode").notNull().default(""),
    refundRef: text("refund_ref").notNull().default(""),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("inc_deposits_agreement_uq").on(t.agreementId),
    check("inc_deposits_amount_check", sql`${t.amountPaise} > 0`),
    check("inc_deposits_refund_check", sql`${t.refundedOn} is null or (${t.receivedOn} is not null and ${t.refundPaise} >= 0 and ${t.deductPaise} >= 0 and ${t.refundPaise} + ${t.deductPaise} = ${t.amountPaise})`),
  ],
);

/** A longer stay, asked for in whole months (the approval table's row 20). Only when it is approved does the agreement's end date move. */
export const incExtensions = pgTable(
  "inc_extensions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agreementId: uuid("agreement_id").notNull().references(() => admAgreements.id, { onDelete: "restrict" }),
    months: integer("months").notNull(),
    oldEndsOn: date("old_ends_on").notNull(),
    newEndsOn: date("new_ends_on").notNull(),
    reason: text("reason").notNull(),
    /** WAITING, APPROVED, REJECTED or CANCELLED (withdrawn). */
    status: text("status").notNull().default("WAITING"),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    requestedBy: uuid("requested_by").references(() => appUsers.id, { onDelete: "set null" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("inc_extensions_agreement_idx").on(t.agreementId),
    // One waiting extension for an agreement.
    uniqueIndex("inc_extensions_waiting_uq").on(t.agreementId).where(sql`${t.status} = 'WAITING'`),
    check("inc_extensions_status_check", sql`${t.status} in ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED')`),
    check("inc_extensions_months_check", sql`${t.months} between 1 and 60 and ${t.newEndsOn} > ${t.oldEndsOn}`),
  ],
);

/** What an incubatee may ask for, and the department it goes to (Settings > Incubation). */
export const incCategories = pgTable(
  "inc_categories",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    deptCode: text("dept_code").notNull().references(() => departments.code, { onUpdate: "cascade" }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("inc_categories_name_uq").on(t.name)],
);

export const incRequests = pgTable(
  "inc_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: text("number").notNull(),
    tenantId: uuid("tenant_id").notNull().references(() => incProfiles.tenantId, { onDelete: "restrict" }),
    categoryId: integer("category_id").notNull().references(() => incCategories.id, { onDelete: "restrict" }),
    /** Copied from the category when the request is made; moved only by sending it to another category. */
    deptCode: text("dept_code").notNull().references(() => departments.code, { onUpdate: "cascade" }),
    details: text("details").notNull(),
    /** OPEN, IN_PROGRESS, DONE or CANCELLED. */
    status: text("status").notNull().default("OPEN"),
    /** What was done, or why it was cancelled. */
    outcome: text("outcome").notNull().default(""),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("inc_requests_number_uq").on(t.number),
    index("inc_requests_tenant_idx").on(t.tenantId),
    index("inc_requests_dept_idx").on(t.deptCode, t.status),
    check("inc_requests_status_check", sql`${t.status} in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')`),
  ],
);

/** What was done, by whom and when. entity_id is the tenant's id for everything about an incubatee, "settings" for the settings. */
export const incHistory = pgTable(
  "inc_history",
  {
    id: serial("id").primaryKey(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    detail: text("detail").notNull(),
    byUserId: uuid("by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("inc_history_entity_idx").on(t.entityId)],
);
