/**
 * The numbers Projects hands out: the inward register number, the challan numbers (out and in) and the delivery challan number.
 * They work like the quotation number (lib/quotes/number.ts): a pattern with {tokens}, and a running number that counts for the whole
 * institute or for each department and starts again every month or every financial year. ACDRI has not chosen the pattern (challans,
 * delivery), nor how the running number counts (anything), so every one of these starts EMPTY in Settings > Projects: until it is chosen,
 * a notice says what is missing and nothing is saved. Numbers are never reused.
 * Plain functions: safe in the browser, the server and the tests.
 */
import { counterChoiceProblem, counterPatternProblem, isCounterReset, isCounterScope, patternProblem, type CounterReset, type CounterScope } from "@/lib/quotes/number";

export const SERIES = ["INWARD", "CHALLAN_OUT", "CHALLAN_IN", "DELIVERY"] as const;
export type Series = (typeof SERIES)[number];

export const SERIES_LABEL: Record<Series, string> = {
  INWARD: "inward register number",
  CHALLAN_OUT: "challan (out) number",
  CHALLAN_IN: "challan (in) number",
  DELIVERY: "delivery challan number",
};

/** The part of the settings row the numbers need (every field may be empty). */
export interface SeriesSettings {
  numberPrefix: string | null;
  inwardPattern: string | null;
  inwardScope: string | null;
  inwardReset: string | null;
  challanOutPattern: string | null;
  challanInPattern: string | null;
  deliveryPattern: string | null;
  challanScope: string | null;
  challanReset: string | null;
}

export interface SeriesSetup {
  pattern: string;
  scope: string | null;
  reset: string | null;
}

export function seriesSetup(s: SeriesSettings, series: Series): SeriesSetup {
  if (series === "INWARD") return { pattern: s.inwardPattern?.trim() ?? "", scope: s.inwardScope, reset: s.inwardReset };
  const pattern = series === "CHALLAN_OUT" ? s.challanOutPattern : series === "CHALLAN_IN" ? s.challanInPattern : s.deliveryPattern;
  return { pattern: pattern?.trim() ?? "", scope: s.challanScope, reset: s.challanReset };
}

/**
 * What is still to be set before this kind of number can be given, in plain words; null when it can. An empty pattern and empty
 * choices are the normal state before ACDRI chooses, so they are a notice, not an error.
 */
export function seriesProblem(s: SeriesSettings, series: Series): string | null {
  const x = seriesSetup(s, series);
  const what = SERIES_LABEL[series];
  if (!x.pattern) return `The ${what} is not set up yet. An admin writes its pattern in Settings > Projects.`;
  const p = patternProblem(x.pattern);
  if (p) return `The ${what} pattern needs a look in Settings > Projects. ${p}`;
  const c = counterChoiceProblem(x.scope, x.reset);
  if (c) return c.replace("The running number", `The ${what}`).replace("Settings > Quotations", "Settings > Projects");
  const m = counterPatternProblem(x.pattern, x.scope, x.reset);
  if (m) return `The ${what} pattern needs a look in Settings > Projects. ${m}`;
  return null;
}

/** All the notices for one screen: only the series it needs. */
export const seriesNotices = (s: SeriesSettings, series: readonly Series[]): string[] => series.map((x) => seriesProblem(s, x)).filter((x): x is string => !!x);

/** The counter a number takes its running number from. Each series counts on its own; a new month, year or department starts again at 1. */
export function projectCounterKey(series: Series, scope: CounterScope, reset: CounterReset, deptCode: string, date: string, fy: string): string {
  return `${series}|${reset === "MONTH" ? date.slice(0, 7) : fy}|${scope === "DEPARTMENT" ? deptCode : "ALL"}`;
}

export { isCounterReset, isCounterScope };
