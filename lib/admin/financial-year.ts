/**
 * The financial year in Admin (Pratik's decision of 2 Jan 2027): every "year" total and year filter in Admin is the FINANCIAL year, April to March. The month it
 * starts in is the setting Invoicing already keeps ("month the financial year starts", default April = 4), so Admin adds no second copy. With the month set to
 * January it is the calendar year. A financial year is named by the calendar year it starts in ("Financial year 2026-27" starts on 1 April 2026).
 * Pure: no database, no Next.js. Days are yyyy-mm-dd (dates in India time are decided by the caller: a day is a day), months are yyyy-mm-01.
 */

/** The month a financial year starts in when nothing is set (April). */
export const DEFAULT_FY_START_MONTH = 4;

/** A whole month number from 1 (January) to 12 (December). */
export const isFyStartMonth = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 12;

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const fyMonthName = (m: number): string => MONTH_NAMES[m - 1] ?? String(m);

const two = (n: number) => String(n).padStart(2, "0");

/** The calendar year in which the financial year that holds the day begins: 31 March 2027 is in the year that began in 2026, 1 April 2027 in the one that begins in 2027. */
export function fyStartYearOf(day: string, startMonth: number): number {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  return month >= startMonth ? year : year - 1;
}

/** "Financial year 2026-27"; when the year starts in January it is the calendar year, "Financial year 2026". */
export function fyLabel(startYear: number, startMonth: number): string {
  return startMonth === 1 ? `Financial year ${startYear}` : `Financial year ${startYear}-${two((startYear + 1) % 100)}`;
}

/** The days a financial year covers: `start` is its first day, `end` the first day AFTER it. */
export function fyRange(startYear: number, startMonth: number): { start: string; end: string } {
  return { start: `${startYear}-${two(startMonth)}-01`, end: `${startYear + 1}-${two(startMonth)}-01` };
}

/** The twelve months of a financial year, as yyyy-mm-01, in order ("2026-04-01" ... "2027-03-01"). */
export function fyMonths(startYear: number, startMonth: number): string[] {
  return Array.from({ length: 12 }, (_, i) => {
    const m0 = startMonth - 1 + i;
    return `${startYear + Math.floor(m0 / 12)}-${two((m0 % 12) + 1)}-01`;
  });
}

/** In words: "April 2026 to March 2027" (for January: "January 2026 to December 2026"). */
export function fyRangeText(startYear: number, startMonth: number): string {
  const months = fyMonths(startYear, startMonth);
  const text = (m: string) => `${fyMonthName(Number(m.slice(5, 7)))} ${m.slice(0, 4)}`;
  return `${text(months[0])} to ${text(months[11])}`;
}
