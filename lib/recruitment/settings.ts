import "server-only";
import { sql } from "drizzle-orm";
import { db, rowsOf } from "./db";

/**
 * Recruitment settings (rec_settings, key → JSON): the round names offered when scheduling, and the six candidate emails. An email
 * template is a subject and a body with {placeholders}: {candidate}, {job}, {department}, {date}, {reference}, {round}, {round_number},
 * {round_total}, {time}, {duration}, {interviewer}, {location}, {link}, {salary}, {joining}, {expires}, {organisation} (the organisation's name from
 * Settings > Organisation profile). A line with a placeholder that has
 * no value for that email is left out (so an interview's "Location" or "Meeting link" line shows only when there is one). Lines starting
 * with "• " become a list; a line that is exactly [[button]] becomes the email's button (the offer link); in the interview email [[button:join]] is "Join Google Meet" (online only) and [[button:calendar]] "Add to Calendar". The emails go out in the
 * organisation's layout (email-layout.ts).
 */

export const EMAIL_KEYS = ["application_received", "shortlisted", "interview_scheduled", "hired", "offer_sent", "rejected"] as const;
export type EmailKey = (typeof EMAIL_KEYS)[number];
export type EmailTemplate = { subject: string; body: string };

export const EMAIL_LABEL: Record<EmailKey, string> = {
  application_received: "Application received",
  shortlisted: "Shortlisted",
  interview_scheduled: "Interview scheduled",
  hired: "Selected / hired",
  offer_sent: "Offer sent",
  rejected: "Rejected",
};

const SIGN = "Best regards,\n{organisation} HR Team";

export const DEFAULT_EMAILS: Record<EmailKey, EmailTemplate> = {
  application_received: {
    subject: "Thank you for applying to {organisation}",
    body: `Dear {candidate},

Thank you for applying for the position of {job} at {organisation}.

We have received your application and our team will review it shortly.

Application details:
• Position: {job}
• Department: {department}
• Applied on: {date}
• Reference ID: {reference}

We will contact you within 5-7 business days regarding the next steps.

${SIGN}`,
  },
  shortlisted: {
    subject: "Your application has been shortlisted — {organisation}",
    body: `Dear {candidate},

We are pleased to inform you that your application for the position of {job} at {organisation} has been shortlisted.

Our team was impressed with your profile and would like to move forward with the next steps in our recruitment process.

We will be in touch shortly with details about the interview schedule.

Position: {job}
Department: {department}

${SIGN}`,
  },
  interview_scheduled: {
    subject: "Interview scheduled — {job} at {organisation}",
    body: `Dear {candidate},

Your interview for the position of {job} has been scheduled.

Interview details:
• Round: {round} (Round {round_number} of {round_total})
• Date: {date}
• Time: {time}
• Duration: {duration} minutes
• Interviewer: {interviewer}
• Location: {location}
• Meeting link: {link}

[[button:join]]

[[button:calendar]]

The calendar invitation is attached too.

Please be available 5 minutes before the scheduled time.

If you need to reschedule, please reply to this email.

${SIGN}`,
  },
  hired: {
    subject: "Congratulations! You have been selected — {organisation}",
    body: `Dear {candidate},

We are delighted to inform you that you have been selected for the position of {job} at {organisation}.

Congratulations on this achievement!

Our HR team will be in touch shortly with:
• Your offer letter
• Joining date and formalities
• Documents required

Position: {job}
Department: {department}

We look forward to welcoming you to the {organisation} family.

${SIGN}`,
  },
  offer_sent: {
    subject: "Job offer from {organisation} — {job}",
    body: `Dear {candidate},

We are pleased to extend an offer of employment for the position of {job} at {organisation}.

Please review your offer letter using the link below:

[[button]]

Offer details:
• Position: {job}
• Department: {department}
• Salary: ₹{salary} per annum
• Joining Date: {joining}
• Offer valid until: {expires}

Please accept or decline the offer before the expiry date.

${SIGN}`,
  },
  rejected: {
    subject: "Update on your application — {organisation}",
    body: `Dear {candidate},

Thank you for your interest in the position of {job} at {organisation} and for taking the time to apply.

After careful consideration, we regret to inform you that we will not be moving forward with your application at this time.

We appreciate the effort you put into the application process and encourage you to apply for future openings that match your profile.

We wish you the very best in your career journey.

${SIGN}`,
  },
};

export const DEFAULT_ROUND_NAMES = ["HR Round", "Technical Round", "Director Round"];

async function read<T>(key: string): Promise<T | null> {
  const [r] = rowsOf<{ value: T }>(await db.execute(sql`select value from rec_settings where key = ${key}`));
  return r?.value ?? null;
}
async function write(key: string, value: unknown): Promise<void> {
  await db.execute(sql`insert into rec_settings (key, value) values (${key}, ${JSON.stringify(value)}::jsonb)
    on conflict (key) do update set value = excluded.value, updated_at = now()`);
}

export async function getRoundNames(): Promise<string[]> {
  const v = await read<string[]>("round_names");
  return Array.isArray(v) && v.length ? v : DEFAULT_ROUND_NAMES;
}
export const saveRoundNames = (names: string[]) => write("round_names", names);

export async function getEmailTemplates(): Promise<Record<EmailKey, EmailTemplate>> {
  const v = (await read<Partial<Record<EmailKey, EmailTemplate>>>(EMAIL_SETTING)) ?? {};
  return Object.fromEntries(EMAIL_KEYS.map((k) => [k, v[k]?.subject && v[k]?.body ? v[k] : DEFAULT_EMAILS[k]])) as Record<EmailKey, EmailTemplate>;
}
/** Where saved templates live. Version 2 (December 2026): the App Hub's HR wording above replaced the first texts, so earlier saves do not override it. */
const EMAIL_SETTING = "email_templates_v2";
export const saveEmailTemplates = (t: Record<EmailKey, EmailTemplate>) => write(EMAIL_SETTING, t);

/** Fills a template's {placeholders}; a line with a placeholder that has no value is dropped. */
export function fill(text: string, values: Record<string, string | null | undefined>): string {
  return text
    .split("\n")
    .map((line) => {
      const names = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      if (names.some((k) => !values[k])) return null; // a line about something this email does not have
      return line.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
    })
    .filter((l): l is string => l !== null)
    .join("\n");
}
