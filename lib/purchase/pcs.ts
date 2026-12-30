/**
 * Vendor quotations and the Price Comparison Statement, PCS (Module 8, part D). What is typed on a quotation, its price with and without GST, which
 * quotation is the lowest, the margin of outsourced work, and what is still missing before a PCS can be sent for approval. Plain data and
 * functions, safe in the browser, the server, the PDF and the tests.
 */
import { cleanReason, REASON_MIN } from "@/lib/reason";
import { rupeesToPaise } from "@/lib/quotes/lines";
import { cleanLine, cleanText, LIMIT } from "./limits";

/** A PCS compares up to this many suppliers side by side (the printed statement has three columns). */
export const MAX_QUOTES = 3;

export const PCS_STATUSES = ["DRAFT", "ASKED", "APPROVED", "REJECTED"] as const;
export type PcsStatus = (typeof PCS_STATUSES)[number];
export const PCS_STATUS_LABEL: Record<PcsStatus, string> = { DRAFT: "Draft", ASKED: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected" };
export const isPcsStatus = (v: string): v is PcsStatus => (PCS_STATUSES as readonly string[]).includes(v);

export interface QuoteAmounts {
  basePaise: number;
  freightPaise: number;
  taxPaise: number;
  packingPaise: number;
}

/** Freight, tax and packing together: the "other commercial" line of the statement. */
export const otherCommercial = (q: QuoteAmounts): number => q.freightPaise + q.taxPaise + q.packingPaise;
/** The price with GST: the base price plus the other commercial. Shown for reference; suppliers are compared without GST (beforeGst). */
export const landedCost = (q: QuoteAmounts): number => q.basePaise + otherCommercial(q);

/** What the vendor charges without GST. ACDRI claims the vendor's GST back, so suppliers are compared on this and a customer's price starts from it. */
export const beforeGst = (q: QuoteAmounts): number => q.basePaise + q.freightPaise + q.packingPaise;

/** The ids of the quotations with the lowest price before GST (more than one when they are equal). */
export function lowestIds(quotes: readonly (QuoteAmounts & { id: string })[]): string[] {
  if (!quotes.length) return [];
  const min = Math.min(...quotes.map(beforeGst));
  return quotes.filter((q) => beforeGst(q) === min).map((q) => q.id);
}

/** What is typed on a quotation (text, nothing here is trusted). Amounts are rupees. */
export interface QuoteInput {
  vendorId: string;
  base: string;
  paymentDays: string;
  warrantyMonths: string;
  freight: string;
  tax: string;
  packing: string;
  leadWeeks: string;
  remark: string;
  fileId: string | null;
}

export const emptyQuoteInput = (): QuoteInput => ({ vendorId: "", base: "", paymentDays: "", warrantyMonths: "", freight: "", tax: "", packing: "", leadWeeks: "", remark: "", fileId: null });

export interface QuoteValues extends QuoteAmounts {
  vendorId: string;
  paymentDays: number | null;
  warrantyMonths: number | null;
  /** One decimal, as text (the column is a numeric). */
  leadWeeks: string | null;
  remark: string;
  fileId: string | null;
}

/** The largest money amount one box may hold (rupees): a typing slip, not a business rule. */
export const MAX_RUPEES = 100_00_00_000;

function money(text: unknown, what: string, required: boolean): number {
  const t = cleanLine(text, 20, what);
  if (!t) {
    if (required) throw new Error(`Please write ${what} in rupees, like 25000 or 25,000.50.`);
    return 0;
  }
  const p = rupeesToPaise(t);
  if (p == null || p > MAX_RUPEES * 100) throw new Error(`Please write ${what} in rupees, like 25000 or 25,000.50.`);
  return p;
}

function wholeNumber(text: unknown, what: string, max: number): number | null {
  const t = cleanLine(text, 10, what);
  if (!t) return null;
  if (!/^\d+$/.test(t) || Number(t) > max) throw new Error(`Please write ${what} as a whole number from 0 to ${max.toLocaleString("en-IN")}.`);
  return Number(t);
}

/** Cleans and checks one quotation. Throws a plain message for the first problem. */
export function cleanQuoteInput(raw: Partial<QuoteInput>): QuoteValues {
  const vendorId = cleanLine(raw.vendorId, 60, "the vendor");
  if (!vendorId) throw new Error("Please choose the vendor.");
  const basePaise = money(raw.base, "the base price", true);
  if (basePaise <= 0) throw new Error("The base price must be more than 0.");
  const weeks = cleanLine(raw.leadWeeks, 10, "the lead time");
  let leadWeeks: string | null = null;
  if (weeks) {
    if (!/^\d{1,3}(\.\d)?$/.test(weeks) || Number(weeks) > 520) throw new Error("Please write the lead time in weeks, like 4 or 2.5.");
    leadWeeks = Number(weeks).toFixed(1);
  }
  return {
    vendorId,
    basePaise,
    paymentDays: wholeNumber(raw.paymentDays, "the payment days", 365),
    warrantyMonths: wholeNumber(raw.warrantyMonths, "the warranty in months", 240),
    freightPaise: money(raw.freight, "the freight", false),
    taxPaise: money(raw.tax, "the tax", false),
    packingPaise: money(raw.packing, "the packing", false),
    leadWeeks,
    remark: cleanText(raw.remark, LIMIT.line, "the remark"),
    fileId: raw.fileId?.trim() || null,
  };
}

// ---- The statement ---------------------------------------------------------------------------------------------------------------------

/** What is typed on the statement besides the quotations (text; amounts are rupees). */
export interface PcsInput {
  chosenQuoteId: string | null;
  fewerReason: string;
  notLowestReason: string;
  /** Outsourced work only. */
  customerName: string;
  projectCost: string;
  vendorCost: string;
  acdriCost: string;
  remark: string;
}

export const emptyPcsInput = (): PcsInput => ({ chosenQuoteId: null, fewerReason: "", notLowestReason: "", customerName: "", projectCost: "", vendorCost: "", acdriCost: "", remark: "" });

export interface PcsValues {
  chosenQuoteId: string | null;
  fewerReason: string | null;
  notLowestReason: string | null;
  customerName: string | null;
  projectCostPaise: number | null;
  vendorCostPaise: number | null;
  acdriCostPaise: number | null;
  remark: string;
}

const optionalMoney = (text: unknown, what: string): number | null => (cleanLine(text, 20, what) ? money(text, what, true) : null);

export function cleanPcsInput(raw: Partial<PcsInput>): PcsValues {
  return {
    chosenQuoteId: raw.chosenQuoteId?.trim() || null,
    fewerReason: cleanText(raw.fewerReason, LIMIT.reason, "the reason for fewer suppliers") || null,
    notLowestReason: cleanText(raw.notLowestReason, LIMIT.reason, "the reason for not choosing the lowest") || null,
    customerName: cleanLine(raw.customerName, LIMIT.short, "the customer name") || null,
    projectCostPaise: optionalMoney(raw.projectCost, "the project cost"),
    vendorCostPaise: optionalMoney(raw.vendorCost, "the vendor cost"),
    acdriCostPaise: optionalMoney(raw.acdriCost, "the ACDRI cost"),
    remark: cleanText(raw.remark, LIMIT.line, "the remark"),
  };
}

/** The margin of outsourced work as ACDRI's statement shows it: what is left of the project cost after the vendor's cost. */
export const MARGIN_FORMULA = "Margin = (project cost minus vendor cost) divided by project cost, as a percentage.";

/** The margin in percent (one decimal) and the amount, or null when the project cost or the vendor cost is missing (or the project cost is 0). */
export function marginOf(projectPaise: number | null, vendorPaise: number | null): { paise: number; percent: string } | null {
  if (projectPaise == null || vendorPaise == null || projectPaise <= 0) return null;
  const left = projectPaise - vendorPaise;
  return { paise: left, percent: `${((left / projectPaise) * 100).toFixed(1)}%` };
}

/** True when any of the outsourced-work boxes is filled. */
export const hasOutsourced = (v: Pick<PcsValues, "customerName" | "projectCostPaise" | "vendorCostPaise" | "acdriCostPaise">): boolean =>
  !!v.customerName || v.projectCostPaise != null || v.vendorCostPaise != null || v.acdriCostPaise != null;

/**
 * What is still missing before the statement can be sent for approval, in plain words (null when it is ready): at least one quotation, a
 * chosen supplier, a written reason when fewer suppliers than the minimum were compared, and a written reason when the chosen supplier is
 * not the lowest before GST.
 */
export function pcsProblem(p: { quotes: readonly (QuoteAmounts & { id: string })[]; chosenQuoteId: string | null; minSuppliers: number; fewerReason: string | null; notLowestReason: string | null }): string | null {
  if (!p.quotes.length) return "Please record at least one vendor quotation first.";
  const chosen = p.quotes.find((q) => q.id === p.chosenQuoteId);
  if (!chosen) return "Please choose the supplier.";
  if (p.quotes.length < p.minSuppliers) {
    if (!cleanReason(p.fewerReason ?? "").ok) return `Only ${p.quotes.length} supplier${p.quotes.length === 1 ? " is" : "s are"} compared, and the minimum is ${p.minSuppliers}. Please write why fewer were compared, in at least ${REASON_MIN} letters.`;
  }
  if (!lowestIds(p.quotes).includes(chosen.id)) {
    if (!cleanReason(p.notLowestReason ?? "").ok) return `The chosen supplier is not the lowest price before GST. Please write why this one is chosen, in at least ${REASON_MIN} letters.`;
  }
  return null;
}
