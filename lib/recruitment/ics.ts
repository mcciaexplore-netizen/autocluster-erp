/**
 * Interview calendar files (iCalendar, RFC 5545): attached to the interview emails and downloadable from the "Add to Calendar" link. They
 * open in Google Calendar, Outlook, Apple Calendar and any other calendar app; no account or API key is involved.
 *
 * One event per interview, always with the same UID (<interview id>@recruitment.erp), so a later file replaces the earlier one in the
 * calendar: a cancellation (METHOD:CANCEL, STATUS:CANCELLED, a higher SEQUENCE) removes the event. Times are UTC. Lines end in CRLF and
 * are folded at 75 bytes, and text is escaped, as the standard requires.
 */

export type IcsInterview = {
  id: string; sequence: number; cancelled?: boolean;
  start: Date; durationMinutes: number;
  candidate: { name: string; email: string };
  interviewer: { name: string; email: string };
  job: string; department: string; roundName: string; roundNumber: number; roundTotal: number;
  meetingType: "google_meet" | "other" | "in_person"; location: string | null; meetingLink: string | null;
  organizerEmail: string | null;
  /** The Google Calendar event's UID, when there is one: the file then updates that same event instead of adding a second. */
  uid?: string | null;
};

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Splits a content line into pieces of at most 75 bytes (UTF-8), each continuation starting with a space. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, "utf8");
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** The event's title, as calendars show it. */
export const eventTitle = (i: Pick<IcsInterview, "candidate" | "job">) => `Interview: ${i.candidate.name} — ${i.job}`;

/** The event's description: who, what, how long, and where or how to join. */
export function eventDescription(i: IcsInterview): string {
  const line = "─────────────────────";
  return [
    "Interview Details",
    line,
    `Candidate: ${i.candidate.name}`,
    `Position: ${i.job}`,
    `Department: ${i.department}`,
    `Round: ${i.roundName} (Round ${i.roundNumber} of ${Math.max(i.roundTotal, i.roundNumber)})`,
    `Duration: ${i.durationMinutes} minutes`,
    line,
    i.meetingType === "in_person" ? `Location: ${i.location ?? "(to be confirmed)"}` : `Join Meeting: ${i.meetingLink ?? "(link to follow)"}`,
    line,
    "Scheduled by HR via the ERP",
  ].join("\n");
}

/** The calendar file for an interview: an invitation, or (cancelled) the cancellation that removes it. */
export function buildIcs(i: IcsInterview): string {
  const end = new Date(i.start.getTime() + i.durationMinutes * 60_000);
  const online = i.meetingType !== "in_person";
  const where = online ? (i.meetingLink ?? "Online") : (i.location ?? "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ERP//Recruitment//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${i.cancelled ? "CANCEL" : "REQUEST"}`,
    "BEGIN:VEVENT",
    `UID:${i.uid || `${i.id}@recruitment.erp`}`,
    `SEQUENCE:${i.sequence}`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(i.start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(eventTitle(i))}`,
    `DESCRIPTION:${esc(eventDescription(i))}`,
    ...(where ? [`LOCATION:${esc(where)}`] : []),
    ...(online && i.meetingLink ? [`URL:${i.meetingLink}`] : []),
    ...(i.organizerEmail ? [`ORGANIZER;CN=HR:mailto:${i.organizerEmail}`] : []),
    `ATTENDEE;CN=${esc(i.interviewer.name)};ROLE=REQ-PARTICIPANT;RSVP=FALSE:mailto:${i.interviewer.email}`,
    `ATTENDEE;CN=${esc(i.candidate.name)};ROLE=REQ-PARTICIPANT;RSVP=FALSE:mailto:${i.candidate.email}`,
    `STATUS:${i.cancelled ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    ...(i.cancelled ? [] : ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Interview in 30 minutes", "TRIGGER:-PT30M", "END:VALARM"]),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** The file as an email attachment. */
export const icsAttachment = (ics: string, cancelled = false) => ({
  filename: cancelled ? "interview-cancelled.ics" : "interview.ics",
  content: ics,
  contentType: `text/calendar; charset=utf-8; method=${cancelled ? "CANCEL" : "REQUEST"}`,
});
