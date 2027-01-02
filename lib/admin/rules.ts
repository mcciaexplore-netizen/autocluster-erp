/**
 * Admin's plain rules (Module 10, part 1): what a text may hold, how an area and a day are read, whether an agreement is running, about to end or
 * past its date, and which "about to end" reminder is due. No database and no Next.js here, so the screens, the writers, the job and the tests share them.
 */
import { withoutGrouping } from "@/lib/quotes/strict-number";

/** How much each kind of text may hold in Admin: every save path checks these, the screens wrap long words. */
export const ADM_LIMIT = {
  /** A space's or a company's name. */
  name: 120,
  /** An agreement number, a PAN, a GSTIN. */
  id: 40,
  /** A phone number or an email. */
  contact: 120,
  /** A location, an address line, a person's name. */
  short: 200,
  /** A paragraph: notes, an address. */
  text: 2000,
  /** A reason (kept in History). */
  reason: 500,
} as const;

/** How many years back the date of an expense or a bill may be. Further back is almost always a slip of the year (0206 for 2026) and would be saved out of sight. */
export const DATE_YEARS_BACK = 5;

/** Is the day (yyyy-mm-dd) more than DATE_YEARS_BACK years before today? */
export function dayTooOld(day: string, today: string): boolean {
  return day < `${Number(today.slice(0, 4)) - DATE_YEARS_BACK}${today.slice(4)}`;
}

/** Is the month (yyyy-mm-01) before the month DATE_YEARS_BACK years ago? */
export function monthTooOld(month: string, today: string): boolean {
  return month < `${Number(today.slice(0, 4)) - DATE_YEARS_BACK}${today.slice(4, 7)}-01`;
}

/** What a change of narration says in History: the old and the new words are both kept, so nothing is lost (Issues #189, #190). */
export function narrationChange(before: string, after: string): string {
  if (!before) return `narration added: "${after}"`;
  if (!after) return `narration removed (it was "${before}")`;
  return `narration changed from "${before}" to "${after}"`;
}

/** The longest an entry of History may be when it quotes two narrations of up to ADM_LIMIT.text letters each. */
export const HISTORY_QUOTE_MAX = 6000;

export const tooLong = (what: string, max: number) => `Please keep ${what} under ${max.toLocaleString("en-IN")} characters.`;

/** Trims, squeezes blank lines and checks the length. Throws a plain message (the writers wrap it in a UserFacingError). */
export function cleanText(v: unknown, max: number, what: string): string {
  const s = String(v ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  if (s.length > max) throw new Error(tooLong(what, max));
  return s;
}

/** A one-line text: the same, with every run of white space made one space. */
export const cleanLine = (v: unknown, max: number, what: string) => cleanText(String(v ?? "").replace(/\s+/g, " "), max, what);

/** yyyy-mm-dd that is a real day. */
export function isIsoDay(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Whole days from one day to another (negative when the second is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The area in square feet as typed ("1,250", "850.5"), as the two-decimal text the database keeps; null when empty. Throws a plain message when it is not a number. */
export function parseArea(text: unknown): string | null {
  const t = withoutGrouping(String(text ?? ""));
  if (t === "") return null;
  if (t == null || !/^\d{1,8}(\.\d{1,2})?$/.test(t) || Number(t) <= 0) throw new Error("Please write the area in square feet as a number above zero, for example 850 or 850.5.");
  return Number(t).toFixed(2);
}

/** Do two stretches of days (both ends included) share a day? */
export function rangesOverlap(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

export type AgreementTone = "ok" | "soon" | "late" | "cancelled" | "plain";
export interface AgreementState {
  key: "FUTURE" | "RUNNING" | "ENDING_SOON" | "PAST_DATE" | "ENDED";
  label: string;
  tone: AgreementTone;
  /** Days from today to the end date; null when it has not started, or ended early. */
  daysLeft: number | null;
}

/** Where an agreement stands today. `firstDays` is the first reminder (Settings > Admin): from then on it reads "ends in N days". */
export function agreementState(a: { status: string; startsOn: string; endsOn: string }, today: string, firstDays: number): AgreementState {
  if (a.status === "ENDED") return { key: "ENDED", label: "Ended", tone: "cancelled", daysLeft: null };
  if (today < a.startsOn) return { key: "FUTURE", label: "Not started yet", tone: "plain", daysLeft: null };
  const daysLeft = daysBetween(today, a.endsOn);
  if (daysLeft < 0) return { key: "PAST_DATE", label: "Past its end date", tone: "late", daysLeft };
  if (daysLeft <= firstDays) return { key: "ENDING_SOON", label: daysLeft === 0 ? "Ends today" : daysLeft === 1 ? "Ends tomorrow" : `Ends in ${daysLeft} days`, tone: "soon", daysLeft };
  return { key: "RUNNING", label: "Running", tone: "ok", daysLeft };
}

/**
 * Which "about to end" reminder is due today for a running agreement, if any: the second (closer) one when it is that close and has not gone out, else the
 * first. Each goes out once. A running agreement found already inside the second window (the job was off, or it was added late) gets the second only.
 */
export function reminderDue(
  a: { status: string; startsOn: string; endsOn: string; firstSent: boolean; secondSent: boolean },
  today: string,
  firstDays: number,
  secondDays: number,
): "FIRST" | "SECOND" | null {
  if (a.status !== "ACTIVE" || today < a.startsOn) return null;
  const left = daysBetween(today, a.endsOn);
  if (left < 0) return null;
  if (left <= secondDays) return a.secondSent ? null : "SECOND";
  if (left <= firstDays) return a.firstSent ? null : "FIRST";
  return null;
}
