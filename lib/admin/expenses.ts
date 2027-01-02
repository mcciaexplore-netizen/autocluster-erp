/**
 * Space-wise expenses (Module 10, part 1, stage A4): the pure parts. Which period a page shows, what the totals of a period are, and what a change
 * to an expense says in plain words. No database, no Next.js. Money is whole paise; dates are yyyy-mm-dd.
 */
import { rupees } from "./format";
import { isMonthStart, monthLabel, monthOf, nextMonth } from "./rent-bill";
import { narrationChange } from "./rules";

/** The most one expense may be: 10 crore rupees, in paise. */
export const MAX_EXPENSE_PAISE = 10_000_000_000;

/** The label of an expense that belongs to no space. */
export const WHOLE_BUILDING = "Whole building";

export interface ExpenseLine {
  /** null = the whole building. */
  spaceId: string | null;
  spaceName: string;
  headId: string;
  headName: string;
  amountPaise: number;
}

export interface HeadTotal {
  headId: string;
  name: string;
  totalPaise: number;
}

export interface SpaceTotal {
  spaceId: string | null;
  name: string;
  totalPaise: number;
  heads: HeadTotal[];
}

export interface ExpenseTotals {
  grandPaise: number;
  /** Each space that has an expense in the period, by name, and the whole building last. */
  bySpace: SpaceTotal[];
  /** All spaces together, by head. */
  byHead: HeadTotal[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

/** Adds the lines up: per space and head, per space, per head, and the whole. */
export function expenseTotals(lines: readonly ExpenseLine[]): ExpenseTotals {
  const spaces = new Map<string, { spaceId: string | null; name: string; heads: Map<string, HeadTotal> }>();
  const heads = new Map<string, HeadTotal>();
  let grandPaise = 0;
  for (const l of lines) {
    grandPaise += l.amountPaise;
    const key = l.spaceId ?? "";
    const s = spaces.get(key) ?? { spaceId: l.spaceId, name: l.spaceId ? l.spaceName : WHOLE_BUILDING, heads: new Map<string, HeadTotal>() };
    const sh = s.heads.get(l.headId) ?? { headId: l.headId, name: l.headName, totalPaise: 0 };
    sh.totalPaise += l.amountPaise;
    s.heads.set(l.headId, sh);
    spaces.set(key, s);
    const h = heads.get(l.headId) ?? { headId: l.headId, name: l.headName, totalPaise: 0 };
    h.totalPaise += l.amountPaise;
    heads.set(l.headId, h);
  }
  const bySpace = [...spaces.values()]
    .map((s) => ({ spaceId: s.spaceId, name: s.name, heads: [...s.heads.values()].sort(byName), totalPaise: [...s.heads.values()].reduce((n, h) => n + h.totalPaise, 0) }))
    .sort((a, b) => (a.spaceId === null ? 1 : 0) - (b.spaceId === null ? 1 : 0) || byName(a, b));
  return { grandPaise, bySpace, byHead: [...heads.values()].sort(byName) };
}

/** The period a page shows: one month, or one calendar year, never one that has not started. `end` is the first day AFTER the period. */
export interface ExpensePeriod {
  kind: "month" | "year";
  /** yyyy-mm-01 for a month, yyyy for a year. */
  value: string;
  label: string;
  start: string;
  end: string;
}

const isYear = (v: unknown): v is string => typeof v === "string" && /^\d{4}$/.test(v) && Number(v) >= 2000;

export function expensePeriod(params: { month?: string; year?: string }, today: string): ExpensePeriod {
  const current = monthOf(today);
  if (isYear(params.year) && Number(params.year) <= Number(today.slice(0, 4))) {
    const y = Number(params.year);
    return { kind: "year", value: params.year, label: `Year ${y}`, start: `${y}-01-01`, end: `${y + 1}-01-01` };
  }
  const month = isMonthStart(params.month) && params.month <= current ? params.month : current;
  return { kind: "month", value: month, label: monthLabel(month), start: month, end: nextMonth(month) };
}

/** The months (newest first) and years the period picker offers: the last 18 months and every year since the first expense (or this one). */
export function periodChoices(today: string, firstYear: number | null): { months: { value: string; label: string }[]; years: string[] } {
  const months: { value: string; label: string }[] = [];
  let m = monthOf(today);
  for (let i = 0; i < 18; i++) {
    months.push({ value: m, label: monthLabel(m) });
    const y = Number(m.slice(0, 4));
    const mm = Number(m.slice(5, 7));
    m = mm === 1 ? `${y - 1}-12-01` : `${y}-${String(mm - 1).padStart(2, "0")}-01`;
  }
  const thisYear = Number(today.slice(0, 4));
  const years: string[] = [];
  for (let y = thisYear; y >= Math.min(firstYear ?? thisYear, thisYear); y--) years.push(String(y));
  return { months, years };
}

export interface ExpenseFacts {
  spaceName: string;
  headName: string;
  spentOn: string;
  amountPaise: number;
  narration: string;
  fileId: string | null;
}

/** What changed between two versions of an expense, in plain words ("amount ₹500.00 to ₹600.00"); empty when nothing did. */
export function describeExpenseChange(before: ExpenseFacts, after: ExpenseFacts): string[] {
  const out: string[] = [];
  if (before.spaceName !== after.spaceName) out.push(`space ${before.spaceName} to ${after.spaceName}`);
  if (before.headName !== after.headName) out.push(`head ${before.headName} to ${after.headName}`);
  if (before.spentOn !== after.spentOn) out.push(`date ${before.spentOn} to ${after.spentOn}`);
  if (before.amountPaise !== after.amountPaise) out.push(`amount ${rupees(before.amountPaise)} to ${rupees(after.amountPaise)}`);
  if (before.narration !== after.narration) out.push(narrationChange(before.narration, after.narration));
  if (before.fileId !== after.fileId) out.push(!after.fileId ? "bill removed (the old bill stays in History)" : before.fileId ? "bill replaced (the old bill stays in History)" : "bill attached");
  return out;
}
