/**
 * What ACDRI charges for outsourced work (Pratik's answer 2): the vendor's cost plus a margin that is set for each department in
 * Settings > Purchase. Plain data and functions, safe in the browser, the server and the tests.
 */
import { cleanLine } from "./limits";

/** The highest margin one box may hold (percent): a typing slip, not a business rule. Matches the database check. */
export const MAX_MARGIN_PCT = 1000;

/** "12", "12.5" or "12.50" as a percentage text with two decimals ("12.50"), or a plain message. Empty is not allowed: clear the row instead. */
export function cleanMargin(text: unknown, what = "the margin"): string {
  const t = cleanLine(text, 10, what).replace(/%$/, "").trim();
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t) || Number(t) > MAX_MARGIN_PCT) throw new Error(`Please write ${what} as a percentage from 0 to ${MAX_MARGIN_PCT}, like 15 or 12.5.`);
  return Number(t).toFixed(2);
}

/** ACDRI's charge for a vendor's cost (whole paise) at a margin in percent: the cost plus the margin, rounded to the paisa. */
export function chargeWithMargin(vendorPaise: number, marginPct: string | number): number {
  const pct = Number(marginPct);
  if (!Number.isFinite(pct) || pct < 0) return vendorPaise;
  return Math.round(vendorPaise * (1 + pct / 100));
}

/** The margin shown without a trailing ".00": "15", "12.5". */
export const marginLabel = (pct: string | number): string => `${Number(pct)}%`;
