/**
 * Purchase document numbers: one pattern for each of the purchase request, the PCS, the purchase order and the goods receipt (Settings >
 * Purchase). Tokens as the quotation number ({prefix} {dept} {mm} {yy} {fy} {seq} {seq3}) plus {seq4}. How the running number counts (the
 * whole institute or each department) and when it starts again (month or financial year) are EMPTY until ACDRI chooses: until then
 * nothing is numbered, a notice says what is missing, and nothing is saved. A number is never reused. Plain functions, safe everywhere.
 */
import { counterChoiceProblem, counterPatternProblem, formatQuoteNumber, patternProblem, type CounterReset, type CounterScope } from "@/lib/quotes/number";

export const SERIES = ["REQUEST", "PCS", "PO", "GRN"] as const;
export type Series = (typeof SERIES)[number];
export const isSeries = (v: unknown): v is Series => (SERIES as readonly unknown[]).includes(v);

export const SERIES_LABEL: Record<Series, string> = { REQUEST: "purchase request", PCS: "PCS", PO: "purchase order", GRN: "goods receipt" };
export const SERIES_TITLE: Record<Series, string> = { REQUEST: "Purchase request number", PCS: "PCS number", PO: "Purchase order number", GRN: "Goods receipt number" };
export const NUMBER_TOKENS = ["{prefix}", "{dept}", "{mm}", "{yy}", "{fy}", "{seq}", "{seq3}", "{seq4}"] as const;
export const DEFAULT_PATTERN = "{prefix}/{fy}/{seq4}";

/** The part of a series' settings row the numbering needs (each may be empty). */
export interface SeriesSettings {
  prefix: string | null;
  pattern: string | null;
  scope: string | null;
  reset: string | null;
}

/** The pattern as the shared pattern checker understands it ({seq4} is a {seq3} there). */
const checkable = (pattern: string) => pattern.replace(/\{seq4\}/g, "{seq3}");

export const seriesPatternProblem = (pattern: string): string | null => patternProblem(checkable(pattern));

/** What is still to be set before this kind of document can be numbered, in plain words; null when it can. Empty settings are the normal start. */
export function numberProblem(series: Series, s: SeriesSettings): string | null {
  const what = SERIES_LABEL[series];
  const where = "Settings > Purchase";
  const pattern = s.pattern?.trim() ?? "";
  if (!pattern) return `The ${what} number is not set up yet. An admin writes its pattern in ${where}.`;
  const p = seriesPatternProblem(pattern);
  if (p) return `The ${what} number pattern needs a look in ${where}. ${p}`;
  const c = counterChoiceProblem(s.scope, s.reset);
  if (c) return c.replace("The running number", `The ${what} number`).replace("Settings > Quotations", where);
  const m = counterPatternProblem(pattern, s.scope, s.reset);
  if (m) return `The ${what} number pattern needs a look in ${where}. ${m}`;
  return null;
}

/** The number as written on the document. */
export function formatNumber(pattern: string, parts: { prefix: string; dept: string; date: string; fy: string; seq: number }): string {
  return formatQuoteNumber(pattern.replace(/\{seq4\}/g, String(parts.seq).padStart(4, "0")), parts);
}

/** The counter the running number comes from. A new month, financial year or department (as chosen) starts again at 1. */
export function counterKeyFor(series: Series, scope: CounterScope, reset: CounterReset, deptCode: string, date: string, fy: string): string {
  return `${series}|${reset === "MONTH" ? date.slice(0, 7) : fy}|${scope === "DEPARTMENT" ? deptCode : "ALL"}`;
}
