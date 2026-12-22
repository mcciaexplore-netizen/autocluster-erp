/**
 * Invoicing numbers: sales orders, tax invoices, proforma invoices, credit notes and debit notes each have their own pattern in
 * Settings > Invoicing, e.g. "{dept}/{fy4}{seq5}" gives PPF/262700001 and "SOD{fy4}{seq5}" gives SOD262700001 (fy4 is the financial year
 * 2026-27 as 2627). The running number counts for the whole institute or for each department, and starts again every financial year
 * or month; ACDRI's usual choice (a number for each department, restarting every April) is only a suggestion on the screen. Pattern,
 * how it counts and when it restarts are EMPTY until Accounts chooses: nothing is numbered, and a notice says what is missing.
 * A number is never reused, even after a document is cancelled. Plain functions: safe in the browser, the server and the tests.
 */
import { COUNTER_RESETS, COUNTER_SCOPES, isCounterReset, isCounterScope, type CounterReset, type CounterScope } from "@/lib/quotes/number";

export const INVOICE_KINDS = ["SALES_ORDER", "TAX_INVOICE", "PROFORMA", "CREDIT_NOTE", "DEBIT_NOTE"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const isInvoiceKind = (v: unknown): v is InvoiceKind => (INVOICE_KINDS as readonly unknown[]).includes(v);

/** What each kind is called on the screen (and in a sentence: "the tax invoice number"). */
export const KIND_LABEL: Record<InvoiceKind, string> = {
  SALES_ORDER: "Sales order",
  TAX_INVOICE: "Tax invoice",
  PROFORMA: "Proforma invoice",
  CREDIT_NOTE: "Credit note",
  DEBIT_NOTE: "Debit note",
};

/** The suggestion shown under an empty pattern. Not saved for anybody: Accounts types the pattern. */
export const KIND_EXAMPLE: Record<InvoiceKind, string> = {
  SALES_ORDER: "SOD{fy4}{seq5}",
  TAX_INVOICE: "{dept}/{fy4}{seq5}",
  PROFORMA: "PI/{dept}/{fy4}{seq5}",
  CREDIT_NOTE: "CN/{dept}/{fy4}{seq5}",
  DEBIT_NOTE: "DN/{dept}/{fy4}{seq5}",
};

export const NUMBER_TOKENS = ["{prefix}", "{dept}", "{mm}", "{yy}", "{fy}", "{fy4}", "{seq}", "{seq3}", "{seq4}", "{seq5}"] as const;
const ALLOWED = /^[A-Za-z0-9{}\-/._ ]+$/;
const SEQ_TOKENS = ["{seq}", "{seq3}", "{seq4}", "{seq5}"];
export const MAX_PATTERN = 80;
export const MAX_START_NO = 99999999;

/** What is wrong with a pattern, in plain words; null when it is fine. */
export function patternProblem(pattern: string): string | null {
  const p = pattern.trim();
  if (!p) return "Please write the number pattern.";
  if (p.length > MAX_PATTERN) return `Please keep the pattern under ${MAX_PATTERN} characters.`;
  if (!ALLOWED.test(p)) return "The pattern may only hold letters, numbers, - / . _ and the {tokens}.";
  const tokens: string[] = p.match(/\{[^}]*\}/g) ?? [];
  const bad = tokens.find((t) => !(NUMBER_TOKENS as readonly string[]).includes(t));
  if (bad) return `${bad} is not a token. Use ${NUMBER_TOKENS.join(" ")}.`;
  if (/[{}]/.test(p.replace(/\{[^}]*\}/g, ""))) return "A { or } is not closed.";
  if (tokens.filter((t) => SEQ_TOKENS.includes(t)).length !== 1) return "The pattern needs exactly one running number: {seq}, {seq3}, {seq4} or {seq5}.";
  return null;
}

/** "2026-27" as "2627". */
export function fy4(fy: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(fy);
  return m ? `${m[1].slice(2)}${m[2]}` : fy.replace(/\D/g, "");
}

/** April: the month an Indian financial year starts in, until Settings > Invoicing says otherwise. */
export const DEFAULT_FY_START_MONTH = 4;

/**
 * The financial year of a day written YYYY-MM-DD, as "2026-27" (it starts in `startMonth`, 1 to 12; April by default). A year that starts
 * in January is the calendar year and is written "2026". Needs no time zone: the day is already India's day.
 */
export function financialYearOf(day: string, startMonth: number = DEFAULT_FY_START_MONTH): string {
  const [y, m] = day.split("-").map(Number);
  const start = m >= startMonth ? y : y - 1;
  return startMonth === 1 ? String(start) : `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export interface NumberParts {
  prefix: string;
  dept: string;
  /** The document's date, YYYY-MM-DD. */
  date: string;
  /** The financial year, e.g. "2026-27". */
  fy: string;
  seq: number;
}

/** The number as written on the document. Empty pieces (no prefix set) leave no stray slash. */
export function formatDocNumber(pattern: string, p: NumberParts): string {
  const [y, m] = p.date.split("-");
  const out = pattern
    .replace(/\{prefix\}/g, p.prefix.trim())
    .replace(/\{dept\}/g, p.dept)
    .replace(/\{mm\}/g, m ?? "")
    .replace(/\{yy\}/g, (y ?? "").slice(-2))
    .replace(/\{fy4\}/g, fy4(p.fy))
    .replace(/\{fy\}/g, p.fy)
    .replace(/\{seq5\}/g, String(p.seq).padStart(5, "0"))
    .replace(/\{seq4\}/g, String(p.seq).padStart(4, "0"))
    .replace(/\{seq3\}/g, String(p.seq).padStart(3, "0"))
    .replace(/\{seq\}/g, String(p.seq));
  return out.replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "").trim();
}

/** The part of a numbering row the checks need. */
export interface NumberRuleInput {
  prefix: string;
  pattern: string;
  scope: string | null;
  reset: string | null;
  startNo: number;
}

const ASK = "Accounts sets it in Settings > Invoicing.";

/** What the pattern needs so two documents never show the same number, for the choices that are made. */
export function counterPatternProblem(pattern: string, scope: string | null | undefined, reset: string | null | undefined): string | null {
  const has = (t: string) => pattern.includes(t);
  if (scope === "DEPARTMENT" && !has("{dept}")) return "With a running number for each department, the pattern needs {dept}, so two departments never show the same number.";
  if (reset === "MONTH" && !(has("{mm}") && (has("{yy}") || has("{fy}") || has("{fy4}")))) return "With a running number that starts again every month, the pattern needs the month and the year ({mm} and {yy}), so a number is not repeated.";
  if (reset === "YEAR" && !(has("{yy}") || has("{fy}") || has("{fy4}"))) return "With a running number that starts again every financial year, the pattern needs the year ({fy4}, {fy} or {yy}), so a number is not repeated next year.";
  return null;
}

/** What is wrong with a rule as typed in Settings, in plain words; null when it can be saved. An empty pattern (not set yet) is allowed. */
export function ruleSaveProblem(r: NumberRuleInput): string | null {
  const pattern = r.pattern.trim();
  if (r.prefix.trim().length > 30) return "Please keep the prefix under 30 characters.";
  if (r.scope && !isCounterScope(r.scope)) return "Please choose how the running number counts from the list.";
  if (r.reset && !isCounterReset(r.reset)) return "Please choose when the running number starts again from the list.";
  if (!Number.isInteger(r.startNo) || r.startNo < 1 || r.startNo > MAX_START_NO) return `Please give a starting number between 1 and ${MAX_START_NO}.`;
  if (pattern) {
    const p = patternProblem(pattern);
    if (p) return p;
    if (/\{prefix\}/.test(pattern) && !r.prefix.trim()) return "The pattern uses {prefix}, so please write the prefix too.";
    const m = counterPatternProblem(pattern, r.scope, r.reset);
    if (m) return m;
  }
  return null;
}

/** What is still to be set before this kind of document can be numbered, in plain words; null when it can. Empty settings are the normal start. */
export function numberProblem(kind: InvoiceKind, r: Pick<NumberRuleInput, "pattern" | "scope" | "reset" | "prefix" | "startNo"> | null | undefined): string | null {
  const what = KIND_LABEL[kind].toLowerCase();
  if (!r || !r.pattern.trim()) return `The ${what} number is not set up yet. ${ASK}`;
  const p = patternProblem(r.pattern);
  if (p) return `The ${what} number pattern needs a look. ${p} ${ASK}`;
  if (!isCounterScope(r.scope)) return `The ${what} number is not set up yet: choose whether the running number is for the whole institute or for each department. ${ASK}`;
  if (!isCounterReset(r.reset)) return `The ${what} number is not set up yet: choose whether the running number starts again every month or every year. ${ASK}`;
  if (/\{prefix\}/.test(r.pattern) && !r.prefix.trim()) return `The ${what} number uses {prefix} but no prefix is written. ${ASK}`;
  const m = counterPatternProblem(r.pattern, r.scope, r.reset);
  if (m) return `The ${what} number pattern needs a look. ${m} ${ASK}`;
  return null;
}

/** The counter a number comes from. A new month, financial year or department (as chosen) starts again from the starting number. */
export function counterKeyOf(kind: InvoiceKind, scope: CounterScope, reset: CounterReset, deptCode: string, date: string, fy: string): string {
  return `${kind}|${reset === "MONTH" ? date.slice(0, 7) : fy}|${scope === "DEPARTMENT" ? deptCode : "ALL"}`;
}

export const COUNTER_SCOPE_OPTIONS = COUNTER_SCOPES;
export const COUNTER_RESET_OPTIONS = COUNTER_RESETS;
export { isCounterReset, isCounterScope };
export type { CounterReset, CounterScope };
