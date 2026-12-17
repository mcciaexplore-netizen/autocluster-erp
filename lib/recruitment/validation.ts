import { z } from "zod";
import { FIELD_TYPES, REC_JOB_STATUSES, REC_JOB_TYPES, REC_OUTCOMES, REC_STAGES } from "./rec.manifest";

/** Input rules for Recruitment, shared by its forms and its server actions. */

const text = (label: string, max: number) => z.string().trim().min(1, `Enter the ${label}.`).max(max, `The ${label} can be at most ${max} characters.`);
const optional = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
export const uuid = z.string().uuid("Choose one from the list.");

export const departmentInput = z.object({
  name: text("department name", 80),
  description: optional(300),
  headUserId: z.union([uuid, z.literal(""), z.null()]).optional().transform((v) => v || null),
});

export const jobInput = z.object({
  title: text("job title", 160),
  departmentId: uuid,
  jobType: z.enum(REC_JOB_TYPES),
  vacancies: z.coerce.number().int().min(1, "At least 1 vacancy.").max(500),
  interviewRounds: z.coerce.number().int().min(1).max(5, "At most 5 rounds."),
  roundNames: z.array(z.string().trim().max(60)).max(5),
  description: z.string().trim().max(20000).default(""),
  requirements: z.string().trim().max(20000).default(""),
  status: z.enum(REC_JOB_STATUSES),
  formId: z.union([uuid, z.literal(""), z.null()]).optional().transform((v) => v || null),
});
export type JobInput = z.infer<typeof jobInput>;

export const formFieldInput = z.object({
  id: z.string().regex(/^[a-z0-9_-]{4,40}$/i),
  type: z.enum(FIELD_TYPES),
  label: text("question", 200),
  placeholder: z.string().trim().max(200).optional(),
  required: z.boolean(),
  options: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
}).superRefine((f, ctx) => {
  if (f.type === "dropdown" && !(f.options?.length)) ctx.addIssue({ code: "custom", message: `Give "${f.label}" at least one option.`, path: ["options"] });
});
export const formInput = z.object({
  name: text("form name", 120),
  jobId: z.union([uuid, z.literal(""), z.null()]).optional().transform((v) => v || null),
  fields: z.array(formFieldInput).max(40, "At most 40 questions."),
  isActive: z.boolean(),
});
export type FormInput = z.infer<typeof formInput>;

const phone = z.string().trim().min(7, "Enter a phone number.").max(20).regex(/^[+0-9 ()-]+$/, "Enter a phone number with digits only.");
const optionalUrl = z.string().trim().max(300).optional().nullable().transform((v) => (v ? v : null))
  .refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "Enter the full LinkedIn address (https://...).");

/** An application, from the public form or a staff member's internal one. `uploadId` names the resume the browser already uploaded. */
export const applicationInput = z.object({
  name: text("full name", 120),
  email: z.string().trim().toLowerCase().email("Enter a valid email."),
  phone,
  experienceYears: z.union([z.coerce.number().int().min(0).max(60), z.literal(""), z.null()]).optional().transform((v) => (v === "" || v == null ? null : v)),
  currentCompany: optional(160),
  linkedinUrl: optionalUrl,
  uploadId: z.string().regex(/^[0-9a-f-]{36}$/i, "Upload your resume first."),
  resumeName: text("resume file name", 200),
  answers: z.record(z.string(), z.string().max(5000)).default({}),
  /** For a form not linked to one job: which open job they apply for. */
  jobId: z.union([uuid, z.literal(""), z.null()]).optional().transform((v) => v || null),
});
export type ApplicationInput = z.infer<typeof applicationInput>;

export const stageInput = z.enum(REC_STAGES);

/** "Add to HR Studio": the HR Studio department (one of HR Studio's own, checked there) and the joining date; nothing else is asked. */
export const hrStudioInput = z.object({
  department: z.string().trim().min(1, "Choose the HR Studio department.").max(120),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the joining date."),
});

export const interviewInput = z.object({
  candidateId: uuid,
  roundNumber: z.coerce.number().int().min(1).max(10),
  roundName: text("round name", 80),
  scheduledAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose the date and time."),
  durationMinutes: z.coerce.number().int().refine((n) => [30, 45, 60, 90].includes(n), "Choose 30, 45, 60 or 90 minutes."),
  interviewerId: uuid,
  meetingType: z.enum(["google_meet", "other", "in_person"]).default("in_person"),
  location: optional(200),
  meetingLink: z.string().trim().max(500).optional().nullable().transform((v) => (v ? v : null)).refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "Enter the full meeting link (https://...)."),
  notes: optional(2000),
})
  .refine((v) => v.meetingType !== "in_person" || !!v.location, { message: "Give the location of the interview.", path: ["location"] })
  .refine((v) => v.meetingType !== "other" || !!v.meetingLink, { message: "Paste the meeting link (Zoom, Teams or Meet).", path: ["meetingLink"] });

export const feedbackInput = z.object({
  feedback: z.string().trim().min(1, "Write the feedback.").max(5000),
  rating: z.coerce.number().int().min(1, "Give a rating from 1 to 5.").max(5),
  outcome: z.enum(REC_OUTCOMES),
  status: z.enum(["completed", "no_show"]).default("completed"),
});

export const offerInput = z.object({
  candidateId: uuid,
  salary: z.coerce.number().positive("Enter the salary.").max(1_000_000_000),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the joining date."),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the offer's expiry date."),
  candidateAddress: optional(500),
  notes: optional(2000),
});

/** "2026-12-04T10:30" from a date and time picker, read as India time. */
export function istLocal(raw: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}
