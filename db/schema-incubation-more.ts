import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appUsers, files, invoiceDocs, quoteFacilities } from "./schema";
import { incProfiles } from "./schema-incubation";
import { trnProgrammes } from "./schema-training";

/** ERPOne Module 10, Incubation: from the enquiry to the jury and joining, mentors, requirements, sessions, services used, alumni and feedback. Nothing is deleted. */

const by = (name: string) => uuid(name).references(() => appUsers.id, { onDelete: "set null" });
const at = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();
const tenant = () => uuid("tenant_id").notNull().references(() => incProfiles.tenantId, { onDelete: "restrict" });

/** A start-up that asks to join. Once it joins, it is an incubatee (tenant_id). */
export const incApplicants = pgTable(
  "inc_applicants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    contactName: text("contact_name").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    founders: text("founders").notNull().default(""),
    sector: text("sector").notNull().default(""),
    stage: text("stage").notNull().default(""),
    about: text("about").notNull().default(""),
    askedOn: date("asked_on").notNull(),
    /** ENQUIRY, SELECTED or REJECTED (by a jury), WITHDRAWN, JOINED. */
    status: text("status").notNull().default("ENQUIRY"),
    closeReason: text("close_reason").notNull().default(""),
    tenantId: uuid("tenant_id").references(() => incProfiles.tenantId, { onDelete: "restrict" }),
    createdBy: by("created_by"),
    createdAt: at("created_at"),
    updatedAt: at("updated_at"),
  },
  (t) => [uniqueIndex("inc_applicants_tenant_uq").on(t.tenantId), check("inc_applicants_status_check", sql`${t.status} in ('ENQUIRY', 'SELECTED', 'REJECTED', 'WITHDRAWN', 'JOINED')`), check("inc_applicants_joined_check", sql`(${t.status} = 'JOINED') = (${t.tenantId} is not null)`)],
);

/** Mentors and jury members: the same few details, two lists. */
export const incPeople = pgTable(
  "inc_people",
  {
    id: serial("id").primaryKey(),
    /** MENTOR or JURY. */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    organisation: text("organisation").notNull().default(""),
    expertise: text("expertise").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: at("created_at"),
  },
  (t) => [uniqueIndex("inc_people_name_uq").on(t.kind, sql`lower(${t.name})`), check("inc_people_kind_check", sql`${t.kind} in ('MENTOR', 'JURY')`)],
);

/** A meeting of the jury. */
export const incRounds = pgTable(
  "inc_rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    onDay: date("on_day").notNull(),
    atTime: text("at_time").notNull().default(""),
    venue: text("venue").notNull(),
    notes: text("notes").notNull().default(""),
    /** PLANNED, HELD (every start-up has its answer) or CANCELLED. */
    status: text("status").notNull().default("PLANNED"),
    cancelReason: text("cancel_reason").notNull().default(""),
    createdBy: by("created_by"),
    createdAt: at("created_at"),
    updatedAt: at("updated_at"),
  },
  (t) => [index("inc_rounds_day_idx").on(t.onDay), check("inc_rounds_status_check", sql`${t.status} in ('PLANNED', 'HELD', 'CANCELLED')`)],
);
export const incRoundJury = pgTable(
  "inc_round_jury",
  { roundId: uuid("round_id").notNull().references(() => incRounds.id), personId: integer("person_id").notNull().references(() => incPeople.id), present: boolean("present").notNull().default(true) },
  (t) => [primaryKey({ name: "inc_round_jury_pk", columns: [t.roundId, t.personId] })],
);
export const incRoundApplicants = pgTable(
  "inc_round_applicants",
  {
    roundId: uuid("round_id").notNull().references(() => incRounds.id),
    applicantId: uuid("applicant_id").notNull().references(() => incApplicants.id),
    /** SELECTED, REJECTED or AGAIN (to be seen in another round); empty until the jury has decided. */
    result: text("result"),
    /** The marks for each criterion of Settings > Incubation, as they were when they were given. */
    marks: jsonb("marks").$type<{ criterion: string; score: number }[]>().notNull().default([]),
    remarks: text("remarks").notNull().default(""),
    decidedBy: by("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ name: "inc_round_applicants_pk", columns: [t.roundId, t.applicantId] }), index("inc_round_applicants_applicant_idx").on(t.applicantId), check("inc_round_applicants_result_check", sql`${t.result} is null or ${t.result} in ('SELECTED', 'REJECTED', 'AGAIN')`)],
);

/** The registration fee of an incubatee, once. On an invoice its status is read from Invoicing; otherwise Accounts record it here. */
export const incFees = pgTable(
  "inc_fees",
  {
    tenantId: uuid("tenant_id").primaryKey().references(() => incProfiles.tenantId, { onDelete: "restrict" }),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    invoiceDocId: uuid("invoice_doc_id").references(() => invoiceDocs.id, { onDelete: "set null" }),
    receivedOn: date("received_on"),
    receivedMode: text("received_mode").notNull().default(""),
    /** The receipt's number or the payment's reference. */
    receivedRef: text("received_ref").notNull().default(""),
    refundedOn: date("refunded_on"),
    refundReason: text("refund_reason").notNull().default(""),
    createdAt: at("created_at"),
    updatedAt: at("updated_at"),
  },
  (t) => [check("inc_fees_amount_check", sql`${t.amountPaise} > 0`), check("inc_fees_refund_check", sql`${t.refundedOn} is null or ${t.receivedOn} is not null`)],
);

/** Which mentor helps which incubatee, and from when to when. */
export const incMentorLinks = pgTable(
  "inc_mentor_links",
  {
    id: serial("id").primaryKey(),
    tenantId: tenant(),
    personId: integer("person_id").notNull().references(() => incPeople.id),
    fromDay: date("from_day").notNull(),
    toDay: date("to_day"),
    note: text("note").notNull().default(""),
    createdAt: at("created_at"),
  },
  (t) => [index("inc_mentor_links_tenant_idx").on(t.tenantId), uniqueIndex("inc_mentor_links_now_uq").on(t.tenantId, t.personId).where(sql`${t.toDay} is null`)],
);

/** Something an incubatee needs that is followed until it is closed (not a job for one department: that is a service request). */
export const incNeeds = pgTable(
  "inc_needs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenant(),
    title: text("title").notNull(),
    details: text("details").notNull().default(""),
    askedOn: date("asked_on").notNull(),
    closedOn: date("closed_on"),
    closeNote: text("close_note").notNull().default(""),
    createdBy: by("created_by"),
    createdAt: at("created_at"),
  },
  (t) => [index("inc_needs_tenant_idx").on(t.tenantId)],
);
export const incNeedNotes = pgTable(
  "inc_need_notes",
  { id: serial("id").primaryKey(), needId: uuid("need_id").notNull().references(() => incNeeds.id), note: text("note").notNull().default(""), fileId: uuid("file_id").references(() => files.id), byUserId: by("by_user_id"), byName: text("by_name").notNull().default(""), at: at("at") },
  (t) => [index("inc_need_notes_need_idx").on(t.needId), index("inc_need_notes_file_idx").on(t.fileId)],
);

/** Incubation asks Skill Development for an awareness session; Skill Development makes the programme, through its own approval. */
export const incSessionAsks = pgTable(
  "inc_session_asks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    topic: text("topic").notNull(),
    details: text("details").notNull().default(""),
    wantedOn: date("wanted_on"),
    /** ASKED, MADE (programme_id), DECLINED or WITHDRAWN. */
    status: text("status").notNull().default("ASKED"),
    answer: text("answer").notNull().default(""),
    programmeId: uuid("programme_id").references(() => trnProgrammes.id),
    createdBy: by("created_by"),
    createdAt: at("created_at"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (t) => [check("inc_session_asks_status_check", sql`${t.status} in ('ASKED', 'MADE', 'DECLINED', 'WITHDRAWN') and (${t.status} = 'MADE') = (${t.programmeId} is not null)`)],
);

/** What an incubatee gets off a facility's rate, in per cent. Starts empty (Settings > Incubation). */
export const incDiscounts = pgTable("inc_discounts", { facilityId: uuid("facility_id").primaryKey().references(() => quoteFacilities.id, { onDelete: "cascade" }), pct: numeric("pct", { precision: 5, scale: 2 }).notNull() }, (t) => [check("inc_discounts_pct_check", sql`${t.pct} > 0 and ${t.pct} <= 100`)]);

/** The institute's services an incubatee used: a log, not a bill. The rate and the discount are kept as they were. */
export const incUsages = pgTable(
  "inc_usages",
  {
    id: serial("id").primaryKey(),
    tenantId: tenant(),
    usedOn: date("used_on").notNull(),
    facilityId: uuid("facility_id").references(() => quoteFacilities.id, { onDelete: "set null" }),
    /** The facility's name as it was, or another service in words. */
    service: text("service").notNull(),
    qty: numeric("qty", { precision: 12, scale: 3 }).notNull(),
    ratePaise: bigint("rate_paise", { mode: "number" }).notNull(),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("0"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    note: text("note").notNull().default(""),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdBy: by("created_by"),
    createdAt: at("created_at"),
  },
  (t) => [index("inc_usages_tenant_idx").on(t.tenantId), check("inc_usages_amount_check", sql`${t.qty} > 0 and ${t.ratePaise} >= 0 and ${t.amountPaise} >= 0 and ${t.discountPct} between 0 and 100`)],
);

/** How a graduated start-up is doing. */
export const incAlumni = pgTable("inc_alumni", {
  tenantId: uuid("tenant_id").primaryKey().references(() => incProfiles.tenantId, { onDelete: "restrict" }),
  isRunning: boolean("is_running").notNull().default(true),
  revenue: text("revenue").notNull().default(""),
  employees: integer("employees"),
  story: text("story").notNull().default(""),
  asOf: date("as_of").notNull(),
  updatedAt: at("updated_at"),
});

/** What an incubatee says of Incubation. */
export const incFeedback = pgTable(
  "inc_feedback",
  { id: serial("id").primaryKey(), tenantId: tenant(), onDay: date("on_day").notNull(), answers: jsonb("answers").$type<{ question: string; score: number }[]>().notNull(), comment: text("comment").notNull().default(""), recordedBy: by("recorded_by"), recordedAt: at("recorded_at") },
  (t) => [index("inc_feedback_tenant_idx").on(t.tenantId)],
);
export type IncApplicant = typeof incApplicants.$inferSelect;
