/**
 * Quotation numbers: a pattern in Settings > Quotations, e.g. "{prefix}/{dept}/{mm}{yy}/{seq}" gives ACDRI/ENV/1220/72 (the prefix is
 * a setting too). Tokens: {prefix} {dept} {mm} {yy} {fy} {seq} {seq3}. The running number comes from the quotation counter
 * (db/quote-writer.ts nextQuoteSeq): it never goes backwards, so a number is never reused, even after a quotation is cancelled.
 * Plain functions: safe in the browser, the server and the tests.
 */
export const NUMBER_TOKENS = ["{prefix}", "{dept}", "{mm}", "{yy}", "{fy}", "{seq}", "{seq3}"] as const;
export const DEFAULT_NUMBER_PATTERN = "{prefix}/{dept}/{mm}{yy}/{seq}";
const ALLOWED = /^[A-Za-z0-9{}\-/._ ]+$/;

/** What is wrong with the pattern, in plain words; null when it is fine. */
export function patternProblem(pattern: string): string | null {
  const p = pattern.trim();
  if (!p) return "Please write the number pattern.";
  if (p.length > 80) return "Please keep the pattern under 80 characters.";
  if (!ALLOWED.test(p)) return "The pattern may only hold letters, numbers, - / . _ and the {tokens}.";
  const tokens: string[] = p.match(/\{[^}]*\}/g) ?? [];
  const bad = tokens.find((t) => !(NUMBER_TOKENS as readonly string[]).includes(t));
  if (bad) return `${bad} is not a token. Use ${NUMBER_TOKENS.join(" ")}.`;
  if (/[{}]/.test(p.replace(/\{[^}]*\}/g, ""))) return "A { or } is not closed.";
  if (!tokens.includes("{seq}") && !tokens.includes("{seq3}")) return "The pattern needs {seq}: the running number that keeps every number different.";
  return null;
}

export interface NumberParts {
  prefix: string;
  dept: string;
  /** The quotation date, YYYY-MM-DD. */
  date: string;
  /** The financial year, e.g. "2026-27". */
  fy: string;
  seq: number;
}

/** The number as written on the sheet. Empty pieces (no prefix set) leave no stray slash. */
export function formatQuoteNumber(pattern: string, p: NumberParts): string {
  const [y, m] = p.date.split("-");
  const out = pattern
    .replace(/\{prefix\}/g, p.prefix.trim())
    .replace(/\{dept\}/g, p.dept)
    .replace(/\{mm\}/g, m ?? "")
    .replace(/\{yy\}/g, (y ?? "").slice(-2))
    .replace(/\{fy\}/g, p.fy)
    .replace(/\{seq3\}/g, String(p.seq).padStart(3, "0"))
    .replace(/\{seq\}/g, String(p.seq));
  return out.replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "").trim();
}

/** "R1", "R2" for revisions and amendments; "S1", "S2" for supplementary quotations. */
export const revisionLabel = (kind: "REVISION" | "AMENDMENT" | "SUPPLEMENTARY", no: number): string => `${kind === "SUPPLEMENTARY" ? "S" : "R"}${no}`;

/** The number with its revision: ACDRI/ENV/1220/72 R1. */
export const withRevision = (quoteNo: string, label: string): string => (label ? `${quoteNo} ${label}` : quoteNo);

// ---- How the running number counts (Settings > Quotations) -------------------------------------------------------------------------
// ACDRI has not decided whether the running number is one for the whole institute or one for each department, nor whether it starts
// again every month or every year. Both are settings that start EMPTY: nothing is chosen for ACDRI, and a quotation cannot be numbered
// until an admin has chosen both. "Year" is the financial year (April to March), the same as the earlier quotations' numbers.

export const COUNTER_SCOPES = ["INSTITUTE", "DEPARTMENT"] as const;
export const COUNTER_RESETS = ["YEAR", "MONTH"] as const;
export type CounterScope = (typeof COUNTER_SCOPES)[number];
export type CounterReset = (typeof COUNTER_RESETS)[number];

export const COUNTER_SCOPE_LABEL: Record<CounterScope, string> = { INSTITUTE: "One running number for the whole institute", DEPARTMENT: "A separate running number for each department" };
export const COUNTER_RESET_LABEL: Record<CounterReset, string> = { YEAR: "Starts again every financial year (April to March)", MONTH: "Starts again every month" };

export const isCounterScope = (v: unknown): v is CounterScope => (COUNTER_SCOPES as readonly unknown[]).includes(v);
export const isCounterReset = (v: unknown): v is CounterReset => (COUNTER_RESETS as readonly unknown[]).includes(v);

/** What is still to be chosen before a quotation can get a number, in plain words; null when both are chosen. */
export function counterChoiceProblem(scope: string | null | undefined, reset: string | null | undefined): string | null {
  if (!isCounterScope(scope) && !isCounterReset(reset)) return "The running number is not set up yet. An admin chooses how it counts and when it starts again in Settings > Quotations.";
  if (!isCounterScope(scope)) return "The running number is not set up yet: an admin has to choose whether it is for the whole institute or for each department (Settings > Quotations).";
  if (!isCounterReset(reset)) return "The running number is not set up yet: an admin has to choose whether it starts again every month or every year (Settings > Quotations).";
  return null;
}

/** Does the pattern show what the choices count by? Checked for the choices that are made (an empty choice is fine here). */
export function counterPatternProblem(pattern: string, scope: string | null | undefined, reset: string | null | undefined): string | null {
  const has = (t: string) => pattern.includes(t);
  if (scope === "DEPARTMENT" && !has("{dept}")) return "With a running number for each department, the number pattern needs {dept}, so two departments never show the same number.";
  if (reset === "MONTH" && !(has("{mm}") && (has("{yy}") || has("{fy}")))) return "With a running number that starts again every month, the number pattern needs the month and the year ({mm} and {yy}), so a number is not repeated next month.";
  if (reset === "YEAR" && !(has("{yy}") || has("{fy}"))) return "With a running number that starts again every year, the number pattern needs the year ({fy} or {yy}), so a number is not repeated next year.";
  return null;
}

/**
 * The counter a quotation takes its running number from. It is kept in the same place as the earlier quotations' counters, under a key
 * that cannot clash with theirs, and it is also stored on the quotation (its "fy" column) so that the pair (counter, running number) stays
 * unique. A new key (a new month, a new year, a department) starts again at 1.
 */
export function counterKey(scope: CounterScope, reset: CounterReset, deptCode: string, date: string, fy: string): string {
  return `ACDRI|${reset === "MONTH" ? date.slice(0, 7) : fy}|${scope === "DEPARTMENT" ? deptCode : "ALL"}`;
}
