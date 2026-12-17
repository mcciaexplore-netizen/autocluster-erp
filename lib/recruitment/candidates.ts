import "server-only";
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { RecFormField } from "@/db/schema-recruitment";
import { logActivity } from "./activity";
import { db, rowsOf } from "./db";
import { RecError } from "./dal";
import { applicationReceived, emailCandidate } from "./notify";
import { STAGE_LABEL, type RecStage } from "./rec.manifest";
import { assertStorage, EXTRA_TYPES, objectExists, recFolder, RESUME_TYPES, resumeExt, resumeKey } from "./storage";
import type { ApplicationInput } from "./validation";

/**
 * Candidates: an application from the public form or a staff member's internal one, and what recruiters do with it. Applying is two
 * steps, so a resume never passes through this server (Vercel's 4.5 MB request limit): the browser asks for an upload (startResumeUpload,
 * which also fixes the new candidate's id and names the file's place), sends the file straight to the ERP's private file storage with the
 * ticket from /api/recruitment/upload at <env>/recruitment/resumes/<candidate id>/resume.<ext>, then sends the form (createApplication),
 * which checks the file arrived and saves the candidate under that id. A second submit with the same id is refused by the primary key, so
 * a double click cannot apply twice.
 */

export type CandidateRow = {
  id: string; name: string; email: string; phone: string; jobId: string; jobTitle: string; departmentId: string; department: string;
  status: RecStage; aiScore: number | null; aiRecommendation: string | null; isInternal: boolean; createdAt: Date; statusChangedAt: Date;
  experienceYears: number | null; currentCompany: string | null;
};

const toRow = (x: Record<string, unknown>): CandidateRow => ({
  id: String(x.id), name: String(x.name), email: String(x.email), phone: String(x.phone), jobId: String(x.job_id), jobTitle: String(x.job_title),
  departmentId: String(x.department_id), department: String(x.department), status: x.status as RecStage, aiScore: x.ai_score == null ? null : Number(x.ai_score),
  aiRecommendation: (x.ai_recommendation as string) ?? null, isInternal: !!x.is_internal, createdAt: new Date(x.created_at as string),
  statusChangedAt: new Date(x.status_changed_at as string), experienceYears: x.experience_years == null ? null : Number(x.experience_years), currentCompany: (x.current_company as string) ?? null,
});

const SELECT = sql`select c.id, c.name, c.email, c.phone, c.job_id, c.department_id, c.status, c.ai_score, c.ai_recommendation, c.is_internal, c.created_at, c.status_changed_at,
  c.experience_years, c.current_company, j.title as job_title, d.name as department
  from rec_candidates c join rec_jobs j on j.id = c.job_id join rec_departments d on d.id = c.department_id`;

export type CandidateFilter = { scope: SQL; jobId?: string; departmentId?: string; status?: string; score?: "high" | "mid" | "low" | "none"; from?: string; to?: string; q?: string };

export async function listCandidates(f: CandidateFilter, limit = 1000): Promise<CandidateRow[]> {
  const c: SQL[] = [f.scope];
  if (f.jobId) c.push(sql`c.job_id = ${f.jobId}`);
  if (f.departmentId) c.push(sql`c.department_id = ${f.departmentId}`);
  if (f.status) c.push(sql`c.status = ${f.status}`);
  if (f.score === "high") c.push(sql`c.ai_score > 70`);
  if (f.score === "mid") c.push(sql`c.ai_score between 40 and 70`);
  if (f.score === "low") c.push(sql`c.ai_score < 40`);
  if (f.score === "none") c.push(sql`c.ai_score is null`);
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) c.push(sql`c.created_at >= ${new Date(`${f.from}T00:00:00+05:30`)}`);
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) c.push(sql`c.created_at < ${new Date(new Date(`${f.to}T00:00:00+05:30`).getTime() + 86_400_000)}`);
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    // A reference from the candidate's emails (REC-1A2B3C4D) finds them too.
    const ref = /^(?:REC-)?([0-9a-f]{8})$/i.exec(f.q.trim());
    c.push(ref ? sql`(c.name ilike ${like} or c.email ilike ${like} or c.id::text like ${`${ref[1].toLowerCase()}%`})` : sql`(c.name ilike ${like} or c.email ilike ${like})`);
  }
  return rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where ${sql.join(c, sql` and `)} order by c.created_at desc limit ${limit}`)).map(toRow);
}

export type CandidateDetail = CandidateRow & {
  linkedinUrl: string | null; resumeUrl: string | null; resumeName: string | null; responses: Record<string, { label: string; value: string; file?: string }>;
  aiSummary: string | null; aiStrengths: string[]; aiGaps: string[]; aiScreenedAt: Date | null; aiError: string | null; interviewRounds: number; roundNames: string[];
  applicantUserId: string | null;
};

export async function getCandidate(id: string): Promise<CandidateDetail | null> {
  const [x] = rowsOf<Record<string, unknown>>(await db.execute(sql`
    select c.*, j.title as job_title, j.interview_rounds, j.round_names, d.name as department
    from rec_candidates c join rec_jobs j on j.id = c.job_id join rec_departments d on d.id = c.department_id where c.id = ${id}`));
  if (!x) return null;
  return {
    ...toRow(x), linkedinUrl: (x.linkedin_url as string) ?? null, resumeUrl: (x.resume_url as string) ?? null, resumeName: (x.resume_name as string) ?? null,
    responses: (x.responses as CandidateDetail["responses"]) ?? {}, aiSummary: (x.ai_summary as string) ?? null,
    aiStrengths: Array.isArray(x.ai_strengths) ? (x.ai_strengths as string[]) : [], aiGaps: Array.isArray(x.ai_gaps) ? (x.ai_gaps as string[]) : [],
    aiScreenedAt: x.ai_screened_at ? new Date(x.ai_screened_at as string) : null, aiError: (x.ai_error as string) ?? null,
    interviewRounds: Number(x.interview_rounds ?? 1), roundNames: Array.isArray(x.round_names) ? (x.round_names as string[]) : [], applicantUserId: (x.applicant_user_id as string) ?? null,
  };
}

/** Step 1 of applying: an id for the new candidate and the place in storage to upload the resume to (the browser gets its ticket from /api/recruitment/upload). */
export async function startResumeUpload(fileName: string, size: number): Promise<{ uploadId: string; key: string; contentType: string }> {
  const ext = resumeExt(fileName);
  if (!ext) throw new RecError("The resume must be a PDF or Word file (.pdf, .doc or .docx).");
  if (!(size > 0) || size > 10 * 1024 * 1024) throw new RecError("The resume must be smaller than 10 MB.");
  assertStorage(); // not set up: say so now, before the applicant picks anything else
  const uploadId = randomUUID();
  return { uploadId, key: resumeKey(uploadId, `resume.${ext}`), contentType: RESUME_TYPES[ext] };
}

/** The job an application goes to: open, in an active department. */
export async function openJob(jobId: string): Promise<{ id: string; title: string; departmentId: string; department: string } | null> {
  const [j] = rowsOf<{ id: string; title: string; department_id: string; department: string }>(await db.execute(sql`
    select j.id, j.title, j.department_id, d.name as department from rec_jobs j join rec_departments d on d.id = j.department_id
    where j.id = ${jobId} and j.status = 'open' and d.is_active`));
  return j ? { id: j.id, title: j.title, departmentId: j.department_id, department: j.department } : null;
}

/** Extra files for a form's file questions go next to the resume: <env>/recruitment/resumes/<candidate id>/<question id>.<ext>. */
export async function startExtraUpload(uploadId: string, fieldId: string, fileName: string, size: number): Promise<{ contentType: string; key: string }> {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (!(ext in EXTRA_TYPES)) throw new RecError("Attach a PDF, Word document or image (.pdf, .doc, .docx, .png, .jpg).");
  if (!(size > 0) || size > 10 * 1024 * 1024) throw new RecError("Each file must be smaller than 10 MB.");
  if (!/^[0-9a-f-]{36}$/i.test(uploadId) || !/^[a-z0-9_-]{4,40}$/i.test(fieldId)) throw new RecError("Upload your resume first.");
  assertStorage();
  return { contentType: EXTRA_TYPES[ext], key: resumeKey(uploadId, `${fieldId}.${ext}`) };
}

/**
 * Checks the answers to a form's own questions: required ones answered, dropdowns one of their options, files uploaded to this
 * applicant's own folder. A file answer arrives as "<key>|<file name>".
 */
export async function checkAnswers(fields: RecFormField[], answers: Record<string, string>, uploadId: string): Promise<Record<string, { label: string; value: string; file?: string }>> {
  const out: Record<string, { label: string; value: string; file?: string }> = {};
  for (const f of fields) {
    const v = (answers[f.id] ?? "").trim();
    if (f.type === "file") {
      if (!v) { if (f.required) throw new RecError(`Attach "${f.label}".`); continue; }
      const [key, name] = v.split("|");
      if (!key?.startsWith(`${recFolder()}resumes/${uploadId}/${f.id}.`) || !(await objectExists(key))) throw new RecError(`"${f.label}" did not finish uploading. Attach it again.`);
      out[f.id] = { label: f.label, value: (name || "file").slice(0, 200), file: key };
      continue;
    }
    if (f.required && !v && f.type !== "checkbox") throw new RecError(`Answer "${f.label}".`);
    if (f.required && f.type === "checkbox" && v !== "yes") throw new RecError(`Tick "${f.label}".`);
    if (f.type === "dropdown" && v && !(f.options ?? []).includes(v)) throw new RecError(`Choose one of the options for "${f.label}".`);
    if (f.type === "number" && v && Number.isNaN(Number(v))) throw new RecError(`"${f.label}" must be a number.`);
    if (f.type === "email" && v && !/^\S+@\S+\.\S+$/.test(v)) throw new RecError(`"${f.label}" must be an email address.`);
    if (v) out[f.id] = { label: f.label, value: f.type === "checkbox" ? "Yes" : v };
  }
  return out;
}

/** Step 2 of applying: saves the candidate (the resume must already be in storage) and tells the recruiters and the applicant. */
export async function createApplication(
  input: ApplicationInput,
  ctx: { job: { id: string; title: string; departmentId: string; department: string }; formId: string | null; fields: RecFormField[]; internalUserId: string | null },
): Promise<{ id: string }> {
  const ext = resumeExt(input.resumeName);
  if (!ext) throw new RecError("The resume must be a PDF or Word file (.pdf, .doc or .docx).");
  const key = resumeKey(input.uploadId, `resume.${ext}`);
  if (!(await objectExists(key))) throw new RecError("Your resume did not finish uploading. Please choose the file again.");
  const responses = await checkAnswers(ctx.fields, input.answers, input.uploadId);
  const [dup] = rowsOf<{ id: string }>(await db.execute(sql`select id from rec_candidates where job_id = ${ctx.job.id} and lower(email) = ${input.email.toLowerCase()} and status <> 'rejected' limit 1`));
  if (dup) throw new RecError("You have already applied for this job with this email. We will be in touch.");
  const rows = rowsOf<{ id: string }>(await db.execute(sql`
    insert into rec_candidates (id, name, email, phone, resume_url, resume_name, resume_mime, linkedin_url, experience_years, current_company, form_id, job_id, department_id,
      responses, is_internal, applicant_user_id)
    values (${input.uploadId}, ${input.name}, ${input.email}, ${input.phone}, ${key}, ${input.resumeName.slice(0, 200)}, ${RESUME_TYPES[ext]}, ${input.linkedinUrl},
      ${input.experienceYears}, ${input.currentCompany}, ${ctx.formId}, ${ctx.job.id}, ${ctx.job.departmentId}, ${JSON.stringify(responses)}::jsonb,
      ${!!ctx.internalUserId}, ${ctx.internalUserId})
    on conflict (id) do nothing returning id`));
  if (!rows.length) throw new RecError("This application was already sent.");
  const cand = { id: input.uploadId, name: input.name, email: input.email, jobId: ctx.job.id, departmentId: ctx.job.departmentId };
  await logActivity({ candidateId: cand.id, jobId: ctx.job.id, departmentId: ctx.job.departmentId, kind: "applied", message: `Applied for ${ctx.job.title}${ctx.internalUserId ? " (internal)" : ""}` });
  await applicationReceived(cand, { title: ctx.job.title, department: ctx.job.department });
  return { id: cand.id };
}

/**
 * Moves candidates to a stage. Moving to Shortlisted or Rejected emails the candidate (from the templates). Returns how many moved.
 * Offer and Hired are normally reached through an offer (offers.ts), but a recruiter may also set them by hand.
 */
export async function setStage(ids: string[], stage: RecStage, actor: { id: string; name: string }, scope: SQL): Promise<number> {
  if (!ids.length) return 0;
  const moved = rowsOf<{ id: string; name: string; email: string; job_id: string; department_id: string; job_title: string; department: string; old: RecStage }>(await db.execute(sql`
    with old as (select c.id, c.status from rec_candidates c where c.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) and ${scope})
    update rec_candidates c set status = ${stage}, status_changed_at = now(), updated_at = now()
    from old, rec_jobs j, rec_departments d
    where c.id = old.id and old.status <> ${stage} and j.id = c.job_id and d.id = c.department_id
    returning c.id, c.name, c.email, c.job_id, c.department_id, j.title as job_title, d.name as department, old.status as old`));
  for (const m of moved) {
    await logActivity({ candidateId: m.id, jobId: m.job_id, departmentId: m.department_id, actor, kind: "status", message: `Moved from ${STAGE_LABEL[m.old]} to ${STAGE_LABEL[stage]}`, details: { from: m.old, to: stage } });
    const c = { id: m.id, name: m.name, email: m.email, jobId: m.job_id, departmentId: m.department_id };
    if (stage === "shortlisted") await emailCandidate(c, "shortlisted", { job: m.job_title, department: m.department });
    if (stage === "rejected") await emailCandidate(c, "rejected", { job: m.job_title, department: m.department });
    if (stage === "hired") await emailCandidate(c, "hired", { job: m.job_title, department: m.department });
  }
  return moved.length;
}

/** A note on the candidate's timeline. */
export async function addNote(candidateId: string, text: string, actor: { id: string; name: string }): Promise<void> {
  const c = await getCandidate(candidateId);
  if (!c) throw new RecError("That candidate no longer exists.");
  await logActivity({ candidateId, jobId: c.jobId, departmentId: c.departmentId, actor, kind: "note", message: text });
}

/** The CSV of a candidate list (recruiters' Export). Cells that look like formulas are made safe for spreadsheets. */
export function candidatesCsv(rows: CandidateRow[]): string {
  const cell = (v: string | number | null) => {
    const s = v == null ? "" : String(v);
    const safe = /^[=+\-@]/.test(s) && !/^\+?\d[\d\s-]*$/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ["Name", "Email", "Phone", "Job", "Department", "Applied (IST)", "AI score", "AI recommendation", "Status", "Experience (years)", "Current company", "Internal"];
  const lines = rows.map((r) => [r.name, r.email, r.phone, r.jobTitle, r.department, r.createdAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }), r.aiScore, r.aiRecommendation, STAGE_LABEL[r.status],
    r.experienceYears, r.currentCompany, r.isInternal ? "Yes" : "No"].map(cell).join(","));
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}
