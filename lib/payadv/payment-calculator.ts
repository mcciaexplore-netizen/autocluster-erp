/**
 * The "Arrears / TDS" payable calculator (pure). Same arithmetic as the original:
 *
 *   Payable = Basic - TDS(Basic) - TDS(Arrears)
 *
 * one shared TDS rate for both, arrears themselves are NOT added to the payable base (only the TDS on
 * an entered arrears amount is deducted). Everything is computed in integer paise / basis points so
 * values such as 31.2% never pick up binary floating-point cents.
 *
 * Which TDS rates are allowed is the organisation's list (pa_options, list key TDS_RATE), passed in.
 */
import { paiseToRupees, toPaise } from "../pricing";
import { DEFAULT_TDS_RATES } from "./org-settings";

/** A TDS rate in percent, e.g. 10 or 31.2. */
export type TdsPercentage = number;

/** The TDS list of a new organisation, as numbers (0, 1, 2, 5, 10, 31.2). */
export const DEFAULT_TDS_PERCENTAGES: readonly number[] = DEFAULT_TDS_RATES.map(Number);

/**
 * Reads the organisation's TDS_RATE option values (text such as "31.2") into numbers: invalid or negative
 * entries and values above 100 are dropped, duplicates removed, result sorted ascending.
 */
export function parseTdsRates(values: readonly string[]): number[] {
  const seen = new Set<number>();
  for (const raw of values) {
    const text = raw.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) continue;
    const rate = Number(text);
    if (rate > 100) continue;
    seen.add(rate);
  }
  return [...seen].sort((a, b) => a - b);
}

export function isAllowedTdsRate(percent: number, allowedRates: readonly number[]): boolean {
  return allowedRates.includes(percent);
}

/** Percentage calculation in integer paise and basis points. Returns rupees. */
export function tdsAmount(amount: number, percent: TdsPercentage): number {
  const basisPoints = Math.round(percent * 100);
  return paiseToRupees(Math.round((toPaise(amount) * basisPoints) / 10_000));
}

export interface PayableInput {
  basicAmount: number;
  arrearsAmount?: number | null;
  currentTdsPercent: TdsPercentage;
}

export interface PayableResult {
  arrearsTdsAmount: number;
  currentTdsAmount: number;
  totalTdsAmount: number;
  payableAmount: number;
}

/**
 * `allowedRates` (the organisation's TDS list) is optional here: when given, a rate outside it is
 * refused with an Error, so a stale browser can never save a rate the organisation no longer allows.
 */
export function calculatePayable(input: PayableInput, allowedRates?: readonly number[]): PayableResult {
  if (allowedRates && !isAllowedTdsRate(input.currentTdsPercent, allowedRates)) {
    throw new Error(`A TDS rate of ${input.currentTdsPercent}% is not one of the allowed rates.`);
  }
  const arrearsAmount = input.arrearsAmount ?? 0;
  const arrearsTdsAmount = arrearsAmount > 0 ? tdsAmount(arrearsAmount, input.currentTdsPercent) : 0;
  const currentTdsAmount = tdsAmount(input.basicAmount, input.currentTdsPercent);
  const totalTdsPaise = toPaise(arrearsTdsAmount) + toPaise(currentTdsAmount);
  // Arrears themselves are not added to the payable base; only the TDS on an entered arrears amount is deducted.
  const payablePaise = toPaise(input.basicAmount) - totalTdsPaise;
  return {
    arrearsTdsAmount,
    currentTdsAmount,
    totalTdsAmount: paiseToRupees(totalTdsPaise),
    payableAmount: paiseToRupees(payablePaise),
  };
}
