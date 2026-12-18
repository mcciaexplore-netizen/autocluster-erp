import "server-only";
import { sql } from "drizzle-orm";
import { db, rowsOf } from "./db";
import { hrAdmins, notify, orgName, recruitersFor, replyToAddress, sendMail, siteUrl } from "./host-adapter";
import { fill, getEmailTemplates, type EmailKey } from "./settings";
import { logActivity } from "./activity";
import { icsAttachment } from "./ics";
import type { EmailButton } from "./email-layout";
import type { MailAttachment } from "./host/mail";

/**
 * What Recruitment tells people: the bell (hr_notifications) and email for staff (department managers, HR, interviewers), and the editable
 * templates (Recruitment → Settings → Email Templates) for candidates, who have no account. Every email goes out in the organisation's layout
 * with a plain-text version, from SMTP_FROM (else SMTP_FROM_EMAIL), with replies to REC_MAIL_REPLY_TO (else the organisation's email in Settings).
 * None of this can fail the action that caused it.
 *
 * Candidates hear when: they apply, are shortlisted, have an interview scheduled, are selected (moved to Hired), are sent an offer, or are
 * rejected. Staff hear of a new application at once by bell, and by email once the AI has screened it (so the email has the score).
 */

type Cand = { id: string; name: string; email: string; jobId: string; departmentId: string };
type Job = { title: string; department: string };

const dateOf = (d: Date) => d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const timeOf = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
const longDate = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

/** The candidate's reference, as their emails show it: REC- and the first 8 characters of their id (Candidates' search finds it). */
export const referenceOf = (candidateId: string) => `REC-${candidateId.slice(0, 8).toUpperCase()}`;

/** One candidate email from its template; recorded on the candidate's timeline. */
export async function emailCandidate(c: Cand, key: EmailKey, values: Record<string, string | null | undefined>, button?: EmailButton | null, attachments?: MailAttachment[], buttons?: Record<string, EmailButton | null>): Promise<void> {
  try {
    const t = (await getEmailTemplates())[key];
    const all = { candidate: c.name, organisation: await orgName(), reply_to: await replyToAddress(), reference: referenceOf(c.id), ...values };
    const subject = fill(t.subject, all);
    const result = await sendMail(c.email, subject, fill(t.body, all), { button, buttons, attachments });
    await logActivity({ candidateId: c.id, jobId: c.jobId, departmentId: c.departmentId, kind: "email",
      message: result === "sent" ? `Email sent: ${subject}` : `Email not sent (${result === "not_configured" ? "email is not set up" : "sending failed"}): ${subject}` });
  } catch {
    // never fails the action
  }
}

/** A new application: the candidate's "thank you" email, and a bell for the department's managers and HR. The staff email follows the screening. */
export async function applicationReceived(c: Cand, job: Job, appliedAt = new Date()): Promise<void> {
  const recruiters = await recruitersFor(c.departmentId);
  const link = `/recruitment/admin/candidates/${c.id}`;
  await notify(recruiters.map((p) => ({ userId: p.id, title: `New application from ${c.name} for ${job.title}`, body: job.department, link, key: `applied:${c.id}:${p.id}` })));
  await emailCandidate(c, "application_received", { job: job.title, department: job.department, date: dateOf(appliedAt) });
}

/**
 * The staff email about a new application, sent after the AI screening has run (or failed), so it can carry the score: to the
 * department's managers and HR. Never throws.
 */
export async function applicationEmailToStaff(candidateId: string): Promise<void> {
  try {
    const [c] = rowsOf<{ id: string; name: string; email: string; phone: string; department_id: string; job_title: string; department: string; ai_score: number | null; ai_recommendation: string | null; ai_error: string | null }>(await db.execute(sql`
      select c.id, c.name, c.email, c.phone, c.department_id, c.ai_score, c.ai_recommendation, c.ai_error, j.title as job_title, d.name as department
      from rec_candidates c join rec_jobs j on j.id = c.job_id join rec_departments d on d.id = c.department_id where c.id = ${candidateId}`));
    if (!c) return;
    const url = `${siteUrl()}/recruitment/admin/candidates/${c.id}`;
    const score = c.ai_score != null ? `${c.ai_score}/100 (AI recommends: ${c.ai_recommendation ?? "–"})` : c.ai_error ? `not available (${c.ai_error})` : "not screened yet";
    const body = `A new application has arrived for ${c.job_title} (${c.department}).

• Candidate: ${c.name}
• Email: ${c.email}
• Phone: ${c.phone}
• AI score: ${score}
• Reference: ${referenceOf(c.id)}

[[button]]

This email went to the department's managers and the HR team.`;
    const people = await recruitersFor(c.department_id);
    await Promise.all(people.map((p) => sendMail(p.email, `New application — ${c.job_title}`, body, { button: { label: "View in the ERP →", url } })));
  } catch {
    // never fails anything
  }
}

type IvInfo = {
  id: string; roundName: string; roundNumber: number; roundTotal: number; scheduledAt: Date; durationMinutes: number;
  meetingType: "google_meet" | "other" | "in_person"; location: string | null; joinLink: string | null;
  /** The calendar file (ics.ts), attached to every email; "Add to Calendar" opens the Google event when there is one, else the same file. */
  ics: string; calendarUrl: string | null;
  /** Google Calendar has already invited the guests itself (its own email). */
  googleInvited: boolean;
};

const TYPE_LABEL = { google_meet: "Google Meet", other: "Online", in_person: "In person" } as const;

/**
 * An interview was scheduled: the interviewer gets a bell, and the interviewer, the person who scheduled it (HR) and the candidate get an
 * email. Every email has "Join Google Meet" (green, online interviews), "Add to Calendar", and the calendar file attached as a backup.
 */
export async function interviewScheduled(c: Cand, job: Job, iv: IvInfo, interviewer: { id: string; email: string; name: string }, hr: { email: string; name: string } | null = null): Promise<void> {
  const when = `${dateOf(iv.scheduledAt)}, ${timeOf(iv.scheduledAt)}`;
  const title = `Interview scheduled: ${c.name} for ${job.title} on ${when}`;
  const link = `/recruitment/admin/candidates/${c.id}?tab=interviews`;
  await notify([{ userId: interviewer.id, title, body: `${iv.roundName}, ${iv.durationMinutes} min`, link, key: `interview:${iv.id}:${iv.scheduledAt.getTime()}` }]);
  const attachments = [icsAttachment(iv.ics)];
  const online = iv.meetingType !== "in_person";
  const buttons = {
    join: online && iv.joinLink ? { label: iv.meetingType === "google_meet" ? "Join Google Meet →" : "Join Meeting →", url: iv.joinLink, tone: "green" as const } : null,
    calendar: iv.calendarUrl ? { label: "Add to Calendar", url: iv.calendarUrl } : null,
  };
  const where = online ? `• Meeting link: ${iv.joinLink ?? "to follow"}` : `• Location: ${iv.location ?? "to be confirmed"}`;
  const staffText = `${iv.roundName} (round ${iv.roundNumber} of ${Math.max(iv.roundTotal, iv.roundNumber)}) with ${c.name} for ${job.title} (${job.department}).

• When: ${when} (India time), ${iv.durationMinutes} minutes
• Type: ${TYPE_LABEL[iv.meetingType]}
• Interviewer: ${interviewer.name}
${where}

[[button:join]]

[[button:calendar]]

${iv.googleInvited ? "Google Calendar has also sent you its invitation. " : ""}The calendar file is attached (interview.ics). The candidate's profile: ${siteUrl()}${link}`;
  await sendMail(interviewer.email, title, staffText, { buttons, attachments });
  if (hr) await sendMail(hr.email, title, staffText, { buttons, attachments });
  await emailCandidate(c, "interview_scheduled", {
    job: job.title, department: job.department, round: iv.roundName, round_number: String(iv.roundNumber), round_total: String(Math.max(iv.roundTotal, iv.roundNumber)),
    date: dateOf(iv.scheduledAt), time: `${timeOf(iv.scheduledAt)} (India time)`, duration: String(iv.durationMinutes), interviewer: interviewer.name,
    location: online ? null : iv.location, link: online ? iv.joinLink : null,
  }, null, attachments, buttons);
}

/** An interview was cancelled: the interviewer and the candidate are told, with a cancellation file that removes it from their calendars. */
export async function interviewCancelled(c: Cand, job: Job, iv: { id: string; roundName: string; scheduledAt: Date; ics: string }, interviewer: { id: string; email: string; name: string }): Promise<void> {
  const when = `${dateOf(iv.scheduledAt)}, ${timeOf(iv.scheduledAt)}`;
  const attachments = [icsAttachment(iv.ics, true)];
  await notify([{ userId: interviewer.id, title: `Interview cancelled: ${c.name} for ${job.title} on ${when}`, link: `/recruitment/admin/candidates/${c.id}?tab=interviews`, key: `interview-cancel:${iv.id}` }]);
  await sendMail(interviewer.email, `Interview cancelled: ${c.name} — ${job.title}`, `The ${iv.roundName} with ${c.name} for ${job.title} on ${when} (India time) has been cancelled.

Opening the attached file (interview-cancelled.ics) removes it from your calendar.`, { attachments });
  try {
    const org = await orgName();
    const subject = `Interview cancelled — ${job.title} at ${org}`;
    const result = await sendMail(c.email, subject, `Dear ${c.name},

Your ${iv.roundName} for the position of ${job.title} on ${when} (India time) has been cancelled. We will be in touch about a new time.

Opening the attached file (interview-cancelled.ics) removes it from your calendar.

Best regards,
${org} HR Team`, { attachments });
    await logActivity({ candidateId: c.id, jobId: c.jobId, departmentId: c.departmentId, kind: "email", message: result === "sent" ? `Email sent: ${subject}` : `Email not sent: ${subject}` });
  } catch {
    // never fails the action
  }
}

export async function offerSent(c: Cand, job: Job, o: { salary: string; joining: string; expires: string; token: string }): Promise<void> {
  await emailCandidate(c, "offer_sent", { job: job.title, department: job.department, salary: o.salary, joining: longDate(o.joining), expires: longDate(o.expires), link: `${siteUrl()}/offer/${o.token}` },
    { label: "View & Respond to Offer →", url: `${siteUrl()}/offer/${o.token}` });
}

export async function offerAnswered(c: Cand, job: Job, accepted: boolean): Promise<void> {
  const people = [...new Map([...(await recruitersFor(c.departmentId)), ...(await hrAdmins())].map((p) => [p.id, p])).values()];
  const title = accepted ? `${c.name} accepted the offer for ${job.title}` : `${c.name} declined the offer for ${job.title}`;
  await notify(people.map((p) => ({ userId: p.id, title, body: job.department, link: `/recruitment/admin/candidates/${c.id}`, key: `offer:${c.id}:${accepted ? "yes" : "no"}:${p.id}` })));
}

