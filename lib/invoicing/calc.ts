/**
 * The money on a sales order or an invoice, all in paise (whole numbers), so nothing is lost to decimals. Plain functions: the screen uses
 * them live while a document is typed and the server uses them again when it is saved or raised.
 *
 * The quoted rate is the price WITHOUT tax; the tax is added on top. For each line:
 *   gross   = quantity x rate
 *   taxable = gross less the discount (the discounts of the quotation, as one percentage)
 *   tax     = by the line's GST rate, to the paisa (`gstOn`)
 * Same state (the institute's state and the place of supply): CGST and SGST are equal, each half the GST rate of the taxable value (9% each
 * at 18%), rounded, and the tax is the two together (Pratik, 29 Dec 2026). Another state: all of it is IGST. The rounding choice in
 * Settings > Invoicing is applied once, to the grand total, and the difference is shown as "Round off".
 */
import Decimal from "decimal.js";
import { numberToIndianWords } from "@/lib/pricing";
import type { Rounding } from "./settings";

export type TaxMode = "CGST_SGST" | "IGST";

export interface CalcLineInput {
  qty: string | number;
  unitPricePaise: number;
  discountPct: number;
  gstPct: number;
}

export interface CalcLine {
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface CalcTotals {
  lines: CalcLine[];
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  /** Taxable value plus tax, before rounding. */
  exactPaise: number;
  roundOffPaise: number;
  grandPaise: number;
}

const half = (d: Decimal) => d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

/**
 * The GST on a taxable value. Same state: CGST and SGST are always equal, each half the rate of the taxable value rounded half up to the
 * paisa, and the tax is the two halves together (so it can be a paisa away from the full rate worked out once). Another state: IGST at the
 * full rate, rounded half up. The one rule for sales orders, invoices and quotations.
 */
export function gstOn(taxablePaise: number, gstPct: number, mode: TaxMode): { taxPaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number } {
  if (mode === "IGST") {
    const igstPaise = half(new Decimal(taxablePaise).times(gstPct).dividedBy(100));
    return { taxPaise: igstPaise, cgstPaise: 0, sgstPaise: 0, igstPaise };
  }
  const each = half(new Decimal(taxablePaise).times(gstPct).dividedBy(200));
  return { taxPaise: each * 2, cgstPaise: each, sgstPaise: each, igstPaise: 0 };
}

export function calcLine(l: CalcLineInput, mode: TaxMode): CalcLine {
  const grossD = new Decimal(l.qty || 0).times(l.unitPricePaise);
  const grossPaise = half(grossD);
  const taxablePaise = half(grossD.times(new Decimal(100).minus(l.discountPct)).dividedBy(100));
  const { taxPaise, cgstPaise, sgstPaise, igstPaise } = gstOn(taxablePaise, l.gstPct, mode);
  return { grossPaise, discountPaise: grossPaise - taxablePaise, taxablePaise, taxPaise, cgstPaise, sgstPaise, igstPaise, totalPaise: taxablePaise + taxPaise };
}

/** What the rounding choice does to an amount in paise (a whole number of rupees, or unchanged). */
export function roundTotal(exactPaise: number, rounding: Rounding): number {
  if (rounding === "NONE") return exactPaise;
  const r = exactPaise % 100;
  if (r === 0) return exactPaise;
  const down = exactPaise - r;
  if (rounding === "DOWN") return down;
  if (rounding === "UP") return down + 100;
  return r >= 50 ? down + 100 : down;
}

export function calcDocument(lines: readonly CalcLineInput[], mode: TaxMode, rounding: Rounding): CalcTotals {
  const rows = lines.map((l) => calcLine(l, mode));
  const sum = (pick: (l: CalcLine) => number) => rows.reduce((s, l) => s + pick(l), 0);
  const taxablePaise = sum((l) => l.taxablePaise);
  const taxPaise = sum((l) => l.taxPaise);
  const exactPaise = taxablePaise + taxPaise;
  const grandPaise = roundTotal(exactPaise, rounding);
  return {
    lines: rows,
    subtotalPaise: sum((l) => l.grossPaise),
    discountPaise: sum((l) => l.discountPaise),
    taxablePaise,
    cgstPaise: sum((l) => l.cgstPaise),
    sgstPaise: sum((l) => l.sgstPaise),
    igstPaise: sum((l) => l.igstPaise),
    taxPaise,
    exactPaise,
    roundOffPaise: grandPaise - exactPaise,
    grandPaise,
  };
}

/** The tax split by HSN/SAC code and rate: the table under the lines of a tax invoice. */
export interface TaxSummaryRow {
  hsnSac: string;
  gstPct: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

export function taxSummary(lines: readonly { hsnSac: string; gstPct: number }[], calc: readonly CalcLine[]): TaxSummaryRow[] {
  const rows = new Map<string, TaxSummaryRow>();
  lines.forEach((l, i) => {
    const c = calc[i];
    if (!c) return;
    const key = `${l.hsnSac}|${l.gstPct}`;
    const r = rows.get(key) ?? { hsnSac: l.hsnSac, gstPct: l.gstPct, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
    r.taxablePaise += c.taxablePaise;
    r.cgstPaise += c.cgstPaise;
    r.sgstPaise += c.sgstPaise;
    r.igstPaise += c.igstPaise;
    rows.set(key, r);
  });
  return [...rows.values()];
}

/** "Rupees One Lakh Twenty-Five Thousand and Fifty Paise Only" (Indian grouping). "Rupees" is written once. "Only" follows the setting. */
export function invoiceWords(paise: number, only: boolean): string {
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  let words = `Rupees ${numberToIndianWords(rupees)}`;
  if (p) words += ` and ${numberToIndianWords(p)} Paise`;
  return only ? `${words} Only` : words;
}

/** Same state: CGST and SGST; another state: IGST. null when the place of supply or the institute's own state is not known. */
export function taxModeFor(homeStateCode: string | null | undefined, placeCode: string | null | undefined): TaxMode | null {
  const home = (homeStateCode ?? "").trim();
  const place = (placeCode ?? "").trim();
  if (!home || !place) return null;
  return home === place ? "CGST_SGST" : "IGST";
}

/** numeric(14,2) holds up to 99,999,999,999,999 paise; a total beyond what a normal bill can be is refused in plain words. */
export const MAX_AMOUNT_PAISE = 99_999_999_999_999;
export function totalsProblem(t: Pick<CalcTotals, "subtotalPaise" | "taxablePaise" | "taxPaise" | "grandPaise">): string | null {
  if ([t.subtotalPaise, t.taxablePaise, t.taxPaise, t.grandPaise].some((p) => !Number.isFinite(p) || p > MAX_AMOUNT_PAISE)) return "The total is too large. Please check the quantities and rates.";
  return null;
}

export const toPaise = (rupees: string | number): number => new Decimal(rupees || 0).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
export const toRupeeString = (paise: number): string => new Decimal(paise).dividedBy(100).toFixed(2);

/** The date a payment is due: the invoice date plus the credit days (India's calendar day, as a plain date). */
export function dueDateOf(invoiceDate: string, creditDays: number): string {
  const [y, m, d] = invoiceDate.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + Math.max(0, Math.floor(creditDays))));
  return t.toISOString().slice(0, 10);
}
