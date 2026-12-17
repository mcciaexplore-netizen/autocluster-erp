import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { logActivity } from "./activity";
import { db, rowsOf } from "./db";
import { RecError } from "./dal";
import { randomBytes } from "node:crypto";
import { activePerson, peopleByIds, senderAddress, siteUrl, type Person } from "./host-adapter";
import { buildIcs, eventDescription, eventTitle, type IcsInterview } from "./ics";
import { createInterviewEvent, deleteInterviewEvent, googleCalendarConfigured, googleCanInvite, GoogleCalendarError } from "./google-calendar";
import { interviewCancelled, interviewScheduled } from "./notify";
import type { RecInterviewStatus, RecOutcome, RecStage } from "./rec.manifest";
import { getCandidate } from "./candidates";
import { istLocal } from "./validation";

export type MeetingType = "google_meet" | "other" | "in_person";
export type InterviewRow = {
  id: string; candidateId: string; candidateName: string; candidateEmail: string; jobId: string; jobTitle: string; departmentId: string; department: string;
  roundNumber: number; roundName: string; scheduledAt: Date; durationMinutes: number; interviewerId: string; interviewerName: string; interviewerEmail: string | null;
  meetingType: MeetingType; location: string | null; meetingLink: string | null; notes: string | null;
  /** The link to join an online interview: the Google Meet link, else the pasted one. */
  joinLink: string | null; googleEventId: string | null; googleEventLink: string | null;
  status: RecInterviewStatus; feedback: string | null; rating: number | null; outcome: RecOutcome | null; jobRounds: number; candidateStatus: RecStage;
  calendarToken: string | null; calendarSequence: number;
};

const SELECT = sql`select i.*, c.name as candidate_name, c.email as candidate_email, c.department_id, c.status as candidate_status, j.title as job_title,
  j.interview_rounds, d.name as department
  from rec_interviews i join rec_candidates c on c.id = i.candidate_id join rec_jobs j on j.id = i.job_id join rec_departments d on d.id = c.department_id`;

async function withNames(rows: Record<string, unknown>[]): Promise<InterviewRow[]> {
  const people = await peopleByIds(rows.map((r) => r.interviewer_id as string));
  return rows.map((x) => ({
    id: String(x.id), candidateId: String(x.candidate_id), candidateName: String(x.candidate_name), candidateEmail: String(x.candidate_email), jobId: String(x.job_id),
    jobTitle: String(x.job_title), departmentId: String(x.department_id), department: String(x.department), roundNumber: Number(x.round_number), roundName: String(x.round_name),
    scheduledAt: new Date(x.scheduled_at as string), durationMinutes: Number(x.duration_minutes), interviewerId: String(x.interviewer_id),
    interviewerName: people.get(String(x.interviewer_id))?.name ?? "Former staff", interviewerEmail: people.get(String(x.interviewer_id))?.email ?? null,
    meetingType: (x.meeting_type as MeetingType) ?? (x.meeting_link ? "other" : "in_person"), location: (x.location as string) ?? null, meetingLink: (x.meeting_link as string) ?? null,
    joinLink: ((x.google_meet_link as string) ?? null) || ((x.meeting_link as string) ?? null), googleEventId: (x.google_event_id as string) ?? null, googleEventLink: (x.google_event_link as string) ?? null,
    notes: (x.notes as string) ?? null, status: x.status as RecInterviewStatus, calendarToken: (x.calendar_token as string) ?? null, calendarSequence: Number(x.calendar_sequence ?? 0),
    feedback: (x.feedback as string) ?? null, rating: x.rating == null ? null : Number(x.rating), outcome: (x.outcome as RecOutcome) ?? null,
    jobRounds: Number(x.interview_rounds ?? 1), candidateStatus: x.candidate_status as RecStage,
  }));
}

export async function listInterviews(f: { scope: SQL; from?: Date; to?: Date; status?: string; candidateId?: string }): Promise<InterviewRow[]> {
  const c: SQL[] = [f.scope];
  if (f.from) c.push(sql`i.scheduled_at >= ${f.from}`);
  if (f.to) c.push(sql`i.scheduled_at < ${f.to}`);
  if (f.status) c.push(sql`i.status = ${f.status}`);
  if (f.candidateId) c.push(sql`i.candidate_id = ${f.candidateId}`);
  const order = f.candidateId ? sql`i.round_number, i.scheduled_at` : sql`i.scheduled_at`;
  return withNames(rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where ${sql.join(c, sql` and `)} order by ${order} limit 1000`)));
}

export async function getInterview(id: string): Promise<InterviewRow | null> {
  const [x] = await withNames(rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where i.id = ${id}`)));
  return x ?? null;
}

/**
 * Schedules a round: the candidate moves to Interview (if they were earlier in the pipeline), the interviewer gets a bell and an email, and
 * the candidate an email. The time must be in the future.
 */
/** The interview as a calendar event (see ics.ts): an invitation, or with `cancelled` the cancellation that removes it. */
export function interviewCalendar(iv: InterviewRow, interviewer: Pick<Person, "name" | "email">, cancelled = iv.status === "cancelled"): string {
  const e: IcsInterview = {
    id: iv.id, sequence: iv.calendarSequence, cancelled, start: iv.scheduledAt, durationMinutes: iv.durationMinutes,
    candidate: { name: iv.candidateName, email: iv.candidateEmail }, interviewer, job: iv.jobTitle, department: iv.department, roundName: iv.roundName,
    roundNumber: iv.roundNumber, roundTotal: iv.jobRounds, meetingType: iv.meetingType, location: iv.location, meetingLink: iv.joinLink, organizerEmail: senderAddress(),
    // Google Calendar's own event, when there is one: the file then updates that event instead of adding a second one.
    uid: iv.googleEventId ? `${iv.googleEventId}@google.com` : null,
  };
  return buildIcs(e);
}

/** The "Add to Calendar" address of an interview (works without signing in: the token is the key). */
export const calendarUrl = (token: string) => `${siteUrl()}/api/recruitment/interview/${token}/ics`;

export async function interviewByCalendarToken(token: string): Promise<InterviewRow | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const [x] = await withNames(rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where i.calendar_token = ${token}`)));
  return x ?? null;
}

/**
 * Schedules a round. With Google Calendar connected an event is created first (with a Meet link for a Google Meet interview), and Google
 * invites the interviewer, the candidate and the person scheduling; if that fails nothing is saved and the reason is shown. Then the
 * interview is saved, the candidate moves to Interview, and our own emails go out (Join / Add to Calendar buttons and the calendar file).
 */
export async function scheduleInterview(v: { candidateId: string; roundNumber: number; roundName: string; scheduledAt: string; durationMinutes: number; interviewerId: string; meetingType: MeetingType; location: string | null; meetingLink: string | null; notes: string | null }, actor: { id: string; name: string; email?: string }): Promise<string> {
  const c = await getCandidate(v.candidateId);
  if (!c) throw new RecError("That candidate no longer exists.");
  if (c.status === "hired" || c.status === "rejected") throw new RecError(`${c.name} is ${c.status}: reopen them before scheduling.`);
  const at = istLocal(v.scheduledAt);
  if (!at || at.getTime() < Date.now() - 5 * 60_000) throw new RecError("Choose a date and time in the future.");
  const interviewer = await activePerson(v.interviewerId);
  if (!interviewer) throw new RecError("Choose an interviewer from the ERP's people.");
  const google = googleCalendarConfigured();
  if (v.meetingType === "google_meet" && !googleCanInvite()) throw new RecError("Google Meet links need Google Calendar connected (GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and GOOGLE_OAUTH_REFRESH_TOKEN: see RECRUITMENT-INTEGRATION.md). Choose \"Other link\" or \"In person\".");
  const location = v.meetingType === "in_person" ? v.location : null;
  const pasted = v.meetingType === "other" ? v.meetingLink : null;
  let g: Awaited<ReturnType<typeof createInterviewEvent>> | null = null;
  if (google) {
    const shape = {
      candidate: { name: c.name, email: c.email }, job: c.jobTitle, department: c.department, roundName: v.roundName, roundNumber: v.roundNumber,
      roundTotal: c.interviewRounds, durationMinutes: v.durationMinutes, meetingType: v.meetingType, location, meetingLink: pasted ?? "(the Google Meet link of this event)",
    } as const;
    try {
      g = await createInterviewEvent({
        summary: eventTitle(shape),
        description: eventDescription({ ...shape, id: "", sequence: 0, start: at, interviewer, organizerEmail: null }).replace("Scheduled by HR via the ERP", "Scheduled via the ERP"),
        start: at, durationMinutes: v.durationMinutes, location: location ?? pasted, meet: v.meetingType === "google_meet",
      });
    } catch (e) {
      if (e instanceof GoogleCalendarError) throw new RecError(e.message);
      throw e;
    }
  }
  const [r] = rowsOf<{ id: string }>(await db.execute(sql`
    insert into rec_interviews (candidate_id, job_id, round_number, round_name, scheduled_at, duration_minutes, interviewer_id, meeting_type, location, meeting_link,
      google_meet_link, google_event_id, google_event_link, notes, calendar_token, created_by)
    values (${c.id}, ${c.jobId}, ${v.roundNumber}, ${v.roundName}, ${at}, ${v.durationMinutes}, ${interviewer.id}, ${v.meetingType}, ${location}, ${pasted},
      ${g?.meetLink ?? null}, ${g?.id ?? null}, ${g?.htmlLink ?? null}, ${v.notes}, ${randomBytes(18).toString("base64url")}, ${actor.id}) returning id`));
  await db.execute(sql`update rec_candidates set status = 'interview', status_changed_at = now(), updated_at = now() where id = ${c.id} and status in ('new', 'screening', 'shortlisted')`);
  await logActivity({ candidateId: c.id, jobId: c.jobId, departmentId: c.departmentId, actor, kind: "interview", message: `${v.roundName} scheduled with ${interviewer.name}` });
  const iv = await getInterview(r.id);
  if (iv) {
    await interviewScheduled({ id: c.id, name: c.name, email: c.email, jobId: c.jobId, departmentId: c.departmentId }, { title: c.jobTitle, department: c.department },
      { id: iv.id, roundName: iv.roundName, roundNumber: iv.roundNumber, roundTotal: iv.jobRounds, scheduledAt: iv.scheduledAt, durationMinutes: iv.durationMinutes,
        meetingType: iv.meetingType, location: iv.location, joinLink: iv.joinLink, ics: interviewCalendar(iv, interviewer),
        // Our calendar file: the Google event has no guests, so only the connected account could open its page.
        calendarUrl: iv.calendarToken ? calendarUrl(iv.calendarToken) : null,
        googleInvited: false },
      interviewer, actor.email && actor.email.toLowerCase() !== interviewer.email.toLowerCase() ? { email: actor.email, name: actor.name } : null);
  }
  return r.id;
}

/** Feedback after the interview. Returns whether this was a pass in the job's last round (the page then offers "Make offer"). */
export async function recordFeedback(id: string, v: { feedback: string; rating: number; outcome: RecOutcome; status: "completed" | "no_show" }, actor: { id: string; name: string }): Promise<{ lastRoundPassed: boolean; candidateId: string }> {
  const iv = await getInterview(id);
  if (!iv) throw new RecError("That interview no longer exists.");
  if (iv.status === "cancelled") throw new RecError("This interview was cancelled.");
  await db.execute(sql`update rec_interviews set feedback = ${v.feedback}, rating = ${v.rating}, outcome = ${v.outcome}, status = ${v.status}, updated_at = now() where id = ${id}`);
  await logActivity({ candidateId: iv.candidateId, jobId: iv.jobId, departmentId: iv.departmentId, actor, kind: "feedback",
    message: v.status === "no_show" ? `${iv.roundName}: no show` : `${iv.roundName}: ${v.outcome} (${v.rating}/5)` });
  return { lastRoundPassed: v.status === "completed" && v.outcome === "pass" && iv.roundNumber >= iv.jobRounds, candidateId: iv.candidateId };
}

export async function cancelInterview(id: string, actor: { id: string; name: string }): Promise<void> {
  const iv = await getInterview(id);
  if (!iv) throw new RecError("That interview no longer exists.");
  const changed = rowsOf<{ id: string }>(await db.execute(sql`update rec_interviews set status = 'cancelled', calendar_sequence = calendar_sequence + 1, updated_at = now()
    where id = ${id} and status = 'scheduled' returning id`));
  await logActivity({ candidateId: iv.candidateId, jobId: iv.jobId, departmentId: iv.departmentId, actor, kind: "interview", message: `${iv.roundName} cancelled` });
  if (!changed.length) return;
  // Google Calendar's event is deleted (Google tells its guests); a failure there is logged, the interview stays cancelled here.
  if (iv.googleEventId && googleCalendarConfigured()) {
    await deleteInterviewEvent(iv.googleEventId).catch((e) => console.error(`[recruitment] Google event not deleted: ${e instanceof Error ? e.message : "unknown"}`));
  }
  // The interviewer and the candidate are told, with a cancellation file that removes the event from their calendars.
  const now = await getInterview(id);
  const interviewer = (await peopleByIds([iv.interviewerId])).get(iv.interviewerId);
  if (now && interviewer) {
    await interviewCancelled({ id: iv.candidateId, name: iv.candidateName, email: iv.candidateEmail, jobId: iv.jobId, departmentId: iv.departmentId }, { title: iv.jobTitle, department: iv.department },
      { id: iv.id, roundName: iv.roundName, scheduledAt: iv.scheduledAt, ics: interviewCalendar(now, interviewer, true) }, interviewer);
  }
}
