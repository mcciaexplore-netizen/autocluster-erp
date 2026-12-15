/**
 * Settings > Users > Import from Excel: what the browser and the server share (the size limit and the answer's shape).
 * The import itself is scripts/onboarding/importer.ts, run by app/api/settings/onboarding-import/route.ts.
 * Plain module: safe in the browser.
 */
export const ONBOARDING_MAX_BYTES = 5 * 1024 * 1024;
export const ONBOARDING_TOO_BIG = "This file is bigger than 5 MB. The onboarding workbook is much smaller: please download the template again and copy your rows into it.";
export const ONBOARDING_DEMO_APPLY =
  "This is the demo site, so the file was only checked and nothing was imported. On your own copy of the ERP, Import now adds everything listed here.";

export interface OnboardingResult {
  /** No problems (check) / everything written (apply). */
  ok: boolean;
  applied: boolean;
  problems: { tab: string; row: number | null; message: string }[];
  /** Check only: what Import now would do, per tab. */
  plan: { tab: string; text: string }[];
  /** After the import: per tab. */
  tallies: { tab: string; added: number; changed: number; unchanged: number }[];
  /** Other plain lines (the Payment Desk, HR Studio, a demo-site note). */
  notes: string[];
  needsPassword: { name: string; email: string }[];
  notImported: string[];
}
