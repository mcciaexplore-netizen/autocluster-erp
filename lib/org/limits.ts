/** Limits the Organisation settings share between the page (said before anything is asked) and the server (checked again). No server-only imports. */
import { withoutGrouping } from "@/lib/quotes/strict-number";

/** The most the emergency goods receipt limit may be, in whole rupees: Rs 10,00,000 (issue #39). */
export const EMERGENCY_LIMIT_MAX = 1_000_000;

/** What the page and the server say when the amount is not a whole number of rupees from 0 to the top. */
export const EMERGENCY_LIMIT_PROBLEM = `Please enter a whole number of rupees, from 0 to ${EMERGENCY_LIMIT_MAX.toLocaleString("en-IN")}.`;

/** The rupees typed in the box ("5000" or "5,000"), or null when it is not a whole number from 0 to the top. */
export function emergencyLimitFromText(text: string): number | null {
  const digits = withoutGrouping(text);
  if (digits == null || !/^\d{1,9}$/.test(digits)) return null;
  const n = Number(digits);
  return n <= EMERGENCY_LIMIT_MAX ? n : null;
}
