/**
 * One shape for "a quotation as printed" in ACDRI's layout. The screen, the print page and the PDF are all drawn from this, so they
 * always match, and an earlier revision is drawn the same way from its saved content. Every word of the header and footer comes from
 * Settings > Quotations; nothing about the institute is written here. Plain functions: safe in the browser, the server and the tests.
 */
import type { QuoteContent } from "@/db/schema";
import { lineValuePaise, sheetTotals, type Totals } from "./lines";
import { withRevision } from "./number";
import { taxLines, type TaxLine } from "./tax";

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
  hours: number | null;
  valuePaise: number | null;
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
  discounts: { label: string; pct: number }[];
  specialPct: number | null;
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
  const totals = sheetTotals(c.lines, c.discountPct, c.specialDiscountPct, taxRate);
  const lines: SheetLineView[] = c.lines.map((l, i) => ({ sr: i + 1, testDetails: l.testDetails, facility: l.facility, ratePaise: l.ratePaise, hours: l.hours, valuePaise: lineValuePaise(l) }));
  for (let i = lines.length; i < MIN_SHEET_LINES; i++) lines.push({ sr: i + 1, testDetails: "", facility: "", ratePaise: null, hours: null, valuePaise: null });
  const refEmail = [c.refEmailSubject, c.refEmailDate ? `dated ${c.refEmailDate}` : ""].filter(Boolean).join(" ");
  return {
    org: a.org,
    refNo: withRevision(a.quoteNo, a.revLabel),
    date: c.quoteDate,
    sacCode: c.sacCode,
    to: { name: c.company.name, addressLines: [...c.company.addressLines, [c.company.city, c.company.pincode].filter(Boolean).join(" ")].filter(Boolean), gstin: c.company.gstin ?? "" },
    refEmail,
    kindAttention: c.kindAttention,
    contactDetails: c.contactDetails,
    contactEmail: c.contactEmail,
    subject: c.subject,
    lines,
    discounts: c.discountKinds.map((k) => ({ label: a.discountLabels[k] ?? k, pct: 0 })),
    specialPct: c.specialDiscountPct,
    totals,
    taxRate,
    taxLines: taxLines({ taxPaise: totals.taxPaise, taxRate, mode: c.taxMode }),
    terms: c.terms.split("\n").map((t) => t.trim()).filter(Boolean),
    signs: a.signs,
    validUntil: c.validUntil,
  };
}
