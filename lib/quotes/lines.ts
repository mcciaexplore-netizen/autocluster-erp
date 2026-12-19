/**
 * The money on ACDRI's quotation sheet: value = rate per hour x number of hours, a total, discounts ticked as boxes, tax. All in
 * paise (whole numbers), so nothing is lost to decimals. Plain functions: the builder uses them live in the browser and the server
 * uses them again when the quotation is saved.
 */
export interface SheetLine {
  testDetails: string;
  facility: string;
  /** Rate per hour, in paise. */
  ratePaise: number;
  hours: number;
}

/** Hours may have up to 3 decimals (e.g. 2.5). The value is rounded to the nearest paisa. */
export const lineValuePaise = (l: Pick<SheetLine, "ratePaise" | "hours">): number => Math.round(l.ratePaise * l.hours);

export interface Totals {
  subtotalPaise: number;
  /** The ticked discounts together (after the maximum), as a percentage. */
  tickedPct: number;
  specialPct: number;
  discountPaise: number;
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

export function sheetTotals(lines: readonly Pick<SheetLine, "ratePaise" | "hours">[], tickedPct: number, specialPct: number | null, taxRate: number | null): Totals {
  const subtotalPaise = lines.reduce((s, l) => s + lineValuePaise(l), 0);
  const pct = Math.min(100, tickedPct + (specialPct ?? 0));
  const discountPaise = Math.round((subtotalPaise * pct) / 100);
  const taxablePaise = subtotalPaise - discountPaise;
  const taxPaise = taxRate != null && taxRate > 0 ? Math.round((taxablePaise * taxRate) / 100) : 0;
  return { subtotalPaise, tickedPct, specialPct: specialPct ?? 0, discountPaise, taxablePaise, taxPaise, totalPaise: taxablePaise + taxPaise };
}

/** Rupees typed by a person ("1,250.50") to paise; null when it is not a number. */
export function rupeesToPaise(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,\s₹]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export const paiseToRupees = (p: number): string => (p / 100).toFixed(2);

/** Problems with one line, in plain words (empty = fine). */
export function lineProblem(l: SheetLine): string | null {
  if (!l.testDetails.trim()) return "Please write the test details.";
  if (!l.facility.trim()) return "Please choose or write the facility used.";
  if (!(l.hours > 0)) return "Please enter the number of hours.";
  if (!Number.isFinite(l.ratePaise) || l.ratePaise <= 0) return "Please enter the rate per hour.";
  return null;
}
