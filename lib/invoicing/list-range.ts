/**
 * The date filter of the Invoicing lists (Pratik's MOM): the shared day / week / month / quarter / half-year / year / custom range of
 * lib/date-ranges.ts, kept in the page address like the CRM list does. Plain functions: server, browser and tests.
 *
 *   address        what it filters
 *   range, on, from, to          the date of the document (sales order date, invoice date, date the outbox email was made)
 *   dueRange, dueOn, dueFrom, dueTo   the due date of an invoice, on the Dues screen
 */
import { inRange, rangeFromParams, rangeToParams, type DateRange } from "@/lib/date-ranges";

export type RangeKind = "" | "due";
type Params = Record<string, string | string[] | undefined>;
const FIELDS = ["range", "on", "from", "to"] as const;
type Field = (typeof FIELDS)[number];

/** The name of one address field: "range" or, for the due date, "dueRange". */
export const rangeKey = (prefix: RangeKind, field: Field): string => (prefix ? `${prefix}${field[0].toUpperCase()}${field.slice(1)}` : field);
/** All four address fields of one filter (to carry over or to clear). */
export const rangeKeys = (prefix: RangeKind = ""): string[] => FIELDS.map((f) => rangeKey(prefix, f));

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

/** The range a page address asks for, or null for "all dates" (also for anything that is not a real range). */
export function listRange(sp: Params, today: string, prefix: RangeKind = "", startMonth = 4): DateRange | null {
  return rangeFromParams({ range: one(sp[rangeKey(prefix, "range")]), on: one(sp[rangeKey(prefix, "on")]), from: one(sp[rangeKey(prefix, "from")]), to: one(sp[rangeKey(prefix, "to")]) }, today, startMonth);
}

/** What to write in the address for a range (null for a field to take out). */
export function rangeAddress(r: DateRange | null, prefix: RangeKind = ""): Record<string, string | null> {
  const p = rangeToParams(r);
  return Object.fromEntries(FIELDS.map((f) => [rangeKey(prefix, f), p[f]]));
}

/** The same, only the fields that are set, as plain strings: for a link or a hidden field of a form. */
export function rangeQuery(r: DateRange | null, prefix: RangeKind = ""): Record<string, string> {
  return Object.fromEntries(Object.entries(rangeAddress(r, prefix)).filter((e): e is [string, string] => !!e[1]));
}

/** A due row kept when its invoice date and its due date are inside the ranges that are set (no range: every date). */
export function keepByDates<T extends { docDate: string; dueDate: string }>(rows: readonly T[], docRange: DateRange | null, dueRange: DateRange | null): T[] {
  return rows.filter((r) => inRange(r.docDate, docRange) && inRange(r.dueDate, dueRange));
}
