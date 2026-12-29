/**
 * The money on a sales order or an invoice, all in paise (whole numbers), so nothing is lost to decimals. Plain functions: the screen uses
 * them live while a document is typed and the server uses them again when it is saved or raised.
 *
 * The quoted rate is the price WITHOUT tax; the tax is added on top. For each line:
 *   gross   = quantity x rate, to the paisa
 *   taxable = gross less the discount (the discounts of the quotation, as one percentage)
 *   tax     = by the line's GST rate (`gstOn`)
 * The discount and the tax are each worked out ONCE for all the lines that share the percentage, exactly as the quotation does, and then shared
 * out over those lines to the paisa (`shareOut`). So an unchanged order is the quotation to the paisa, and the lines always add up to the
 * document (Issue #124). Working each line out by itself and adding up came to a few paise more or less.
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

/** One line by itself. In a document use `calcDocument`: its lines carry their share of the document's discount and tax. */
export function calcLine(l: CalcLineInput, mode: TaxMode): CalcLine {
  return calcLines([l], mode)[0];
}

/**
 * Shares a whole number of paise over parts in proportion to their weights, so that they add up exactly: everyone gets the whole paise of their
 * share, and the paise left over go to the largest remainders (the earlier line first when they are equal).
 */
export function shareOut(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, w) => a + BigInt(w), BigInt(0));
  if (sum <= BigInt(0) || total <= 0) return weights.map(() => 0);
  const parts = weights.map((w, i) => {
    const n = BigInt(total) * BigInt(w);
    return { i, whole: Number(n / sum), rest: n % sum };
  });
  let left = total - parts.reduce((a, x) => a + x.whole, 0);
  for (const x of [...parts].sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1))) {
    if (left <= 0) break;
    x.whole += 1;
    left -= 1;
  }
  return parts.map((x) => x.whole);
}

/** Puts the lines that share a percentage together, works the amount out once for them all, and shares it out: one amount for each line. */
function perGroup(amounts: readonly number[], pcts: readonly number[], work: (sum: number, pct: number) => number): number[] {
  const out = amounts.map(() => 0);
  for (const pct of new Set(pcts)) {
    const idx = pcts.flatMap((x, i) => (x === pct ? [i] : []));
    const weights = idx.map((i) => amounts[i]);
    shareOut(work(weights.reduce((a, w) => a + w, 0), pct), weights).forEach((v, k) => (out[idx[k]] = v));
  }
  return out;
}

function calcLines(lines: readonly CalcLineInput[], mode: TaxMode): CalcLine[] {
  // An amount too large to be a bill (totalsProblem refuses it) is kept out of the whole-number arithmetic.
  const gross = lines.map((l) => half(new Decimal(l.qty || 0).times(l.unitPricePaise)));
  if (gross.some((g) => !Number.isSafeInteger(g)))
    return gross.map((g) => ({ grossPaise: g, discountPaise: 0, taxablePaise: g, taxPaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: g }));
  const discount = perGroup(gross, lines.map((l) => l.discountPct), (sum, pct) => half(new Decimal(sum).times(pct).dividedBy(100)));
  const taxable = gross.map((g, i) => g - discount[i]);
  const rates = lines.map((l) => l.gstPct);
  const cgst = perGroup(taxable, rates, (sum, pct) => gstOn(sum, pct, mode).cgstPaise);
  const igst = perGroup(taxable, rates, (sum, pct) => gstOn(sum, pct, mode).igstPaise);
  return lines.map((_, i) => {
    const taxPaise = cgst[i] * 2 + igst[i];
    return { grossPaise: gross[i], discountPaise: discount[i], taxablePaise: taxable[i], taxPaise, cgstPaise: cgst[i], sgstPaise: cgst[i], igstPaise: igst[i], totalPaise: taxable[i] + taxPaise };
  });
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
  const rows = calcLines(lines, mode);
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

export function taxSummary(lines: readonly { hsnSac: string; gstPct: number }[], calc: readonly Pick<CalcLine, "taxablePaise" | "cgstPaise" | "sgstPaise" | "igstPaise">[]): TaxSummaryRow[] {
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
