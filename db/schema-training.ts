import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, serial, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appUsers, crmCompanies, files, flowRequests, invoiceDocs, venueBookings } from "./schema";

/**
 * ERPOne Module 10: Skill Development. Every table here is prefixed trn_. A programme, a registration and a faculty member are never deleted: a programme or
 * a registration is Cancelled with a reason, a faculty or committee member is switched off.
 */

/** Settings > Skill Development: one row. */
export const trnSettings = pgTable(
  "trn_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** What a participant rates from 1 to 5. */
    questions: jsonb("questions").$type<string[]>().notNull().default(["Content", "Trainer", "Facilities and arrangements", "Overall usefulness"]),
    /** Printed on the GST invoice of a paid programme. */
    /** What the trainer rates from 1 to 5. */
    trainerQuestions: jsonb("trainer_questions").$type<string[]>().notNull().default(["Interest of the participants", "Facilities and arrangements", "Support during the programme", "Overall"]),
    /** For how many days after the last day entries are taken without asking the AGM or the MD. */
    lateDays: integer("late_days").notNull().default(7),
    sacCode: text("sac_code").notNull().default("999293"),
    gstPct: numeric("gst_pct", { precision: 5, scale: 2 }).notNull().default("18"),
    /** The smallest share of the programme's days a person must attend for a certificate. 0: one day is enough. */
    minAttendancePct: integer("min_attendance_pct").notNull().default(0),
    certificateTitle: text("certificate_title").notNull().default("Certificate of Participation"),
    /** {name}, {programme} and {dates} are filled in. */
    certificateText: text("certificate_text").notNull().default("This is to certify that {name} attended the programme {programme}, held {dates}."),
    signatoryName: text("signatory_name").notNull().default(""),
    signatoryTitle: text("signatory_title").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("trn_settings_one_row", sql`${t.id} = 1`),
    check("trn_settings_gst_check", sql`${t.gstPct} between 0 and 100`),
    check("trn_settings_late_check", sql`${t.lateDays} between 0 and 365`),
    check("trn_settings_attendance_check", sql`${t.minAttendancePct} between 0 and 100`),
  ],
);

/** Running numbers, one row per kind (PROGRAMME, CERTIFICATE, RECEIPT) and financial year. */
export const trnCounters = pgTable("trn_counters", { kind: text("kind").notNull(), fy: text("fy").notNull(), last: integer("last").notNull().default(0) }, (t) => [primaryKey({ name: "trn_counters_pk", columns: [t.kind, t.fy] })]);

export const trnFaculty = pgTable("trn_faculty", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  organisation: text("organisation").notNull().default(""),
  qualification: text("qualification").notNull().default(""),
  topics: text("topics").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const trnCommittee = pgTable("trn_committee", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const trnProgrammes = pgTable(
  "trn_programmes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: text("number").notNull(),
    /** TRAINING, VISIT (an industrial visit: the approval table's row 19) or AWARENESS. */
    kind: text("kind").notNull().default("TRAINING"),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    timing: text("timing").notNull().default(""),
    venue: text("venue").notNull(),
    seats: integer("seats").notNull(),
    /** PERSON: the fee is for each person. LUMP: one sum for the whole programme, billed once. */
    payMethod: text("pay_method").notNull().default("PERSON"),
    /** Rupees for one person (or the whole programme): before GST when billed with an invoice, the whole amount when only a receipt is given. 0: free. */
    fee: numeric("fee", { precision: 12, scale: 2 }).notNull().default("0"),
    /** true: no GST invoice, only a receipt. */
    receiptOnly: boolean("receipt_only").notNull().default(false),
    /** false: the invoice carries no GST (0%). Not used when only a receipt is given. */
    gstApplies: boolean("gst_applies").notNull().default(true),
    /** DRAFT, WAITING (the approval table's row 18), OPEN, CANCELLED. A programme whose last day has passed is shown as Finished. */
    status: text("status").notNull().default("DRAFT"),
    flowRequestId: uuid("flow_request_id").references(() => flowRequests.id, { onDelete: "set null" }),
    cancelReason: text("cancel_reason"),
    /** A lump sum: the company billed and the invoice, or on a "receipt only" programme the money received. */
    companyId: uuid("company_id").references(() => crmCompanies.id),
    invoiceDocId: uuid("invoice_doc_id").references(() => invoiceDocs.id, { onDelete: "set null" }),
    receiptNo: text("receipt_no"),
    receivedFrom: text("received_from"),
    receivedOn: date("received_on"),
    receivedAmount: numeric("received_amount", { precision: 12, scale: 2 }),
    receivedMode: text("received_mode"),
    receivedRef: text("received_ref"),
    /** When the AGM and the MD were told of the feedback. */
    feedbackToldAt: timestamp("feedback_told_at", { withTimezone: true }),
    /** The hall held for it in Venues, without a price. */
    venueBookingId: uuid("venue_booking_id").references(() => venueBookings.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("trn_programmes_number_uq").on(t.number),
    index("trn_programmes_starts_idx").on(t.startsOn),
    uniqueIndex("trn_programmes_receipt_uq").on(t.receiptNo),
    check("trn_programmes_pay_check", sql`${t.payMethod} in ('PERSON','LUMP')`),
    check("trn_programmes_kind_check", sql`${t.kind} in ('TRAINING','VISIT','AWARENESS')`),
    check("trn_programmes_status_check", sql`${t.status} in ('DRAFT','WAITING','OPEN','CANCELLED')`),
    check("trn_programmes_days_check", sql`${t.endsOn} >= ${t.startsOn}`),
    check("trn_programmes_seats_check", sql`${t.seats} between 1 and 10000`),
    check("trn_programmes_fee_check", sql`${t.fee} >= 0`),
  ],
);

/** The flyer, the mail and other papers of a programme. A removed one stays on record. */
export const trnProgrammeFiles = pgTable(
  "trn_programme_files",
  {
    id: serial("id").primaryKey(),
    programmeId: uuid("programme_id").notNull().references(() => trnProgrammes.id),
    fileId: uuid("file_id").notNull().references(() => files.id),
    addedBy: uuid("added_by").references(() => appUsers.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [index("trn_programme_files_programme_idx").on(t.programmeId), index("trn_programme_files_file_idx").on(t.fileId)],
);

export const trnProgrammeFaculty = pgTable(
  "trn_programme_faculty",
  {
    programmeId: uuid("programme_id").notNull().references(() => trnProgrammes.id, { onDelete: "cascade" }),
    facultyId: uuid("faculty_id").notNull().references(() => trnFaculty.id),
  },
  (t) => [primaryKey({ name: "trn_programme_faculty_pk", columns: [t.programmeId, t.facultyId] })],
);

export const trnRegistrations = pgTable(
  "trn_registrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull().references(() => trnProgrammes.id),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email").notNull().default(""),
    organisation: text("organisation").notNull().default(""),
    designation: text("designation").notNull().default(""),
    /** The programme's fee on the day of registering; it can be lowered or raised for one person, with a reason in History. */
    fee: numeric("fee", { precision: 12, scale: 2 }).notNull().default("0"),
    status: text("status").notNull().default("REGISTERED"),
    cancelReason: text("cancel_reason"),
    /** The company billed (or the person, kept as a company in the CRM), and the invoice. A discarded draft empties this. */
    companyId: uuid("company_id").references(() => crmCompanies.id),
    invoiceDocId: uuid("invoice_doc_id").references(() => invoiceDocs.id, { onDelete: "set null" }),
    /** A "receipt only" programme: the money received and its receipt. */
    receiptNo: text("receipt_no"),
    receivedOn: date("received_on"),
    receivedAmount: numeric("received_amount", { precision: 12, scale: 2 }),
    receivedMode: text("received_mode"),
    receivedRef: text("received_ref"),
    certificateNo: text("certificate_no"),
    certificateOn: date("certificate_on"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("trn_registrations_programme_idx").on(t.programmeId),
    index("trn_registrations_invoice_idx").on(t.invoiceDocId),
    uniqueIndex("trn_registrations_receipt_uq").on(t.receiptNo),
    uniqueIndex("trn_registrations_certificate_uq").on(t.certificateNo),
    check("trn_registrations_status_check", sql`${t.status} in ('REGISTERED','CANCELLED')`),
    check("trn_registrations_fee_check", sql`${t.fee} >= 0`),
  ],
);

/** One row for each person and day that was marked. */
export const trnAttendance = pgTable(
  "trn_attendance",
  {
    registrationId: uuid("registration_id").notNull().references(() => trnRegistrations.id),
    day: date("day").notNull(),
    present: boolean("present").notNull(),
    markedBy: uuid("marked_by").references(() => appUsers.id, { onDelete: "set null" }),
    markedAt: timestamp("marked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "trn_attendance_pk", columns: [t.registrationId, t.day] })],
);

export const trnFeedback = pgTable("trn_feedback", {
  registrationId: uuid("registration_id").primaryKey().references(() => trnRegistrations.id),
  /** The questions as they were asked, with the answers from 1 to 5. */
  answers: jsonb("answers").$type<{ question: string; score: number }[]>().notNull(),
  comment: text("comment").notNull().default(""),
  recordedBy: uuid("recorded_by").references(() => appUsers.id, { onDelete: "set null" }),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The programmes Skill Development offers. A new programme can be started from one; nothing depends on it afterwards. Starts empty. */
export const trnCatalogue = pgTable(
  "trn_catalogue",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    kind: text("kind").notNull().default("TRAINING"),
    fee: numeric("fee", { precision: 12, scale: 2 }).notNull().default("0"),
    payMethod: text("pay_method").notNull().default("PERSON"),
    description: text("description").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("trn_catalogue_title_uq").on(sql`lower(${t.title})`), check("trn_catalogue_kind_check", sql`${t.kind} in ('TRAINING','VISIT','AWARENESS')`), check("trn_catalogue_pay_check", sql`${t.payMethod} in ('PERSON','LUMP')`), check("trn_catalogue_fee_check", sql`${t.fee} >= 0`)],
);

/** The budget of a programme: income and expenses, planned and actual. Fees are not here: they come from the invoices and receipts. */
export const trnMoneyLines = pgTable(
  "trn_money_lines",
  {
    id: serial("id").primaryKey(),
    programmeId: uuid("programme_id").notNull().references(() => trnProgrammes.id),
    side: text("side").notNull(),
    label: text("label").notNull(),
    planned: numeric("planned", { precision: 12, scale: 2 }),
    actual: numeric("actual", { precision: 12, scale: 2 }),
    note: text("note").notNull().default(""),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("trn_money_lines_programme_idx").on(t.programmeId), check("trn_money_lines_side_check", sql`${t.side} in ('INCOME','EXPENSE')`), check("trn_money_lines_amount_check", sql`coalesce(${t.planned}, 0) >= 0 and coalesce(${t.actual}, 0) >= 0`)],
);

/** What a trainer says of the programme. */
export const trnFacultyFeedback = pgTable(
  "trn_faculty_feedback",
  {
    programmeId: uuid("programme_id").notNull().references(() => trnProgrammes.id),
    facultyId: uuid("faculty_id").notNull().references(() => trnFaculty.id),
    answers: jsonb("answers").$type<{ question: string; score: number }[]>().notNull(),
    comment: text("comment").notNull().default(""),
    recordedBy: uuid("recorded_by").references(() => appUsers.id, { onDelete: "set null" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "trn_faculty_feedback_pk", columns: [t.programmeId, t.facultyId] })],
);

/** What Skill Development says of a trainer after a programme. */
export const trnFacultyEvaluations = pgTable(
  "trn_faculty_evaluations",
  {
    programmeId: uuid("programme_id").notNull().references(() => trnProgrammes.id),
    facultyId: uuid("faculty_id").notNull().references(() => trnFaculty.id),
    score: smallint("score").notNull(),
    remarks: text("remarks").notNull().default(""),
    recordedBy: uuid("recorded_by").references(() => appUsers.id, { onDelete: "set null" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "trn_faculty_evaluations_pk", columns: [t.programmeId, t.facultyId] }), check("trn_faculty_evaluations_score_check", sql`${t.score} between 1 and 5`)],
);

/** Asking the AGM or the MD to open a closed programme for late entries. */
export const trnLateRequests = pgTable(
  "trn_late_requests",
  {
    id: serial("id").primaryKey(),
    programmeId: uuid("programme_id").notNull().references(() => trnProgrammes.id),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("WAITING"),
    requestedBy: uuid("requested_by").references(() => appUsers.id, { onDelete: "set null" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid("decided_by").references(() => appUsers.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    note: text("note").notNull().default(""),
    openUntil: date("open_until"),
  },
  (t) => [index("trn_late_requests_programme_idx").on(t.programmeId), check("trn_late_requests_status_check", sql`${t.status} in ('WAITING','APPROVED','REFUSED')`)],
);

export const trnHistory = pgTable(
  "trn_history",
  {
    id: serial("id").primaryKey(),
    entityKind: text("entity_kind").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    detail: text("detail").notNull(),
    byUserId: uuid("by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    byName: text("by_name").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("trn_history_entity_idx").on(t.entityKind, t.entityId)],
);
