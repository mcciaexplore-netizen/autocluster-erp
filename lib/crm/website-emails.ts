/**
 * Emails about website enquiries. Visitor emails are editable in Settings > Website.
 * Placeholders: {contact_name} {company} {reference} {topic} {stage} {org_name}
 * Pure: used by the app, the scheduled job and the tests.
 */

export const DEFAULT_WEBSITE_ACK_SUBJECT = "We have received your enquiry ({reference})";

export const DEFAULT_WEBSITE_ACK_BODY = `Dear {contact_name},

Thank you for contacting {org_name} about {topic}.

We have received your enquiry. Your reference is {reference}. Please quote it if you write or call us.

Our team will get back to you soon.

{org_name}`;

export const DEFAULT_WEBSITE_STAGE_SUBJECT = "Update on your enquiry {reference}";

export const DEFAULT_WEBSITE_STAGE_BODY = `Dear {contact_name},

Your enquiry {reference} with {org_name} about {topic} is now: {stage}.

If you have any questions, please reply to this email or call us.

{org_name}`;

export const WEBSITE_EMAIL_PLACEHOLDERS = ["{contact_name}", "{company}", "{reference}", "{topic}", "{stage}", "{org_name}"] as const;

export type WebsiteEmailValues = { contact_name: string; company: string; reference: string; topic: string; stage: string; org_name: string };

/** Replaces {placeholders} with values. Unknown placeholders are left as they are. */
export function fillWebsiteEmail(template: string, values: Partial<WebsiteEmailValues>): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => {
    const v = values[key as keyof WebsiteEmailValues];
    return v == null ? m : v;
  });
}

/** What the visitor sees as their stage (the stage name is internal wording; Won/Lost read better as these). */
export function visitorStageText(stage: { name: string; type: "OPEN" | "WON" | "LOST" }): string {
  if (stage.type === "WON") return "confirmed";
  if (stage.type === "LOST") return "closed";
  return stage.name.toLowerCase();
}

// ---- To the team (fixed wording) -------------------------------------------------------------------

export function teamNoticeEmail(v: { reference: string; topic: string; company: string; contactName: string; department: string | null; link: string }) {
  return {
    subject: `New website enquiry ${v.reference}: ${v.topic}`,
    text: [
      `A new enquiry came in from the website.`,
      ``,
      `Reference: ${v.reference}`,
      `Topic: ${v.topic}`,
      `Company: ${v.company}`,
      `Contact: ${v.contactName}`,
      `Department: ${v.department ?? "Not set (check the routing)"}`,
      ``,
      `Open it in the ERP: ${v.link}`,
    ].join("\n"),
  };
}

export function noUpdateReminderEmail(v: { reference: string; topic: string; company: string; hours: number; link: string }) {
  return {
    subject: `Reminder: website enquiry ${v.reference} has had no update for ${v.hours} hours`,
    text: [
      `This website enquiry is still in the first stage, ${v.hours} hours after it came in.`,
      ``,
      `Reference: ${v.reference}`,
      `Topic: ${v.topic}`,
      `Company: ${v.company}`,
      ``,
      `Please contact the visitor and move the enquiry on: ${v.link}`,
    ].join("\n"),
  };
}
