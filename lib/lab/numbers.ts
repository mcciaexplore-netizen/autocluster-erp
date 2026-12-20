/**
 * Test report numbers. One report per sample, so the number is a base shared by the samples of a job with the sample's letter after it:
 * ACDRI/RPL/0926/0727 becomes ACDRI/RPL/0926/0727A, ...B, ...C. The pattern, how the running number counts (institute-wide or each
 * department) and when it starts again (month or financial year) are Settings > Lab work, EMPTY until ACDRI chooses: until then nothing is
 * numbered, and a notice says what is missing. A number is never reused, even when a report is cancelled.
 * Tokens as the quotation number ({prefix} {dept} {mm} {yy} {fy} {seq} {seq3}) plus {seq4}, the running number in four digits.
 */
import { counterChoiceProblem, counterPatternProblem, formatQuoteNumber, isCounterReset, isCounterScope, patternProblem, type CounterReset, type CounterScope } from "@/lib/quotes/number";

export const REPORT_NUMBER_TOKENS = ["{prefix}", "{dept}", "{mm}", "{yy}", "{fy}", "{seq}", "{seq3}", "{seq4}"] as const;
export const DEFAULT_REPORT_PATTERN = "{prefix}/{dept}/{mm}{yy}/{seq4}";

/** The part of the settings row the numbering needs (each may be empty). */
export interface ReportNumberSettings {
  /** Lab work's own prefix; when empty the Quotations number prefix is used (the caller fills `fallbackPrefix`). */
  reportPrefix: string | null;
  fallbackPrefix: string | null;
  reportPattern: string | null;
  reportScope: string | null;
  reportReset: string | null;
}

export const prefixOf = (s: ReportNumberSettings) => (s.reportPrefix?.trim() || s.fallbackPrefix?.trim() || "");

/** The pattern as the shared pattern checker understands it ({seq4} is a {seq3} there). */
const checkable = (pattern: string) => pattern.replace(/\{seq4\}/g, "{seq3}");

/** What is wrong with a report number pattern, in plain words; null when it is fine. */
export function reportPatternProblem(pattern: string): string | null {
  return patternProblem(checkable(pattern));
}

/** What is still to be set before a report can be numbered, in plain words; null when it can. Empty settings are the normal start. */
export function reportNumberProblem(s: ReportNumberSettings): string | null {
  const pattern = s.reportPattern?.trim() ?? "";
  if (!pattern) return "The test report number is not set up yet. An admin writes its pattern in Settings > Lab work.";
  const p = reportPatternProblem(pattern);
  if (p) return `The test report number pattern needs a look in Settings > Lab work. ${p}`;
  const c = counterChoiceProblem(s.reportScope, s.reportReset);
  if (c) return c.replace("The running number", "The test report number").replace("Settings > Quotations", "Settings > Lab work");
  const m = counterPatternProblem(pattern, s.reportScope, s.reportReset);
  if (m) return `The test report number pattern needs a look in Settings > Lab work. ${m}`;
  return null;
}

/** The base number (without the sample's letter) for one running number. */
export function formatReportBase(pattern: string, parts: { prefix: string; dept: string; date: string; fy: string; seq: number }): string {
  const withSeq4 = pattern.replace(/\{seq4\}/g, String(parts.seq).padStart(4, "0"));
  return formatQuoteNumber(withSeq4, parts);
}

/** The counter the running number comes from. A new month, financial year or department (as chosen) starts again at 1. */
export function reportCounterKey(scope: CounterScope, reset: CounterReset, deptCode: string, date: string, fy: string): string {
  return `REPORT|${reset === "MONTH" ? date.slice(0, 7) : fy}|${scope === "DEPARTMENT" ? deptCode : "ALL"}`;
}

/** Sample 1 is A, 2 is B ... 26 is Z, 27 is AA. */
export function sampleLetter(n: number): string {
  let out = "";
  let x = Math.max(1, Math.floor(n));
  while (x > 0) {
    const r = (x - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    x = Math.floor((x - 1) / 26);
  }
  return out;
}

export const reportNumber = (base: string, sampleNo: number) => `${base}${sampleLetter(sampleNo)}`;

export { isCounterReset, isCounterScope };
