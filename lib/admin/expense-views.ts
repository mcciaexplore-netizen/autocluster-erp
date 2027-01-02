/** What the expense screens show (Module 10, part 1, stage A4): plain data, no database types. Dates are yyyy-mm-dd, money is whole paise, times are ISO text. */
import type { BlobEnv } from "@/lib/files";
import type { ExpensePeriod, ExpenseTotals } from "./expenses";
import type { FileRef } from "./views";

export interface ExpenseRowView {
  id: string;
  spaceId: string | null;
  spaceName: string;
  headId: string;
  headName: string;
  spentOn: string;
  amountPaise: number;
  narration: string;
  file: FileRef | null;
  by: string;
  /** `file`: the old bill, when the change replaced or removed it (it opens with the same right as the current one). */
  history: { id: number; detail: string; reason: string | null; by: string; at: string; file: FileRef | null }[];
}

export interface ExpensesPageData {
  can: { manage: boolean };
  today: string;
  period: ExpensePeriod;
  months: { value: string; label: string }[];
  /** The financial years offered: `value` is the calendar year it starts in, `label` like "Financial year 2026-27". */
  years: { value: string; label: string }[];
  spaces: { id: string; name: string }[];
  /** Heads that can be chosen for a new expense (active ones); a row being changed also offers its own head. */
  heads: { id: string; name: string; isActive: boolean }[];
  /** A month's expenses (a year view lists none: choose a month to see them). */
  rows: ExpenseRowView[];
  totals: ExpenseTotals;
  /** A year view only: what each month came to. */
  monthTotals: { month: string; label: string; totalPaise: number }[];
  uploadEnv: BlobEnv;
}

export interface ExpenseHeadsView {
  heads: { id: string; name: string; isActive: boolean; uses: number }[];
}
