/**
 * GST on ACDRI's quotation sheet (Issue #100). The rate comes from Settings (never typed here): Settings > Quotations "Tax rate", and when
 * that is empty the standard GST rate in Settings. The tax is split two ways:
 *   - the customer is in the institute's own state (Settings, "Home state"): CGST + SGST, equal, each half the rate of the taxable value
 *     rounded, and the tax is the two together (worked out in `sheetTotals`);
 *   - the customer is in another state, or outside India: IGST, all of it.
 * When the customer's state cannot be read from the company (its state, or the first two digits of its GST number) the split is NOT
 * guessed: `taxStateProblem` says so in plain words and the quotation is not saved until the state is added.
 * Plain functions: safe in the browser, the server and the tests. All money in paise, so CGST + SGST is always exactly the tax.
 */
import { taxModeFor, type TaxMode } from "@/lib/invoicing/calc";

export type QuoteTaxMode = TaxMode;

/** The rate a quotation uses: Settings > Quotations "Tax rate" when it is filled in (0 = no tax), else the standard GST rate in Settings. */
export function effectiveTaxRate(quoteTaxRate: string | number | null | undefined, standardGstPct: string | number | null | undefined): number {
  const own = quoteTaxRate != null && String(quoteTaxRate).trim() !== "" ? Number(quoteTaxRate) : null;
  if (own != null && Number.isFinite(own) && own >= 0) return own;
  const std = standardGstPct != null && String(standardGstPct).trim() !== "" ? Number(standardGstPct) : 0;
  return Number.isFinite(std) && std > 0 ? std : 0;
}

/** Where the customer is, as far as the company record says: its state, else the state in its GST number; "outside India" for another country. */
export interface CustomerPlace {
  /** Two-digit state code (e.g. "27"), or null when it cannot be read. */
  stateCode: string | null;
  outsideIndia: boolean;
}

export function customerPlace(c: { stateCode?: string | null; gstin?: string | null; country?: string | null }): CustomerPlace {
  const country = (c.country ?? "").trim();
  if (country && country.toLowerCase() !== "india") return { stateCode: null, outsideIndia: true };
  const own = (c.stateCode ?? "").trim();
  if (/^[0-9]{2}$/.test(own)) return { stateCode: own, outsideIndia: false };
  const g = (c.gstin ?? "").trim();
  return { stateCode: /^[0-9]{2}/.test(g) ? g.slice(0, 2) : null, outsideIndia: false };
}

/** CGST + SGST, IGST, or null when the state is not known (outside India is always IGST). */
export function quoteTaxMode(homeStateCode: string | null | undefined, place: CustomerPlace): QuoteTaxMode | null {
  if (place.outsideIndia) return "IGST";
  return taxModeFor(homeStateCode, place.stateCode);
}

/** The plain sentence when the tax cannot be split because a state is missing; null when it can (or there is no tax to split). */
export function taxStateProblem(a: { taxPaise: number; homeStateCode: string | null | undefined; place: CustomerPlace }): string | null {
  if (!(a.taxPaise > 0)) return null;
  if (quoteTaxMode(a.homeStateCode, a.place)) return null;
  if (!(a.homeStateCode ?? "").trim()) return "The institute's own state is not set, so the GST cannot be split into CGST + SGST or IGST. Please choose the home state in Settings, then save again.";
  return "The customer's state is not known, so the GST cannot be split into CGST + SGST or IGST. Please add the state (or the GST number) on the company, then save again.";
}

export interface TaxSplit {
  mode: QuoteTaxMode | null;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

/**
 * The tax amount split by the mode. The tax of a CGST + SGST quotation is two equal halves (`sheetTotals`), so it always divides. Only a
 * quotation saved before that rule can hold an odd paisa: SGST keeps it, as when it was saved, so CGST + SGST is always exactly the tax.
 */
export function splitTax(taxPaise: number, mode: QuoteTaxMode | null | undefined): TaxSplit {
  if (mode === "CGST_SGST") {
    const cgstPaise = Math.floor(taxPaise / 2);
    return { mode, cgstPaise, sgstPaise: taxPaise - cgstPaise, igstPaise: 0 };
  }
  if (mode === "IGST") return { mode, cgstPaise: 0, sgstPaise: 0, igstPaise: taxPaise };
  return { mode: null, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
}

/** A rate as it is written on the sheet: 18, 9, 6.25 (no trailing zeros). */
export const ratePct = (n: number): string => String(Math.round(n * 100) / 100);

export interface TaxLine {
  label: string;
  paise: number;
}

/**
 * The tax rows of the sheet. With a mode: "CGST @ 9%" and "SGST @ 9%", or "IGST @ 18%". Without one (a quotation saved before the split
 * existed): the single "Tax at 18%" row it always had. Nothing when there is no tax.
 */
export function taxLines(a: { taxPaise: number; taxRate: number | null; mode: QuoteTaxMode | null | undefined }): TaxLine[] {
  if (!(a.taxPaise > 0) || a.taxRate == null) return [];
  const s = splitTax(a.taxPaise, a.mode);
  if (s.mode === "CGST_SGST") return [{ label: `CGST @ ${ratePct(a.taxRate / 2)}%`, paise: s.cgstPaise }, { label: `SGST @ ${ratePct(a.taxRate / 2)}%`, paise: s.sgstPaise }];
  if (s.mode === "IGST") return [{ label: `IGST @ ${ratePct(a.taxRate)}%`, paise: s.igstPaise }];
  return [{ label: `Tax at ${ratePct(a.taxRate)}%`, paise: a.taxPaise }];
}
