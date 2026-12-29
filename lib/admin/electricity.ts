/**
 * Admin's electricity rules (Module 10, part 1, stage A2): reading what is typed for a price per unit and a meter reading, the units used between two
 * readings, what they cost, and which arrangement was in force on a day. Plain functions, no database and no Next.js, so the screens, the writers and the
 * tests share them. Money is whole paise; the price of ONE unit is kept in paise with two decimals (a price of 9.375 rupees a unit is "937.50"), so the
 * amount for the units is worked in whole numbers (BigInt) and rounded once, to the paisa, at the end.
 */

import { withoutGrouping } from "@/lib/quotes/strict-number";

export type ElectricityMode = "FIXED" | "METER";

/** The dearest price for one unit that can be saved: 1,000 rupees. A typing slip (95 for 9.5 is fine, 9500 is not) is refused. */
export const MAX_UNIT_RATE_RUPEES = 1000;
/** The biggest meter reading that can be saved. */
export const MAX_READING = 99_999_999.99;

export interface ElectricityTerm {
  fromDate: string;
  toDate: string;
  mode: ElectricityMode;
  /** Paise a month, when the mode is FIXED. */
  fixedMonthlyPaise: number | null;
  /** Paise for one unit, as the text the database keeps ("937.50"), when the mode is METER. */
  unitRatePaise: string | null;
}

/** "9.5", "9.375", "₹ 9.50" as rupees for one unit, up to four decimals, to the price the database keeps in paise ("950.00"); throws a plain message when it is not a sensible price. */
export function parseUnitRate(text: unknown): string {
  const t = withoutGrouping(String(text ?? "")) ?? "";
  if (!/^\d{1,4}(\.\d{1,4})?$/.test(t) || Number(t) <= 0) throw new Error("Please write the price of one unit in rupees as a number above zero, for example 9.5 or 9.375.");
  if (Number(t) > MAX_UNIT_RATE_RUPEES) throw new Error(`The price of one unit looks too large. Please check it (the most that can be saved is ${MAX_UNIT_RATE_RUPEES.toLocaleString("en-IN")} rupees a unit).`);
  const [whole, frac = ""] = t.split(".");
  const e4 = BigInt(whole) * BigInt(10000) + BigInt(frac.padEnd(4, "0"));
  return paiseText(e4);
}

/** Ten-thousandths of a rupee as the paise text with two decimals ("93750" -> "937.50"). */
function paiseText(e4: bigint): string {
  const hundredths = e4; // 1 rupee = 10000 e4 = 100 paise, so paise*100 = e4
  return `${hundredths / BigInt(100)}.${String(hundredths % BigInt(100)).padStart(2, "0")}`;
}

/** The paise text ("937.50") as ten-thousandths of a rupee, a whole number. */
export function rateE4(paise: string): bigint {
  const [whole, frac = ""] = paise.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(frac.padEnd(2, "0").slice(0, 2));
}

/** A price for one unit as text for the screen: "₹9.50" (the decimals past the second only when there are any: "₹9.375"). */
export function unitRateText(paise: string): string {
  const e4 = rateE4(paise);
  const whole = e4 / BigInt(10000);
  const frac = String(e4 % BigInt(10000)).padStart(4, "0").replace(/0+$/, "").padEnd(2, "0");
  return `₹${whole.toLocaleString("en-IN")}.${frac}`;
}

/** The meter reading as typed ("12,345.5") as the two-decimal text the database keeps; throws a plain message when it is not a number. */
export function parseReading(text: unknown): string {
  const t = withoutGrouping(String(text ?? "")) ?? "";
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(t)) throw new Error("Please write the meter reading as a number, for example 12345 or 12345.5.");
  return Number(t).toFixed(2);
}

const hundredths = (reading: string): bigint => {
  const [whole, frac = ""] = reading.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(frac.padEnd(2, "0").slice(0, 2));
};
const fromHundredths = (h: bigint): string => `${h / BigInt(100)}.${String(h % BigInt(100)).padStart(2, "0")}`;

/** Units between two readings (the later minus the earlier), as two-decimal text; null when the later one is lower (a wrong reading or a meter that was changed). */
export function unitsBetween(earlier: string, later: string): string | null {
  const d = hundredths(later) - hundredths(earlier);
  return d < BigInt(0) ? null : fromHundredths(d);
}

/** What the units cost at a price for one unit, in whole paise, rounded half up once at the end. */
export function amountForUnits(units: string, paisePerUnit: string): number {
  return Number((hundredths(units) * rateE4(paisePerUnit) + BigInt(5000)) / BigInt(10000));
}

/** The arrangement in force on a day, or null. */
export function termOn<T extends { fromDate: string; toDate: string }>(terms: T[], day: string): T | null {
  return terms.find((t) => t.fromDate <= day && day <= t.toDate) ?? null;
}

const rupeesText = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One arrangement in plain words: "₹2,000.00 a month, fixed" or "₹9.50 a unit, by the meter". */
export function describeTerm(t: Pick<ElectricityTerm, "mode" | "fixedMonthlyPaise" | "unitRatePaise">): string {
  if (t.mode === "FIXED") return `${rupeesText(t.fixedMonthlyPaise ?? 0)} a month, fixed`;
  return `${unitRateText(t.unitRatePaise ?? "0")} a unit, by the meter`;
}

/** Are two arrangements the same (mode and amount)? A change to the same thing is refused. */
export function sameTerm(a: Pick<ElectricityTerm, "mode" | "fixedMonthlyPaise" | "unitRatePaise">, b: Pick<ElectricityTerm, "mode" | "fixedMonthlyPaise" | "unitRatePaise">): boolean {
  if (a.mode !== b.mode) return false;
  return a.mode === "FIXED" ? a.fixedMonthlyPaise === b.fixedMonthlyPaise : rateE4(a.unitRatePaise ?? "0") === rateE4(b.unitRatePaise ?? "0");
}

export interface ReadingInput {
  id: string;
  readOn: string;
  reading: string;
  note: string;
  byName: string;
}
export interface ReadingLine extends ReadingInput {
  /** The reading before this one, or null for the first (the starting reading). */
  previous: string | null;
  /** Units since the previous reading; null for the first reading, or when the number went down. */
  units: string | null;
  /** What those units cost at the price in force on the reading's day (paise); null when the arrangement then was not by the meter. */
  amountPaise: number | null;
  /** The price used, as text for the screen. */
  rateText: string | null;
  /** The number went down since the last reading: shown as a warning. */
  wentDown: boolean;
}

/** Each reading with the units since the one before and what they cost, oldest first. */
export function readingLines(readings: ReadingInput[], terms: ElectricityTerm[]): ReadingLine[] {
  const sorted = [...readings].sort((a, b) => a.readOn.localeCompare(b.readOn));
  return sorted.map((r, i): ReadingLine => {
    const prev = i > 0 ? sorted[i - 1] : null;
    const units = prev ? unitsBetween(prev.reading, r.reading) : null;
    const term = termOn(terms, r.readOn);
    const metered = term && term.mode === "METER" && term.unitRatePaise ? term : null;
    return {
      ...r,
      previous: prev ? prev.reading : null,
      units,
      amountPaise: units != null && metered ? amountForUnits(units, metered.unitRatePaise!) : null,
      rateText: metered ? unitRateText(metered.unitRatePaise!) : null,
      wentDown: !!prev && units == null,
    };
  });
}
