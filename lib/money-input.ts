import { toPaise } from "./pricing";
import { withoutGrouping } from "./quotes/strict-number";

/** Parses what staff type into an amount box ("1,25,000.50", "₹ 8496") into paise; null when it isn't a valid amount. */
export function parseRupees(text: string): number | null {
  const s = withoutGrouping(text);
  if (s == null || !/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return toPaise(s);
}
