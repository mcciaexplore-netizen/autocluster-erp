/**
 * The totals shown on the screen while a document is being typed. A box that is empty or half typed counts as nothing, so the figures
 * move as the person types; the server checks every box properly when the document is saved (lib/invoicing/docs.ts).
 */
import { calcDocument, taxModeFor, type CalcTotals, type TaxMode } from "./calc";
import { parsePct, parseQty, parseRupees, type RawLine } from "./docs";
import { lineKey, takeRest, type Rest } from "./order-rest";
import type { Rounding } from "./settings";

export interface Preview {
  mode: TaxMode | null;
  totals: CalcTotals;
}

/** The totals of the lines as typed, each line with its share, as they will be saved. `rest`: what is left of the order an invoice bills. */
export function previewTotals(lines: readonly RawLine[], mode: TaxMode, rounding: Rounding, rest?: Rest | null): CalcTotals {
  const calc = lines.map((l, i) => ({ key: lineKey(l.salesOrderLineId, i), qty: parseQty(l.qty) ?? "0", unitPricePaise: parseRupees(l.unitPrice) ?? 0, discountPct: parsePct(l.discountPct) ?? 0, gstPct: parsePct(l.gstPct) ?? 0 }));
  return takeRest(calcDocument(calc, mode, rounding), calc, mode, rest, rounding);
}

export function previewDocument(lines: readonly RawLine[], homeStateCode: string, placeOfSupplyCode: string, rounding: Rounding, rest?: Rest | null): Preview {
  const mode = taxModeFor(homeStateCode, placeOfSupplyCode);
  return { mode, totals: previewTotals(lines, mode ?? "CGST_SGST", rounding, rest) };
}
