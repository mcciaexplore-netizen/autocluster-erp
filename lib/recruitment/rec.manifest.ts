/**
 * What the Recruitment module is, for the host: its sections, who may open each, and their menus. Pure data (no server code), so client
 * components and tests can import it.
 *
 *   /recruitment         opens /recruitment/admin
 *   /recruitment/admin   HR (recruitment.admin) and the ERP Admin: every department; a department manager (recruitment.use, and a row in
 *                        Settings): only theirs. Jobs, candidates, pipeline, interviews, offers, forms. Settings (departments, managers,
 *                        templates) is for HR and the ERP Admin only. Nobody else may open Recruitment.
 *   /apply/<token>       the public application form (no sign-in: the token is the key)
 *   /offer/<token>       a candidate accepts or declines an offer (no sign-in)
 *
 * Department managers are kept in rec_dept_admins (Recruitment -> Settings -> Department Managers), one row per department.
 */

export const REC_JOB_TYPES = ["full_time", "part_time", "contract", "internship"] as const;
export type RecJobType = (typeof REC_JOB_TYPES)[number];
export const JOB_TYPE_LABEL: Record<RecJobType, string> = { full_time: "Full time", part_time: "Part time", contract: "Contract", internship: "Internship" };

export const REC_JOB_STATUSES = ["draft", "open", "on_hold", "closed"] as const;
export type RecJobStatus = (typeof REC_JOB_STATUSES)[number];
export const JOB_STATUS_LABEL: Record<RecJobStatus, string> = { draft: "Draft", open: "Open", on_hold: "On hold", closed: "Closed" };

export const REC_STAGES = ["new", "screening", "shortlisted", "interview", "offer", "hired", "rejected"] as const;
export type RecStage = (typeof REC_STAGES)[number];
export const STAGE_LABEL: Record<RecStage, string> = {
  new: "New", screening: "Screening", shortlisted: "Shortlisted", interview: "Interview", offer: "Offer", hired: "Hired", rejected: "Rejected",
};
export const REC_INTERVIEW_STATUSES = ["scheduled", "completed", "cancelled", "no_show"] as const;
export type RecInterviewStatus = (typeof REC_INTERVIEW_STATUSES)[number];
export const INTERVIEW_STATUS_LABEL: Record<RecInterviewStatus, string> = { scheduled: "Scheduled", completed: "Completed", cancelled: "Cancelled", no_show: "No show" };
export const REC_OUTCOMES = ["pass", "fail", "hold"] as const;
export type RecOutcome = (typeof REC_OUTCOMES)[number];

export const REC_OFFER_STATUSES = ["draft", "sent", "accepted", "rejected", "expired"] as const;
export type RecOfferStatus = (typeof REC_OFFER_STATUSES)[number];
export const OFFER_STATUS_LABEL: Record<RecOfferStatus, string> = { draft: "Draft", sent: "Sent", accepted: "Accepted", rejected: "Declined", expired: "Expired" };

export const FIELD_TYPES = ["text", "long_text", "number", "email", "phone", "dropdown", "file", "date", "checkbox"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: "Text", long_text: "Long text", number: "Number", email: "Email", phone: "Phone", dropdown: "Dropdown", file: "File", date: "Date", checkbox: "Checkbox",
};

/** AI score colour: green above 70, yellow 40 to 70, red below 40. */
export const scoreTone = (score: number | null | undefined): "green" | "amber" | "red" | "neutral" =>
  score == null ? "neutral" : score > 70 ? "green" : score >= 40 ? "amber" : "red";

/**
 * The Recruitment sidebar, the same on every /recruitment page. Settings is for HR (and the ERP Admin) only. There are no pages for other
 * staff: external candidates apply through a form's public link (/apply/<token>).
 */
export type RecNavItem = { label: string; href: string; globalOnly?: boolean };
export const REC_NAV: RecNavItem[] = [
  { label: "Dashboard", href: "/recruitment/admin" },
  { label: "Jobs", href: "/recruitment/admin/jobs" },
  { label: "Candidates", href: "/recruitment/admin/candidates" },
  { label: "Pipeline", href: "/recruitment/admin/pipeline" },
  { label: "Interviews", href: "/recruitment/admin/interviews" },
  { label: "Offers", href: "/recruitment/admin/offers" },
  { label: "Forms", href: "/recruitment/admin/forms" },
  { label: "Settings", href: "/recruitment/admin/settings", globalOnly: true },
];
