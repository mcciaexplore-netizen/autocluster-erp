/**
 * One shape for "a quotation as printed" in ACDRI's layout. The screen, the print page and the PDF are all drawn from this, so they
 * always match, and an earlier revision is drawn the same way from its saved content. Every word of the header and footer comes from
 * Settings > Quotations; nothing about the institute is written here. Plain functions: safe in the browser, the server and the tests.
 */
import { printedCodes } from "./line-codes";
import type { QuoteContent } from "@/db/schema";
import { halvesMode, lineValuePaise, sheetTotals, type Totals } from "./lines";
import { withRevision } from "./number";
import { rateNoteOf } from "./rate-kind";
import { taxLines, type TaxLine } from "./tax";
import { columnHeaders, qtyWordFor, unitOf } from "./units";
import { witnessRowLabel } from "./witness";

export interface SheetOrg {
  isoLine: string;
  orgName: string;
  letterhead: string;
  website: string;
  registeredOffice: string;
  cin: string;
  chequePayee: string;
}

export interface SheetSign {
  label: string;
  /** Empty when nobody holds the role yet. */
  name: string;
  /** A picture (data address) of the signature when one was uploaded. */
  signature: string | null;
}

export interface SheetLineView {
  sr: number;
  testDetails: string;
  facility: string;
  ratePaise: number | null;
  /** The quantity in the line's own unit (the name is from when every line was per hour). */
  hours: number | null;
  valuePaise: number | null;
  /** The line's own unit, printed under its figures when the quotation mixes units (Issue #114): "per sample", "samples". */
  rateUnit: string;
  qtyUnit: string;
  /** Where a rate that is not the facility list's comes from: "special rate" or "customer rate card"; empty otherwise (Issue #113). */
  rateTag: string;
}

export interface SheetModel {
  org: SheetOrg;
  refNo: string;
  date: string;
  sacCode: string;
  to: { name: string; addressLines: string[]; gstin: string };
  refEmail: string;
  kindAttention: string;
  contactDetails: string;
  contactEmail: string;
  subject: string;
  lines: SheetLineView[];
  /** The headings of the rate and quantity columns: one unit for every line says it; mixed units say "Rate" and "Quantity". */
  heads: { rate: string; qty: string; mixed: boolean };
  /** "Facility list rates used: MSME rate." (Issue #113); empty when no list rate was used (an older quotation, or every rate typed or special). */
  rateNote: string;
  discounts: { label: string; pct: number }[];
  specialPct: number | null;
  /** The witness charge as its own row (Issue #112): its words and its amount; null when the quotation has none. It is part of the taxable value. */
  witness: { label: string; paise: number } | null;
  totals: Totals;
  taxRate: number | null;
  /** The tax rows to print: CGST + SGST, IGST, or the single "Tax at x%" row of an older quotation. Empty when there is no tax. */
  taxLines: TaxLine[];
  terms: string[];
  signs: SheetSign[];
  /** A cancelled quotation or a draft waiting for approval is marked on screen (not on the printed sheet). */
  validUntil: string;
}

/** The sheet has five lines; more are allowed. */
export const MIN_SHEET_LINES = 5;

export function buildSheet(a: { content: QuoteContent; quoteNo: string; revLabel: string; org: SheetOrg; signs: SheetSign[]; discountLabels: Readonly<Record<string, string>> }): SheetModel {
  const c = a.content;
  const taxRate = c.taxRate != null ? Number(c.taxRate) : null;
  const totals = sheetTotals(c.lines, c.discountPct, c.specialDiscountPct, taxRate, c.witness ?? null, halvesMode(c));
  const lines: SheetLineView[] = c.lines.map((l, i) => ({
    sr: i + 1,
    testDetails: l.testDetails,
    facility: l.facility,
    ratePaise: l.ratePaise,
    hours: l.hours,
    valuePaise: lineValuePaise(l),
    rateUnit: unitOf(l.unitCode).per,
    qtyUnit: qtyWordFor(l.unitCode, l.hours),
    rateTag: l.rateSource === "SPECIAL" ? "special rate" : l.rateSource === "CARD" ? "customer rate card" : "",
  }));
  const heads = columnHeaders(c.lines.map((l) => l.unitCode));
  for (let i = lines.length; i < MIN_SHEET_LINES; i++) lines.push({ sr: i + 1, testDetails: "", facility: "", ratePaise: null, hours: null, valuePaise: null, rateUnit: "", qtyUnit: "", rateTag: "" });
  const refEmail = [c.refEmailSubject, c.refEmailDate ? `dated ${c.refEmailDate}` : ""].filter(Boolean).join(" ");
  return {
    org: a.org,
    refNo: withRevision(a.quoteNo, a.revLabel),
    date: c.quoteDate,
    sacCode: printedCodes(c.lines, c.sacCode),
    to: { name: c.company.name, addressLines: [...c.company.addressLines, [c.company.city, c.company.pincode].filter(Boolean).join(" ")].filter(Boolean), gstin: c.company.gstin ?? "" },
    refEmail,
    kindAttention: c.kindAttention,
    contactDetails: c.contactDetails,
    contactEmail: c.contactEmail,
    subject: c.subject,
    lines,
    heads,
    rateNote: rateNoteOf(c.lines, c.rateKind ?? null),
    discounts: c.discountKinds.map((k) => ({ label: a.discountLabels[k] ?? k, pct: 0 })),
    specialPct: c.specialDiscountPct,
    witness: c.witness ? { label: witnessRowLabel(c.witness), paise: totals.witnessPaise } : null,
    totals,
    taxRate,
    taxLines: taxLines({ taxPaise: totals.taxPaise, taxRate, mode: c.taxMode }),
    terms: c.terms.split("\n").map((t) => t.trim()).filter(Boolean),
    signs: a.signs,
    validUntil: c.validUntil,
  };
}
