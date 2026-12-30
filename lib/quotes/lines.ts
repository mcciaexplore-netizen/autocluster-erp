import { gstOn, type TaxMode } from "@/lib/invoicing/calc";
import { parseRupeesStrict, percentToBasisPoints, shareOfPaise } from "./strict-number";
import { unitOf } from "./units";
import { witnessChargePaise, type WitnessTerms } from "./witness";

/**
 * The money on ACDRI's quotation sheet: value = rate per unit (per hour unless a line says another) x quantity, a total, discounts ticked as boxes, tax. All in
 * paise (whole numbers), so nothing is lost to decimals. Plain functions: the builder uses them live in the browser and the server
 * uses them again when the quotation is saved.
 */
export interface SheetLine {
  testDetails: string;
  facility: string;
  /** The rate per the line's unit, in paise (per hour unless the line says another unit). */
  ratePaise: number;
  /** The quantity in the line's unit (hours, samples, cc, days...); for hours x samples, the product. */
  hours: number;
  /** The line's unit (lib/quotes/units.ts); empty is per hour. */
  unitCode?: string | null;
  /** Hours x samples only: the number of samples. On the form `hours` is then the hours; in the saved content it is the product. */
  samples?: number | null;
}

/** Hours may have up to 3 decimals (e.g. 2.5). The value is rounded to the nearest paisa. */
export function lineValuePaise(l: Pick<SheetLine, "ratePaise" | "hours">): number {
  // In whole thousandths of an hour, so 1.005 x 1.00 is 1.01 and not 1.00: the same figure the sales order works out in exact decimals (Issue #124).
  const milli = Math.round(l.hours * 1000);
  const exact = l.ratePaise * milli;
  return Math.abs(l.hours * 1000 - milli) < 1e-6 && Number.isSafeInteger(exact) ? Math.floor((exact + 500) / 1000) : Math.round(l.ratePaise * l.hours);
}

export interface Totals {
  subtotalPaise: number;
  /** The ticked discounts together (after the maximum), as a percentage. */
  tickedPct: number;
  specialPct: number;
  discountPaise: number;
  /** The witness charge (Issue #112); 0 when the quotation has none. It is part of the taxable value. */
  witnessPaise: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
}

/** The ticked discounts added together, cut down to the maximum when one is set (empty = no limit). */
export function combinedTickedPct(ticked: readonly string[], values: Readonly<Record<string, number | null | undefined>>, maxPct: number | null): number {
  const sum = ticked.reduce((s, k) => s + (values[k] ?? 0), 0);
  const capped = maxPct != null ? Math.min(sum, maxPct) : sum;
  return Math.round(capped * 100) / 100;
}

/**
 * `witness`: the witness charge the quotation is made with, or none. It is added to the taxable value, so the tax is worked out on it too.
 * `mode` CGST_SGST: CGST and SGST are equal, each half the rate of the taxable value rounded, and the tax is the two together (`gstOn`).
 * Otherwise the tax is the full rate worked out once: IGST, a state not known yet, or a quotation saved before the equal halves
 * (`halvesMode`), whose saved figures must not move.
 */
export function sheetTotals(lines: readonly Pick<SheetLine, "ratePaise" | "hours">[], tickedPct: number, specialPct: number | null, taxRate: number | null, witness: WitnessTerms | null = null, mode: TaxMode | null = null): Totals {
  const subtotalPaise = lines.reduce((s, l) => s + lineValuePaise(l), 0);
  const pct = Math.min(100, tickedPct + (specialPct ?? 0));
  const discountPaise = shareOfPaise(subtotalPaise, percentToBasisPoints(pct)); // whole numbers: 1.15% of 30.00 is 0.35 (Issue #124)
  const witnessPaise = witnessChargePaise(subtotalPaise, discountPaise, witness);
  const taxablePaise = subtotalPaise - discountPaise + witnessPaise;
  const taxPaise = !(taxRate != null && taxRate > 0) ? 0 : mode ? gstOn(taxablePaise, taxRate, mode).taxPaise : Math.round((taxablePaise * taxRate) / 100);
  return { subtotalPaise, tickedPct, specialPct: specialPct ?? 0, discountPaise, witnessPaise, taxablePaise, taxPaise, totalPaise: taxablePaise + taxPaise };
}

/** The tax mode to work a SAVED quotation out with: only one saved with equal halves uses them, so an older one keeps its figures to the paisa. */
export const halvesMode = (c: { taxMode?: TaxMode | null; equalHalves?: boolean }): TaxMode | null => (c.equalHalves ? (c.taxMode ?? null) : null);

/** Rupees typed by a person ("1,250.50") to paise; null when it is not a number. Typed text is read strictly: "0x10", "1e3", "-5" and letters give null. */
export function rupeesToPaise(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  return parseRupeesStrict(v);
}

export const paiseToRupees = (p: number): string => (p / 100).toFixed(2);

/** Problems with one line, in plain words (empty = fine); the words follow the line's own unit (Issue #114). */
export function lineProblem(l: SheetLine): string | null {
  const u = unitOf(l.unitCode);
  if (!l.testDetails.trim()) return "Please write the test details.";
  if (!l.facility.trim()) return "Please choose or write the facility used.";
  if (u.twoBoxes) {
    if (!(l.hours > 0)) return "Please enter the hours.";
    if (!((l.samples ?? 0) > 0)) return "Please enter the number of samples.";
    if (!Number.isInteger(l.samples)) return "The number of samples must be a whole number.";
  } else if (!(l.hours > 0)) return `Please enter the ${u.qtyHeader.charAt(0).toLowerCase()}${u.qtyHeader.slice(1)}.`;
  if (!Number.isFinite(l.ratePaise) || l.ratePaise <= 0) return `Please enter the rate ${u.per}.`;
  return null;
}
