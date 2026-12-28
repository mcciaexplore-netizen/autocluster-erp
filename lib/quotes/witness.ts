/**
 * The witness charge on ACDRI's quotation sheet (Issue #112): when the customer (or an inspector) witnesses the test, ACDRI adds a charge that is a
 * percentage of the basic amount. The percentage and what it is taken on are Settings > Quotations values (only an Admin changes them); nothing about
 * them is written here. All money is paise (whole numbers). Plain functions: safe in the browser, the server and the tests.
 */
import { parsePercentStrict, percentToBasisPoints, shareOfPaise } from "./strict-number";

export const WITNESS_BASES = ["AFTER_DISCOUNT", "BEFORE_DISCOUNT"] as const;
export type WitnessBase = (typeof WITNESS_BASES)[number];

export const isWitnessBase = (v: unknown): v is WitnessBase => typeof v === "string" && (WITNESS_BASES as readonly string[]).includes(v);

/** How each choice reads on screen and on the sheet. */
export const WITNESS_BASE_LABEL: Record<WitnessBase, string> = {
  AFTER_DISCOUNT: "amount after discounts",
  BEFORE_DISCOUNT: "amount before discounts",
};

/** What a quotation holds about its witness charge: both are kept with the quotation, so a later change in Settings does not move it. */
export interface WitnessTerms {
  pct: number;
  base: WitnessBase;
}

/** The percentage as a person reads it: 10, 12.5 (no trailing zeros). */
export const pctText = (n: number): string => String(Math.round(n * 100) / 100);

const PCT_RULE = "The witness charge must be digits with up to two decimals, above 0 and up to 100 (for example 10 or 12.5), or empty. No letters, signs or spaces.";

/**
 * What is wrong with a percentage typed in Settings, in plain words; empty text is allowed (no witness charge can be added until one is set).
 * It is read with the one strict parser (lib/quotes/strict-number.ts): "0x10", "1e1", "+5", "-5" and "5%" are refused, here and on the server.
 */
export function witnessPctProblem(v: string): string | null {
  const t = (v ?? "").trim();
  if (t === "") return null;
  const n = parsePercentStrict(t);
  return n == null || n <= 0 ? PCT_RULE : null;
}

/**
 * The charge: the percentage of the subtotal (before discounts) or of the amount after discounts, rounded half up to the paisa. Never negative.
 * Whole numbers only (the percentage as basis points, 1% = 100), so 1.15% of 30.00 is 0.35 and no decimal ever lands on the wrong side of a half.
 */
export function witnessChargePaise(subtotalPaise: number, discountPaise: number, terms: WitnessTerms | null | undefined): number {
  if (!terms || !(terms.pct > 0)) return 0;
  const base = terms.base === "BEFORE_DISCOUNT" ? subtotalPaise : subtotalPaise - discountPaise;
  return shareOfPaise(base, percentToBasisPoints(terms.pct));
}

/** The tick box's words, following what the charge is taken on (Settings > Quotations): "Witness charges: 10% of the amount after discounts" or "... before discounts". */
export const witnessTickLabel = (t: WitnessTerms): string => `Witness charges: ${pctText(t.pct)}% of the ${WITNESS_BASE_LABEL[t.base]}`;

/** The row on the sheet: "Witness charges (10% of the amount after discounts)". */
export const witnessRowLabel = (t: WitnessTerms): string => `Witness charges (${pctText(t.pct)}% of the ${WITNESS_BASE_LABEL[t.base]})`;

/** What a quotation saved before the witness charge existed, or saved without it, holds. */
export function witnessOf(pct: string | number | null | undefined, base: string | null | undefined): WitnessTerms | null {
  if (pct == null || pct === "") return null;
  const n = Number(pct);
  if (!(n > 0) || !isWitnessBase(base)) return null;
  return { pct: n, base };
}
