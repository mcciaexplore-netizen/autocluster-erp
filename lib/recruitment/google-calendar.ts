import "server-only";
import { calendar, type calendar_v3 } from "@googleapis/calendar";
import { OAuth2Client } from "google-auth-library";

/**
 * Google Calendar, for interviews, signed in as the Google account whose calendar holds them (OAuth, with a refresh token made once; the
 * library renews the short-lived access tokens itself). When it is connected, scheduling an interview creates an event on that calendar,
 * with a Google Meet link for a "Google Meet" interview; cancelling deletes it. Set up once (RECRUITMENT-INTEGRATION.md, "Google Calendar"):
 *
 *   GOOGLE_OAUTH_CLIENT_ID       the OAuth client's ID (Google Cloud → Credentials)
 *   GOOGLE_OAUTH_CLIENT_SECRET   its secret
 *   GOOGLE_OAUTH_REFRESH_TOKEN   the refresh token of the Google account (OAuth Playground)
 *   GOOGLE_CALENDAR_ID           optional: the calendar the events go on (default: that account's own calendar, "primary")
 *
 * Events have no guests: our own emails carry the Meet link and a calendar file to everyone. Without the first three the module works as
 * before: HR pastes a meeting link, and our emails carry a calendar file (ics.ts) instead.
 */

const env = (k: string) => (process.env[k] ?? "").trim();
export const googleCalendarConfigured = () => !!(env("GOOGLE_OAUTH_CLIENT_ID") && env("GOOGLE_OAUTH_CLIENT_SECRET") && env("GOOGLE_OAUTH_REFRESH_TOKEN"));
/** Google Meet links: whenever Google Calendar is connected. */
export const googleCanInvite = () => googleCalendarConfigured();
const calendarId = () => env("GOOGLE_CALENDAR_ID") || "primary";

export class GoogleCalendarError extends Error {}

/** The Calendar API client, signed in with the account's refresh token. */
const cached = globalThis as unknown as { __recGoogleCalendar?: calendar_v3.Calendar };
function client(): calendar_v3.Calendar {
  if (!cached.__recGoogleCalendar) {
    const auth = new OAuth2Client(env("GOOGLE_OAUTH_CLIENT_ID"), env("GOOGLE_OAUTH_CLIENT_SECRET"));
    auth.setCredentials({ refresh_token: env("GOOGLE_OAUTH_REFRESH_TOKEN") });
    cached.__recGoogleCalendar = calendar({ version: "v3", auth });
  }
  return cached.__recGoogleCalendar;
}

/** Turns a Google failure into a message for HR (the details go to the server log). */
function explain(e: unknown, what: string): GoogleCalendarError {
  const err = e as { code?: number | string; status?: number; message?: string; response?: { status?: number; data?: { error?: string | { message?: string }; error_description?: string } } };
  const status = Number(err.response?.status ?? err.status ?? err.code) || 0;
  const data = err.response?.data;
  const detail = typeof data?.error === "string" ? `${data.error} ${data.error_description ?? ""}` : (data?.error?.message ?? err.message ?? "");
  console.error(`[recruitment] Google Calendar ${what} failed: ${status || "network"} ${detail}`.trim());
  if (/invalid_grant/i.test(detail)) {
    return new GoogleCalendarError("Google Calendar's sign-in has expired or was revoked: make a new GOOGLE_OAUTH_REFRESH_TOKEN (RECRUITMENT-INTEGRATION.md, Google Calendar).");
  }
  if (/invalid_client|unauthorized_client/i.test(detail)) {
    return new GoogleCalendarError("Google refused the ERP's sign-in. Check GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET, and that the refresh token was made with them.");
  }
  if (status === 404) return new GoogleCalendarError(`The Google calendar "${calendarId()}" was not found, or the connected account cannot edit it (GOOGLE_CALENDAR_ID).`);
  if (status === 403) return new GoogleCalendarError("Google Calendar refused the change: make sure the Calendar API is on and the refresh token was given the calendar scope.");
  if (status === 400 && /conference/i.test(detail)) {
    return new GoogleCalendarError("Google would not create a Meet link on this calendar. Choose \"Other link\" (a link from meet.google.com/new) or \"In person\".");
  }
  if (!status) return new GoogleCalendarError("Google Calendar could not be reached. Try again, or choose another meeting type.");
  return new GoogleCalendarError(`Google Calendar refused the event (${status}).`);
}

type GEvent = {
  id?: string | null; htmlLink?: string; hangoutLink?: string; iCalUID?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[]; createRequest?: { status?: { statusCode?: string } } };
};

const meetOf = (e: GEvent | null) => e?.hangoutLink ?? e?.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? null;

/**
 * Creates the interview's event, and its Meet link when `meet`. No guests: our own emails, with the Meet link, reach everyone. A Meet
 * link Google is still making is asked for again once; if none comes, the event is deleted and HR is told, so no interview is saved without a link to join.
 */
export async function createInterviewEvent(e: {
  summary: string; description: string; start: Date; durationMinutes: number; location: string | null; meet: boolean;
}): Promise<{ id: string; htmlLink: string | null; iCalUID: string | null; meetLink: string | null }> {
  const end = new Date(e.start.getTime() + e.durationMinutes * 60_000);
  let created: GEvent;
  try {
    const res = await client().events.insert({
      calendarId: calendarId(),
      conferenceDataVersion: e.meet ? 1 : 0,
      sendUpdates: "none",
      requestBody: {
        summary: e.summary,
        description: e.description,
        start: { dateTime: e.start.toISOString(), timeZone: "Asia/Kolkata" },
        end: { dateTime: end.toISOString(), timeZone: "Asia/Kolkata" },
        ...(e.location ? { location: e.location } : {}),
        reminders: { useDefault: false, overrides: [{ method: "email", minutes: 24 * 60 }, { method: "popup", minutes: 30 }] },
        ...(e.meet ? { conferenceData: { createRequest: { requestId: `rec-${Date.now()}-${Math.random().toString(36).slice(2)}`, conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}),
      },
    });
    created = res.data as GEvent;
  } catch (err) {
    throw explain(err, "create");
  }
  if (!created?.id) throw new GoogleCalendarError("Google Calendar did not return the event.");
  let meetLink = meetOf(created);
  if (e.meet && !meetLink) {
    await new Promise((r) => setTimeout(r, 2500));
    try {
      meetLink = meetOf((await client().events.get({ calendarId: calendarId(), eventId: created.id })).data as GEvent);
    } catch {
      // the event exists; the link can be seen on it later
    }
    if (!meetLink) {
      console.warn("[recruitment] Google Calendar made the event but no Meet link; deleting it");
      await client().events.delete({ calendarId: calendarId(), eventId: created.id, sendUpdates: "none" }).catch(() => {});
      throw new GoogleCalendarError("Google made the event but no Meet link. Try again, or choose \"Other link\" (a link from meet.google.com/new).");
    }
  }
  return { id: created.id, htmlLink: created.htmlLink ?? null, iCalUID: created.iCalUID ?? null, meetLink };
}

/** Deletes an interview's event. An event already gone is fine. */
export async function deleteInterviewEvent(id: string): Promise<void> {
  try {
    await client().events.delete({ calendarId: calendarId(), eventId: id, sendUpdates: "none" });
  } catch (err) {
    const status = Number((err as { response?: { status?: number }; code?: number }).response?.status ?? (err as { code?: number }).code);
    if (status === 404 || status === 410) return;
    throw explain(err, "delete");
  }
}
