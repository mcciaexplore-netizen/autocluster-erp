/**
 * Targets and budgets (Settings > Targets and budgets): plain functions for the periods they cover. A figure is for a MONTH or a whole financial
 * YEAR. A range of whole months (a month, quarter, half-year, year, or any dates that start on the 1st and end on a month's last day) has a
 * target or budget made from the figures that are set: a month's own figure when there is one, otherwise the financial year's figure spread
 * evenly over its 12 months. Anything else (a day, a week, odd dates) has none: the dashboard says so instead of guessing.
 */
import type { DateRange } from "@/lib/date-ranges";
import { withoutGrouping } from "@/lib/quotes/strict-number";

export const FIGURE_KINDS = ["REVENUE_TARGET", "EXPENDITURE_TARGET", "BUDGET"] as const;
export type FigureKind = (typeof FIGURE_KINDS)[number];
export const FIGURE_LABEL: Record<FigureKind, string> = { REVENUE_TARGET: "Revenue target", EXPENDITURE_TARGET: "Expenditure target", BUDGET: "Budget" };

export interface FigureRow {
  kind: FigureKind;
  /** null: ACDRI as a whole. */
  deptCode: string | null;
  periodKind: "MONTH" | "YEAR";
  periodStart: string;
  amountPaise: number;
}

/** The biggest figure that can be typed in: 1,000 crore rupees, in paise. */
export const MAX_FIGURE_PAISE = 1_000 * 10_000_000 * 100;

const pad = (n: number) => String(n).padStart(2, "0");
const parts = (iso: string) => ({ y: +iso.slice(0, 4), m: +iso.slice(5, 7), d: +iso.slice(8, 10) });
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The first days of the months a range covers, when it is made of whole months; otherwise null. */
export function wholeMonths(r: Pick<DateRange, "from" | "to">): string[] | null {
  const a = parts(r.from);
  const b = parts(r.to);
  if (a.d !== 1 || b.d !== daysIn(b.y, b.m) || r.to < r.from) return null;
  const out: string[] = [];
  for (let y = a.y, m = a.m; y < b.y || (y === b.y && m <= b.m); m === 12 ? ((m = 1), y++) : m++) out.push(`${y}-${pad(m)}-01`);
  return out;
}

/** The first day of the financial year that a month belongs to, given the month the year starts in. */
export function fyStartOfMonth(monthStart: string, startMonth: number): string {
  const { y, m } = parts(monthStart);
  return `${m >= startMonth ? y : y - 1}-${pad(startMonth)}-01`;
}

export interface FigureTotal {
  paise: number;
  /** How many of the range's months have no figure at all (0: every month is covered). */
  missingMonths: number;
  months: number;
  /** True when part of it is a year's figure spread over its months. */
  spread: boolean;
}

/** The figure of one kind and department (null: ACDRI as a whole) for a range; null when the range is not whole months or nothing is set. */
export function figureFor(rows: readonly FigureRow[], kind: FigureKind, deptCode: string | null, r: Pick<DateRange, "from" | "to">, startMonth: number): FigureTotal | null {
  const months = wholeMonths(r);
  if (!months) return null;
  const mine = rows.filter((x) => x.kind === kind && x.deptCode === deptCode);
  let sum = 0;
  let missing = 0;
  let spread = false;
  for (const m of months) {
    const month = mine.find((x) => x.periodKind === "MONTH" && x.periodStart === m);
    if (month) {
      sum += month.amountPaise;
      continue;
    }
    const year = mine.find((x) => x.periodKind === "YEAR" && x.periodStart === fyStartOfMonth(m, startMonth));
    if (year) {
      sum += year.amountPaise / 12;
      spread = true;
    } else missing += 1;
  }
  if (missing === months.length) return null;
  return { paise: Math.round(sum), missingMonths: missing, months: months.length, spread };
}

/**
 * ACDRI as a whole: its own figure when one is set, otherwise the departments' figures added up (when any are set). `deptCodes` are the
 * departments to add up.
 */
export function wholeFigureFor(rows: readonly FigureRow[], kind: FigureKind, r: Pick<DateRange, "from" | "to">, startMonth: number, deptCodes: readonly string[]): (FigureTotal & { fromDepartments: boolean }) | null {
  const own = figureFor(rows, kind, null, r, startMonth);
  if (own) return { ...own, fromDepartments: false };
  let paise = 0;
  let found = 0;
  let missingMonths = 0;
  let months = 0;
  let spread = false;
  for (const d of deptCodes) {
    const f = figureFor(rows, kind, d, r, startMonth);
    if (!f) continue;
    found += 1;
    paise += f.paise;
    missingMonths = Math.max(missingMonths, f.missingMonths);
    months = f.months;
    spread = spread || f.spread;
  }
  return found ? { paise, missingMonths, months, spread, fromDepartments: true } : null;
}

/** What a typed amount in rupees is, in paise: up to 2 decimals, not negative, not above the limit; null when it is not a usable amount. */
export function rupeesToPaiseStrict(input: string | number): number | null {
  const s = withoutGrouping(input);
  if (s == null || !/^\d{1,13}(\.\d{1,2})?$/.test(s)) return null;
  const paise = Math.round(Number(s) * 100);
  return Number.isFinite(paise) && paise >= 0 && paise <= MAX_FIGURE_PAISE ? paise : null;
}

/** "2026-04-01" as a month label like "April 2026". */
export function monthLabel(monthStart: string): string {
  const { y, m } = parts(monthStart);
  return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`;
}

/** The label of a financial year that starts on this day: "2026-27", or "2026" when it starts in January. */
export function yearLabel(yearStart: string): string {
  const { y, m } = parts(yearStart);
  return m === 1 ? String(y) : `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}
