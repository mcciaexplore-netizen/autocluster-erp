import { boolean, date, index, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Recruitment module tables (jobs, application forms, candidates, interviews, offers), ported from the App Hub. Every table and type is
 * prefixed rec_ and nothing here touches an ERP table. People are ERP users (app_users.id), referenced by user id WITHOUT a foreign key, as
 * in the other modules: a user can be removed, and a hiring record must outlive them. The rec_ tables reference each other with foreign
 * keys. Files (resumes, offer letters) live in the ERP's private Vercel Blob store (lib/recruitment/storage.ts). The tables are the hub's,
 * unchanged, except that the hub's department seed (the five MCCIA departments) is not part of the ERP install: departments are made in
 * Recruitment > Settings. hr_notifications (the notices, shared by the HR modules) is defined in db/schema-attendance.ts.
 *
 * Who may manage what: rec_dept_admins, one row per department manager and department. Anyone whose role holds "recruitment.admin" (the hub's
 * HR Admin), and the ERP Admin, sees every department without a row. (A row without a department, from the first version, is ignored.)
 *
 * The production driver has no transactions: every write stands on its own, and the code orders them so a half-done step is harmless.
 */

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const recJobTypeEnum = pgEnum("rec_job_type", ["full_time", "part_time", "contract", "internship"]);
export const recJobStatusEnum = pgEnum("rec_job_status", ["draft", "open", "closed", "on_hold"]);
export const recCandidateStatusEnum = pgEnum("rec_candidate_status", ["new", "screening", "shortlisted", "interview", "offer", "hired", "rejected"]);
export const recInterviewStatusEnum = pgEnum("rec_interview_status", ["scheduled", "completed", "cancelled", "no_show"]);
export const recInterviewOutcomeEnum = pgEnum("rec_interview_outcome", ["pass", "fail", "hold"]);
export const recMeetingTypeEnum = pgEnum("rec_meeting_type", ["google_meet", "other", "in_person"]);
export const recOfferStatusEnum = pgEnum("rec_offer_status", ["draft", "sent", "accepted", "rejected", "expired"]);

export const recDepartments = pgTable(
  "rec_departments",
  {
    id: id(),
    name: text("name").notNull(),
    description: text("description"),
    headUserId: uuid("head_user_id"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("rec_departments_name_uq").on(sql`lower(${t.name})`)],
);

export const recDeptAdmins = pgTable(
  "rec_dept_admins",
  {
    id: id(),
    userId: uuid("user_id").notNull(),
    /** Null: a global recruiter (every department). */
    departmentId: uuid("department_id").references(() => recDepartments.id, { onDelete: "cascade" }),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("rec_dept_admins_user_idx").on(t.userId),
    uniqueIndex("rec_dept_admins_dept_uq").on(t.userId, t.departmentId).where(sql`${t.departmentId} is not null`),
    uniqueIndex("rec_dept_admins_global_uq").on(t.userId).where(sql`${t.departmentId} is null`),
  ],
);

export const recJobs = pgTable(
  "rec_jobs",
  {
    id: id(),
    title: text("title").notNull(),
    departmentId: uuid("department_id").notNull().references(() => recDepartments.id, { onDelete: "restrict" }),
    description: text("description").notNull().default(""),
    requirements: text("requirements").notNull().default(""),
    vacancies: integer("vacancies").notNull().default(1),
    jobType: recJobTypeEnum("job_type").notNull().default("full_time"),
    status: recJobStatusEnum("status").notNull().default("draft"),
    interviewRounds: integer("interview_rounds").notNull().default(1),
    /** The name of each round, in order ("HR Round", "Technical Round"); as many as interview_rounds. */
    roundNames: jsonb("round_names").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("rec_jobs_department_idx").on(t.departmentId, t.status), index("rec_jobs_status_idx").on(t.status)],
);

/** A custom question on an application form. The name, email, phone and resume questions are always asked and are not stored here. */
export type RecFormField = {
  id: string;
  type: "text" | "long_text" | "number" | "email" | "phone" | "dropdown" | "file" | "date" | "checkbox";
  label: string;
  placeholder?: string;
  required: boolean;
  options?: string[];
};

export const recForms = pgTable(
  "rec_forms",
  {
    id: id(),
    name: text("name").notNull(),
    jobId: uuid("job_id").references(() => recJobs.id, { onDelete: "set null" }),
    fields: jsonb("fields").$type<RecFormField[]>().notNull().default(sql`'[]'::jsonb`),
    isActive: boolean("is_active").notNull().default(true),
    publicToken: text("public_token").notNull(),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("rec_forms_public_token_uq").on(t.publicToken), index("rec_forms_job_idx").on(t.jobId)],
);

export const recCandidates = pgTable(
  "rec_candidates",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    /** The resume's key in the recruitment-files bucket (resumes/<candidate id>/resume.<ext>), not a public address. */
    resumeUrl: text("resume_url"),
    resumeName: text("resume_name"),
    resumeMime: text("resume_mime"),
    linkedinUrl: text("linkedin_url"),
    experienceYears: integer("experience_years"),
    currentCompany: text("current_company"),
    formId: uuid("form_id").references(() => recForms.id, { onDelete: "set null" }),
    jobId: uuid("job_id").notNull().references(() => recJobs.id, { onDelete: "restrict" }),
    departmentId: uuid("department_id").notNull().references(() => recDepartments.id, { onDelete: "restrict" }),
    /** The answers to the form's custom questions, by question id: { label, value } (a file question also has the stored file's key). */
    responses: jsonb("responses").$type<Record<string, { label: string; value: string; file?: string }>>().notNull().default(sql`'{}'::jsonb`),
    aiScore: integer("ai_score"),
    aiSummary: text("ai_summary"),
    aiStrengths: jsonb("ai_strengths").$type<string[]>(),
    aiGaps: jsonb("ai_gaps").$type<string[]>(),
    aiRecommendation: text("ai_recommendation"),
    aiScreenedAt: timestamp("ai_screened_at", { withTimezone: true }),
    /** Why the last AI screening did not produce a score (no key, unreadable resume ...). Cleared by a successful one. */
    aiError: text("ai_error"),
    status: recCandidateStatusEnum("status").notNull().default("new"),
    /** When the status last changed: "days in this stage" on the pipeline. */
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    isInternal: boolean("is_internal").notNull().default(false),
    /** An internal applicant's ERP account. */
    applicantUserId: uuid("applicant_user_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("rec_candidates_job_idx").on(t.jobId, t.status),
    index("rec_candidates_department_idx").on(t.departmentId, t.createdAt),
    index("rec_candidates_status_idx").on(t.status),
    index("rec_candidates_applicant_idx").on(t.applicantUserId),
    index("rec_candidates_email_idx").on(sql`lower(${t.email})`),
  ],
);

export const recInterviews = pgTable(
  "rec_interviews",
  {
    id: id(),
    candidateId: uuid("candidate_id").notNull().references(() => recCandidates.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").notNull().references(() => recJobs.id, { onDelete: "restrict" }),
    roundNumber: integer("round_number").notNull().default(1),
    roundName: text("round_name").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(60),
    interviewerId: uuid("interviewer_id").notNull(),
    /** google_meet (google_meet_link, made by Google Calendar), other (meeting_link pasted by HR: Zoom, Teams, Meet) or in_person (location). */
    meetingType: recMeetingTypeEnum("meeting_type").notNull().default("in_person"),
    location: text("location"),
    meetingLink: text("meeting_link"),
    /** When Google Calendar is connected (GOOGLE_CALENDAR_*): the Meet link it made, its event id (to cancel it) and the event's page. */
    googleMeetLink: text("google_meet_link"),
    googleEventId: text("google_event_id"),
    googleEventLink: text("google_event_link"),
    /** The key in the interview's "Add to Calendar" link (/api/recruitment/interview/<token>/ics): candidates cannot sign in. */
    calendarToken: text("calendar_token"),
    /** Bumped on every change sent to calendars (the iCalendar SEQUENCE), so a cancellation replaces the event. */
    calendarSequence: integer("calendar_sequence").notNull().default(0),
    notes: text("notes"),
    status: recInterviewStatusEnum("status").notNull().default("scheduled"),
    feedback: text("feedback"),
    rating: integer("rating"),
    outcome: recInterviewOutcomeEnum("outcome"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("rec_interviews_candidate_idx").on(t.candidateId),
    index("rec_interviews_scheduled_idx").on(t.scheduledAt),
    index("rec_interviews_interviewer_idx").on(t.interviewerId, t.scheduledAt),
    uniqueIndex("rec_interviews_calendar_token_uq").on(t.calendarToken),
  ],
);

export const recOffers = pgTable(
  "rec_offers",
  {
    id: id(),
    candidateId: uuid("candidate_id").notNull().references(() => recCandidates.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").notNull().references(() => recJobs.id, { onDelete: "restrict" }),
    departmentId: uuid("department_id").notNull().references(() => recDepartments.id, { onDelete: "restrict" }),
    salary: numeric("salary", { precision: 14, scale: 2 }).notNull(),
    joiningDate: date("joining_date").notNull(),
    /** The generated letter's key in the recruitment-files bucket (offers/<offer id>/offer-letter.pdf). */
    offerLetterUrl: text("offer_letter_url"),
    status: recOfferStatusEnum("status").notNull().default("draft"),
    expiresAt: date("expires_at").notNull(),
    notes: text("notes"),
    /** The candidate's answer link (/offer/<token>): accept or decline without signing in. */
    responseToken: text("response_token").notNull(),
    candidateAddress: text("candidate_address"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("rec_offers_candidate_idx").on(t.candidateId), index("rec_offers_status_idx").on(t.status, t.departmentId), uniqueIndex("rec_offers_token_uq").on(t.responseToken)],
);

/** Everything that happened to a candidate, newest first on their Timeline: applied, screened, status changes, interviews, offers, emails, notes. */
export const recActivity = pgTable(
  "rec_activity",
  {
    id: id(),
    candidateId: uuid("candidate_id").references(() => recCandidates.id, { onDelete: "cascade" }),
    jobId: uuid("job_id"),
    departmentId: uuid("department_id"),
    actorId: uuid("actor_id"),
    actorName: text("actor_name"),
    kind: text("kind").notNull(),
    message: text("message").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("rec_activity_candidate_idx").on(t.candidateId, t.createdAt), index("rec_activity_created_idx").on(t.createdAt), index("rec_activity_department_idx").on(t.departmentId, t.createdAt)],
);

/** Module settings as key → JSON: interview round templates and email templates. */
export const recSettings = pgTable("rec_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});
