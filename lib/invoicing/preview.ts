/**
 * The totals shown on the screen while a document is being typed. A box that is empty or half typed counts as nothing, so the figures
 * move as the person types; the server checks every box properly when the document is saved (lib/invoicing/docs.ts).
 */
import { calcDocument, taxModeFor, type CalcTotals, type TaxMode } from "./calc";
import { parsePct, parseQty, parseRupees, type RawLine } from "./docs";
import type { Rounding } from "./settings";

export interface Preview {
  mode: TaxMode | null;
  totals: CalcTotals;
}

export function previewDocument(lines: readonly RawLine[], homeStateCode: string, placeOfSupplyCode: string, rounding: Rounding): Preview {
  const mode = taxModeFor(homeStateCode, placeOfSupplyCode);
  const totals = calcDocument(
    lines.map((l) => ({ qty: parseQty(l.qty) ?? "0", unitPricePaise: parseRupees(l.unitPrice) ?? 0, discountPct: parsePct(l.discountPct) ?? 0, gstPct: parsePct(l.gstPct) ?? 0 })),
    mode ?? "CGST_SGST",
    rounding,
  );
  return { mode, totals };
}
