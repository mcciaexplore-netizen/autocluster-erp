/**
 * What is left of a sales order's own money, for the invoice that bills the last of it (Issue #124). Each invoice works its tax out by itself, so
 * part-invoices can come to a paisa or two more or less than their order, and an order confirmed before the rounding was changed has other paise
 * than the same lines worked out today. So the invoice that finishes the order at the order's own prices takes exactly what the raised invoices
 * have not taken yet of the order's SAVED amounts: together the invoices are the order to the paisa, whatever it was. The same for a credit or
 * debit note for a whole invoice: it is that invoice's own amounts.
 * With rounding to whole rupees, the RUNNING total of the order's invoices is rounded, not each invoice by itself: every part is still a whole
 * number of rupees and within a rupee of its own value, and the last one no longer carries the rounding of all the earlier ones.
 * Plain functions: the screen shows with them what the server saves. db/invoicing-rest.ts reads the figures.
 */
import { roundTotal, shareOut, type CalcLineInput, type CalcTotals, type TaxMode } from "./calc";
import type { Rounding } from "./settings";

export interface RestLine {
  /** What is left to bill of this line. */
  left: number;
  unitPricePaise: number;
  discountPct: number;
  gstPct: number;
}
export interface Rest {
  mode: TaxMode;
  /** By sales order line; for a note, by the place of the line on its invoice (`lineKey`). */
  lines: Record<string, RestLine>;
  amounts: { subtotalPaise: number; discountPaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; grandPaise: number };
  /** What the raised invoices of the order come to, before and after rounding. Not there for a credit or debit note. */
  billed?: { exactPaise: number; grandPaise: number };
}

/** Quantities have three decimals. */
export const QTY_EPS = 0.0005;
export const lineKey = (salesOrderLineId: string | null | undefined, index: number): string => salesOrderLineId ?? `#${index}`;

/** Shares an amount over the lines by `weights`; when none of them has any weight, by `other`. */
const spread = (total: number, weights: number[], other: number[]) => shareOut(total, weights.some((w) => w > 0) ? weights : other);
const total = (xs: number[]) => xs.reduce((a, x) => a + x, 0);

/** The lines finish everything that is left, at the prices, discounts and tax rates of the order. */
function finishes(lines: readonly (CalcLineInput & { key: string })[], mode: TaxMode, rest: Rest): boolean {
  if (mode !== rest.mode) return false;
  const billed = new Map<string, number>();
  for (const l of lines) {
    const r = rest.lines[l.key];
    if (!r || r.unitPricePaise !== l.unitPricePaise || r.discountPct !== l.discountPct || r.gstPct !== l.gstPct) return false;
    billed.set(l.key, (billed.get(l.key) ?? 0) + Number(l.qty));
  }
  return Object.entries(rest.lines).every(([k, r]) => Math.abs(r.left - (billed.get(k) ?? 0)) < QTY_EPS);
}

const RUPEE = 100;

/** A part that does not finish the order, at the order's own prices: rounded so that the invoices so far come to their rounded running total. */
function roundPart(t: CalcTotals, lines: readonly (CalcLineInput & { key: string })[], mode: TaxMode, rest: Rest, rounding: Rounding): CalcTotals {
  if (rounding === "NONE" || !rest.billed || mode !== rest.mode) return t;
  for (const l of lines) {
    const r = rest.lines[l.key];
    if (!r || r.unitPricePaise !== l.unitPricePaise || r.discountPct !== l.discountPct || r.gstPct !== l.gstPct) return t;
  }
  let grandPaise = roundTotal(rest.billed.exactPaise + t.exactPaise, rounding) - rest.billed.grandPaise;
  // The tax of the parts can be a paisa above the order's, and rounding up would make a rupee of it: never past what is left of the order.
  if (grandPaise > rest.amounts.grandPaise && grandPaise - rest.amounts.grandPaise <= RUPEE) grandPaise = rest.amounts.grandPaise;
  // More than a rupee away: the earlier invoices were rounded in another way, so this one is rounded by itself.
  if (grandPaise < 0 || Math.abs(grandPaise - t.exactPaise) > RUPEE) return t;
  return { ...t, grandPaise, roundOffPaise: grandPaise - t.exactPaise };
}

/** The document's totals; exactly what is left of the order when the document finishes it, otherwise as they were worked out (rounded with the earlier invoices). */
export function takeRest(t: CalcTotals, lines: readonly (CalcLineInput & { key: string })[], mode: TaxMode, rest: Rest | null | undefined, rounding: Rounding): CalcTotals {
  if (!rest || !lines.length) return t;
  if (!finishes(lines, mode, rest)) return roundPart(t, lines, mode, rest, rounding);
  const a = rest.amounts;
  const taxablePaise = a.subtotalPaise - a.discountPaise;
  if ([...Object.values(a), taxablePaise].some((p) => !Number.isSafeInteger(p) || p < 0)) return t;
  const gross = spread(a.subtotalPaise, t.lines.map((l) => l.grossPaise), t.lines.map(() => 1));
  const discount = spread(a.discountPaise, t.lines.map((l) => l.discountPaise), gross);
  const taxable = gross.map((g, i) => g - discount[i]);
  const cgst = spread(a.cgstPaise, t.lines.map((l) => l.cgstPaise), taxable);
  const sgst = spread(a.sgstPaise, t.lines.map((l) => l.sgstPaise), taxable);
  const igst = spread(a.igstPaise, t.lines.map((l) => l.igstPaise), taxable);
  // Nothing to share an amount over (every line is free), or a line below nothing: leave it as it was worked out.
  if (total(gross) !== a.subtotalPaise || total(discount) !== a.discountPaise || total(cgst) !== a.cgstPaise || total(sgst) !== a.sgstPaise || total(igst) !== a.igstPaise || taxable.some((x) => x < 0)) return t;
  const taxPaise = a.cgstPaise + a.sgstPaise + a.igstPaise;
  const exactPaise = taxablePaise + taxPaise;
  return {
    lines: t.lines.map((_, i) => {
      const tax = cgst[i] + sgst[i] + igst[i];
      return { grossPaise: gross[i], discountPaise: discount[i], taxablePaise: taxable[i], taxPaise: tax, cgstPaise: cgst[i], sgstPaise: sgst[i], igstPaise: igst[i], totalPaise: taxable[i] + tax };
    }),
    subtotalPaise: a.subtotalPaise,
    discountPaise: a.discountPaise,
    taxablePaise,
    cgstPaise: a.cgstPaise,
    sgstPaise: a.sgstPaise,
    igstPaise: a.igstPaise,
    taxPaise,
    exactPaise,
    roundOffPaise: a.grandPaise - exactPaise,
    grandPaise: a.grandPaise,
  };
}
