"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { screenCandidate } from "../ai";
import { addNote, getCandidate, setStage } from "../candidates";
import { assertGlobal, assertRecruiter, checkDepartment, inDepartments, RecError, run, type ActionResult, type SessionUser } from "../dal";
import { db, rowsOf } from "../db";
import { addRecruiter, deleteDepartment, removeRecruiter, saveDepartment, setDepartmentActive } from "../departments";
import { deleteForm, getForm, saveForm } from "../forms";
import { activePerson, audit, canOpenRecruitment, searchPeople, type Person } from "../host-adapter";
import { markNoticesRead } from "../notices";
import { cancelInterview, getInterview, recordFeedback, scheduleInterview } from "../interviews";
import { deleteJob, getJob, saveJob, setJobStatus } from "../jobs";
import { createOffer, generateLetter, getOffer, listOffers, sendOffer, withdrawOffer } from "../offers";
import { REC_JOB_STATUSES, STAGE_LABEL, type RecStage } from "../rec.manifest";
import { EMAIL_KEYS, saveEmailTemplates, saveRoundNames, type EmailKey, type EmailTemplate } from "../settings";
import { departmentInput, feedbackInput, formInput, hrStudioInput, interviewInput, jobInput, offerInput, stageInput, uuid } from "../validation";
import { logActivity } from "../activity";
import type { HrStudioChoices } from "@/lib/hr-link/employee";

/** Everything a recruiter changes. Each action checks who is asking and that the thing is in one of their departments. */

const actorOf = (u: SessionUser) => ({ id: u.id, name: u.name });
const refresh = (...paths: string[]) => { for (const p of ["/recruitment/admin", ...paths]) revalidatePath(p); };

async function candidateFor(u: SessionUser, id: string) {
  const c = await getCandidate(uuid.parse(id));
  if (!c) throw new RecError("That candidate no longer exists.");
  checkDepartment(u, c.departmentId);
  return c;
}

// ---- jobs
export async function saveJobAction(id: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const u = await assertRecruiter();
    const v = jobInput.parse(input);
    checkDepartment(u, v.departmentId);
    if (id) checkDepartment(u, (await getJob(uuid.parse(id)))?.departmentId);
    if (v.formId) {
      const f = await getForm(v.formId);
      if (!f) throw new RecError("That form no longer exists.");
      if (f.departmentId) checkDepartment(u, f.departmentId);
    }
    const jobId = await saveJob(id, v, u.id);
    await audit(u, id ? "changed" : "created", `${id ? "Changed" : "Created"} job ${v.title} (${v.status})`, { type: "rec_job", id: jobId });
    refresh("/recruitment/admin/jobs", "/recruitment");
    return { id: jobId };
  }, id ? "Job saved." : v_status(input));
}
const v_status = (input: unknown) => ((input as { status?: string })?.status === "open" ? "Job published." : "Job saved as a draft.");

export async function setJobStatusAction(id: string, status: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const job = await getJob(uuid.parse(id));
    checkDepartment(u, job?.departmentId);
    const next = z.enum(REC_JOB_STATUSES).parse(status);
    await setJobStatus(job!.id, next);
    await audit(u, "status", `Set job ${job!.title} to ${next}`, { type: "rec_job", id: job!.id });
    refresh("/recruitment/admin/jobs", "/recruitment");
  }, "Job updated.");
}

export async function deleteJobAction(id: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const job = await getJob(uuid.parse(id));
    checkDepartment(u, job?.departmentId);
    await deleteJob(job!.id);
    await audit(u, "deleted", `Deleted job ${job!.title}`, { type: "rec_job", id: job!.id });
    refresh("/recruitment/admin/jobs", "/recruitment");
  }, "Job deleted.");
}

// ---- forms
export async function saveFormAction(id: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const u = await assertRecruiter();
    const v = formInput.parse(input);
    if (v.jobId) checkDepartment(u, (await getJob(v.jobId))?.departmentId);
    if (id) {
      const f = await getForm(uuid.parse(id));
      if (!f) throw new RecError("That form no longer exists.");
      if (f.departmentId) checkDepartment(u, f.departmentId);
    }
    const formId = await saveForm(id, v, u.id);
    await audit(u, id ? "changed" : "created", `${id ? "Changed" : "Created"} application form ${v.name}`, { type: "rec_form", id: formId });
    refresh("/recruitment/admin/forms");
    return { id: formId };
  }, "Form saved.");
}

/** Opens or closes a form at once: closed, its public link says applications are closed. */
export async function setFormActiveAction(id: string, active: boolean): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const f = await getForm(uuid.parse(id));
    if (!f) throw new RecError("That form no longer exists.");
    if (f.departmentId) checkDepartment(u, f.departmentId);
    await db.execute(sql`update rec_forms set is_active = ${!!active}, updated_at = now() where id = ${f.id}`);
    await audit(u, active ? "opened" : "closed", `${active ? "Opened" : "Closed"} application form ${f.name}`, { type: "rec_form", id: f.id });
    refresh("/recruitment/admin/forms", `/recruitment/admin/forms/${f.id}`);
  }, active ? "Form open: the link is taking applications." : "Form closed: the link now says applications are closed.");
}

export async function deleteFormAction(id: string): Promise<ActionResult<"deleted" | "deactivated">> {
  return run(async () => {
    const u = await assertRecruiter();
    const f = await getForm(uuid.parse(id));
    if (!f) throw new RecError("That form no longer exists.");
    if (f.departmentId) checkDepartment(u, f.departmentId);
    const r = await deleteForm(f.id);
    await audit(u, r, `${r === "deleted" ? "Deleted" : "Closed (it has submissions)"} application form ${f.name}`, { type: "rec_form", id: f.id });
    refresh("/recruitment/admin/forms");
    return r;
  });
}

// ---- candidates
export async function setStageAction(ids: string[], stage: string): Promise<ActionResult<{ moved: number }>> {
  return run(async () => {
    const u = await assertRecruiter();
    const list = z.array(uuid).min(1, "Select at least one candidate.").max(500).parse(ids);
    const s = stageInput.parse(stage) as RecStage;
    const moved = await setStage(list, s, actorOf(u), inDepartments(u, sql`c.department_id`));
    if (moved) await audit(u, "stage", `Moved ${moved} candidate${moved === 1 ? "" : "s"} to ${STAGE_LABEL[s]}`, list.length === 1 ? { type: "rec_candidate", id: list[0] } : undefined, { to: s, count: moved });
    refresh("/recruitment/admin/candidates", "/recruitment/admin/pipeline", ...list.map((i) => `/recruitment/admin/candidates/${i}`));
    return { moved };
  });
}

export async function addNoteAction(id: string, text: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const c = await candidateFor(u, id);
    await addNote(c.id, z.string().trim().min(1, "Write the note.").max(2000).parse(text), actorOf(u));
    await audit(u, "note", "Added a note to a candidate", { type: "rec_candidate", id: c.id });
    refresh(`/recruitment/admin/candidates/${c.id}`);
  }, "Note added.");
}

// ---- Add to HR Studio (a hired candidate becomes an HR Studio employee: lib/hr-link/employee.ts). HR (recruitment.admin) and the ERP Admin only.

/** A hired candidate, for HR / the ERP Admin: the same department check as everything else, and only once they are `hired`. */
async function hiredCandidate(u: SessionUser, id: string) {
  const c = await candidateFor(u, id);
  if (c.status !== "hired") throw new RecError("Only a hired candidate can be added to HR Studio. Move them to Hired first.");
  return c;
}

/** The joining date on the accepted offer, if there is one. */
async function acceptedJoining(candidateId: string): Promise<string | null> {
  const accepted = (await listOffers({ scope: sql`true`, candidateId })).filter((o) => o.status === "accepted");
  return accepted[0]?.joiningDate ?? null;
}

/** For the dialog: already in HR Studio, or HR Studio's own departments (the one with the candidate's department's name picked) and the joining date. */
export async function hrStudioChoicesAction(id: string): Promise<ActionResult<{ choices: HrStudioChoices; joiningDate: string; fromOffer: boolean }>> {
  return run(async () => {
    const u = await assertGlobal();
    const c = await hiredCandidate(u, id);
    const [{ hrStudioChoices }, { joiningDateFor }] = await Promise.all([import("@/lib/hr-link/employee"), import("@/lib/hr-link/rules")]);
    const offer = await acceptedJoining(c.id);
    return { choices: await hrStudioChoices({ email: c.email, recruitmentDepartment: c.department }), joiningDate: joiningDateFor(offer), fromOffer: !!offer };
  });
}

export async function addToHrStudioAction(id: string, input: unknown): Promise<ActionResult<{ state: "created" | "already"; employeeName: string; department: string }>> {
  return run(async () => {
    const u = await assertGlobal();
    const c = await hiredCandidate(u, id);
    const v = hrStudioInput.parse(input);
    const [{ addToHrStudio, syncAfterAdd }, { isIsoDay }] = await Promise.all([import("@/lib/hr-link/employee"), import("@/lib/hr-link/rules")]);
    if (!isIsoDay(v.joiningDate)) throw new RecError("Choose the joining date.");
    const r = await addToHrStudio({ name: c.name, email: c.email, phone: c.phone, jobTitle: c.jobTitle, department: v.department, joiningDate: v.joiningDate });
    if (!r.ok) throw new RecError(r.message);
    if (r.state === "created") {
      const synced = await syncAfterAdd(c.email);
      await logActivity({ candidateId: c.id, jobId: c.jobId, departmentId: c.departmentId, actor: actorOf(u), kind: "hr_studio", message: `Added to HR Studio as ${r.employeeName} (${r.department})`, details: { department: r.department, joiningDate: v.joiningDate } });
      await audit(u, "added to HR Studio", `Added ${c.name} to HR Studio (${r.department}, joining ${v.joiningDate})${synced ? `; Attendance sync: ${synced}` : ""}`, { type: "rec_candidate", id: c.id }, { department: r.department, joiningDate: v.joiningDate });
    }
    // No revalidatePath here on purpose: it would redraw the candidate's page behind the dialog, which then drops the button (the person is
    // in HR Studio now) and takes the dialog and its success message with it. The dialog refreshes the page when it is closed.
    return { state: r.state, employeeName: r.employeeName, department: r.department };
  });
}

/** Re-screen: runs the AI screening again (in the background; the page shows the result when it is done). */
export async function rescreenAction(id: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const c = await candidateFor(u, id);
    await db.execute(sql`update rec_candidates set ai_error = null where id = ${c.id}`);
    const r = await screenCandidate(c.id, actorOf(u));
    await audit(u, "screened", `Ran the AI screening again${r.ok ? "" : " (it did not produce a score)"}`, { type: "rec_candidate", id: c.id });
    refresh(`/recruitment/admin/candidates/${c.id}`, "/recruitment/admin/candidates");
    if (!r.ok) throw new RecError(r.error ?? "AI screening failed.");
  }, "Screened again.");
}

// ---- interviews
export async function searchPeopleAction(q: string): Promise<Person[]> {
  await assertRecruiter();
  const s = q.trim().slice(0, 80);
  return s.length >= 1 ? searchPeople(s, 8) : [];
}

export async function candidateOptionsAction(q: string): Promise<{ id: string; name: string; jobTitle: string; rounds: number; roundNames: string[]; done: number }[]> {
  const u = await assertRecruiter();
  const like = `%${q.trim().slice(0, 80).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return rowsOf<{ id: string; name: string; job_title: string; interview_rounds: number; round_names: string[]; done: number }>(await db.execute(sql`
    select c.id, c.name, j.title as job_title, j.interview_rounds, j.round_names,
      (select count(*)::int from rec_interviews i where i.candidate_id = c.id and i.status <> 'cancelled') as done
    from rec_candidates c join rec_jobs j on j.id = c.job_id
    where ${inDepartments(u, sql`c.department_id`)} and c.status not in ('hired', 'rejected') and (c.name ilike ${like} or c.email ilike ${like})
    order by c.created_at desc limit 12`)).map((r) => ({ id: r.id, name: r.name, jobTitle: r.job_title, rounds: r.interview_rounds, roundNames: Array.isArray(r.round_names) ? r.round_names : [], done: r.done }));
}

export async function scheduleInterviewAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const u = await assertRecruiter();
    const v = interviewInput.parse(input);
    await candidateFor(u, v.candidateId);
    if (!(await activePerson(v.interviewerId))) throw new RecError("Choose an interviewer from the ERP's people.");
    const id = await scheduleInterview(v, { ...actorOf(u), email: u.email });
    await audit(u, "scheduled", `Scheduled interview round ${v.roundNumber} (${v.roundName})`, { type: "rec_interview", id });
    refresh("/recruitment/admin/interviews", "/recruitment/admin/pipeline", `/recruitment/admin/candidates/${v.candidateId}`);
    return { id };
  }, "Interview scheduled. The interviewer and the candidate were told.");
}

export async function feedbackAction(id: string, input: unknown): Promise<ActionResult<{ lastRoundPassed: boolean; candidateId: string }>> {
  return run(async () => {
    const u = await assertRecruiter();
    const iv = await getInterview(uuid.parse(id));
    if (!iv) throw new RecError("That interview no longer exists.");
    checkDepartment(u, iv.departmentId);
    const fb = feedbackInput.parse(input);
    const r = await recordFeedback(iv.id, fb, actorOf(u));
    await audit(u, "feedback", `Recorded interview feedback (${fb.status === "no_show" ? "no show" : fb.outcome})`, { type: "rec_interview", id: iv.id });
    refresh("/recruitment/admin/interviews", `/recruitment/admin/candidates/${iv.candidateId}`);
    return r;
  }, "Feedback saved.");
}

export async function cancelInterviewAction(id: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const iv = await getInterview(uuid.parse(id));
    if (!iv) throw new RecError("That interview no longer exists.");
    checkDepartment(u, iv.departmentId);
    await cancelInterview(iv.id, actorOf(u));
    await audit(u, "cancelled", `Cancelled interview round ${iv.roundNumber} (${iv.roundName})`, { type: "rec_interview", id: iv.id });
    refresh("/recruitment/admin/interviews", `/recruitment/admin/candidates/${iv.candidateId}`);
  }, "Interview cancelled.");
}

// ---- offers
export async function createOfferAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const u = await assertRecruiter();
    const v = offerInput.parse(input);
    await candidateFor(u, v.candidateId);
    const id = await createOffer(v, actorOf(u));
    await audit(u, "created", "Drafted an offer", { type: "rec_offer", id });
    refresh("/recruitment/admin/offers", `/recruitment/admin/candidates/${v.candidateId}`);
    return { id };
  }, "Offer drafted. Generate the letter, then send it.");
}

async function offerFor(u: SessionUser, id: string) {
  const o = await getOffer(uuid.parse(id));
  if (!o) throw new RecError("That offer no longer exists.");
  checkDepartment(u, o.departmentId);
  return o;
}

export async function generateLetterAction(id: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const o = await offerFor(u, id);
    await generateLetter(o.id, actorOf(u));
    await audit(u, "letter", "Generated an offer letter", { type: "rec_offer", id: o.id });
    refresh("/recruitment/admin/offers", `/recruitment/admin/candidates/${o.candidateId}`);
  }, "Offer letter generated.");
}

export async function sendOfferAction(id: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const o = await offerFor(u, id);
    await sendOffer(o.id, actorOf(u));
    await audit(u, "sent", "Sent an offer to a candidate", { type: "rec_offer", id: o.id });
    refresh("/recruitment/admin/offers", "/recruitment/admin/pipeline", `/recruitment/admin/candidates/${o.candidateId}`);
  }, "Offer sent. The candidate can accept or decline from the link in the email.");
}

export async function withdrawOfferAction(id: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    const o = await offerFor(u, id);
    await withdrawOffer(o.id, actorOf(u));
    await audit(u, "withdrawn", "Withdrew an offer", { type: "rec_offer", id: o.id });
    refresh("/recruitment/admin/offers", `/recruitment/admin/candidates/${o.candidateId}`);
  }, "Offer withdrawn.");
}

// ---- settings (global recruiters)
export async function saveDepartmentAction(id: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const u = await assertGlobal();
    const v = departmentInput.parse(input);
    if (v.headUserId && !(await activePerson(v.headUserId))) throw new RecError("Choose the head from the ERP's people.");
    const d = await saveDepartment(id ? uuid.parse(id) : null, v);
    await audit(u, id ? "changed" : "created", `${id ? "Changed" : "Added"} department ${v.name}`, { type: "rec_department", id: d });
    refresh("/recruitment/admin/settings");
    return { id: d };
  }, "Department saved.");
}

export async function setDepartmentActiveAction(id: string, active: boolean): Promise<ActionResult> {
  return run(async () => {
    const u = await assertGlobal();
    await setDepartmentActive(uuid.parse(id), active);
    await audit(u, active ? "reactivated" : "deactivated", `${active ? "Reactivated" : "Deactivated"} a department`, { type: "rec_department", id });
    refresh("/recruitment/admin/settings", "/recruitment");
  }, active ? "Department reactivated." : "Department deactivated.");
}

export async function deleteDepartmentAction(id: string): Promise<ActionResult<"deleted" | "deactivated">> {
  return run(async () => {
    const u = await assertGlobal();
    const r = await deleteDepartment(uuid.parse(id));
    await audit(u, r, `${r === "deleted" ? "Deleted" : "Deactivated (it has jobs)"} a department`, { type: "rec_department", id });
    refresh("/recruitment/admin/settings");
    return r;
  });
}

/** Makes an ERP user a department's manager: they see that department's jobs, candidates, interviews and offers (they must hold "Use Recruitment" to open it). */
export async function addRecruiterAction(userId: string, departmentId: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertGlobal();
    const p = await activePerson(uuid.parse(userId));
    if (!p) throw new RecError("Choose a person from the ERP.");
    // The App Hub gave a department manager the module through this row alone; in the ERP a role must also let them open it.
    if (!(await canOpenRecruitment(p.id))) throw new RecError(`${p.name} cannot open Recruitment yet: give their role the "Use Recruitment" permission in Settings > Roles first.`);
    const dept = uuid.parse(departmentId);
    const [d] = rowsOf<{ id: string }>(await db.execute(sql`select id from rec_departments where id = ${dept} and is_active`));
    if (!d) throw new RecError("Choose an active department.");
    await addRecruiter(p.id, d.id, u.id);
    await audit(u, "manager added", `Made ${p.name} a department manager`, { type: "rec_department", id: d.id }, { userId: p.id });
    refresh("/recruitment/admin/settings");
  }, "Department manager added.");
}

export async function removeRecruiterAction(id: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertGlobal();
    await removeRecruiter(uuid.parse(id));
    await audit(u, "manager removed", "Removed a department manager", { type: "rec_dept_admin", id });
    refresh("/recruitment/admin/settings");
  }, "Access removed.");
}

export async function saveRoundNamesAction(names: string[]): Promise<ActionResult> {
  return run(async () => {
    const u = await assertGlobal();
    const list = z.array(z.string().trim().min(1).max(60)).max(30).parse(names.filter((n) => n.trim()));
    await saveRoundNames([...new Set(list)]);
    await audit(u, "changed", "Changed the interview round names", { type: "rec_settings", id: "round_names" });
    refresh("/recruitment/admin/settings");
  }, "Round names saved.");
}

export async function saveEmailTemplatesAction(input: Record<string, EmailTemplate>): Promise<ActionResult> {
  return run(async () => {
    const u = await assertGlobal();
    const t = z.object({ subject: z.string().trim().min(1, "Every email needs a subject.").max(200), body: z.string().trim().min(1, "Every email needs a body.").max(5000) });
    const out = Object.fromEntries(EMAIL_KEYS.map((k) => [k, t.parse(input[k])])) as Record<EmailKey, EmailTemplate>;
    await saveEmailTemplates(out);
    await audit(u, "changed", "Changed the candidate email templates", { type: "rec_settings", id: "email_templates" });
    refresh("/recruitment/admin/settings");
  }, "Email templates saved.");
}

// ---- notices (ERP addition: the App Hub's bell was the hub's own)
/** Marks one notice, or all of the person's unread ones, as read. Only their own rows can be touched. */
export async function markNoticesReadAction(id?: string): Promise<ActionResult> {
  return run(async () => {
    const u = await assertRecruiter();
    await markNoticesRead(u.id, id);
    refresh("/recruitment/admin/notifications");
  });
}
