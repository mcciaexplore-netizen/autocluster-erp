/**
 * What a person types for a sales order or an invoice, checked and cleaned: the header texts, the lines, the dates. Plain functions with
 * plain-word problems, used by the screen (to say what is wrong before saving) and by the writers (which check everything again).
 */
import { toPaise } from "./calc";
import { cleanParty, partyProblem } from "./parties";
import type { InvoiceParty } from "./types";
import { withoutGrouping } from "@/lib/quotes/strict-number";

export const DOC_LIMIT = {
  description: 500,
  hsnSac: 20,
  uom: 20,
  lines: 60,
  short: 120,
  terms: 500,
  notes: 500,
  narration: 300,
  poNumber: 60,
  maxCreditDays: 365,
  maxQty: 9_999_999.999,
  maxPriceRupees: 999_999_999.99,
  reason: 500,
} as const;

/** A line as it is on the form: every number is text. */
export interface RawLine {
  /** The sales order line an invoice line bills (partial invoicing adds up against it). */
  salesOrderLineId?: string | null;
  description: string;
  hsnSac: string;
  uom: string;
  qty: string;
  unitPrice: string;
  discountPct: string;
  gstPct: string;
  /** Sales order lines only: the date the work is due. */
  dueOn?: string | null;
}

export interface DocLine {
  salesOrderLineId: string | null;
  description: string;
  hsnSac: string;
  uom: string;
  qty: string;
  unitPricePaise: number;
  discountPct: number;
  gstPct: number;
  dueOn: string | null;
}

const isIsoDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export { isIsoDay };

/** A quantity with up to 3 decimals, above zero; normalised to 3 decimals ("2.5" becomes "2.500"). */
export function parseQty(s: string): string | null {
  const t = withoutGrouping(s) ?? "";
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null;
  const n = Number(t);
  if (!(n > 0) || n > DOC_LIMIT.maxQty) return null;
  return n.toFixed(3);
}

/** A rate in rupees with up to 2 decimals, zero or more, in paise. */
export function parseRupees(s: string): number | null {
  const t = withoutGrouping(s) ?? "";
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  if (Number(t) > DOC_LIMIT.maxPriceRupees) return null;
  return toPaise(t);
}

/** A percentage 0 to 100 with up to 2 decimals. An empty box is 0 for a discount; the caller decides about a GST rate. */
export function parsePct(s: string): number | null {
  const t = (s ?? "").trim().replace(/%/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 100 ? n : null;
}

export type LinesResult = { ok: true; lines: DocLine[] } | { ok: false; message: string };

/** Checks and cleans the lines. `withDueOn`: a sales order, where each line has a due date (the order date unless changed). */
export function normalizeLines(raw: readonly RawLine[], opts: { withDueOn: boolean; defaultDueOn: string }): LinesResult {
  if (!raw.length) return { ok: false, message: "Please add at least one line." };
  if (raw.length > DOC_LIMIT.lines) return { ok: false, message: `A document can have up to ${DOC_LIMIT.lines} lines.` };
  const lines: DocLine[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const at = `Line ${i + 1}`;
    const description = (r.description ?? "").trim();
    if (!description) return { ok: false, message: `${at}: please write what is being billed.` };
    if (description.length > DOC_LIMIT.description) return { ok: false, message: `${at}: the description can have up to ${DOC_LIMIT.description} letters.` };
    const hsnSac = (r.hsnSac ?? "").replace(/\s+/g, "").toUpperCase();
    if (hsnSac && !/^[0-9A-Z]{1,20}$/.test(hsnSac)) return { ok: false, message: `${at}: the HSN / SAC code can have letters and digits only (up to ${DOC_LIMIT.hsnSac}).` };
    const uom = (r.uom ?? "").trim();
    if (uom.length > DOC_LIMIT.uom) return { ok: false, message: `${at}: the unit can have up to ${DOC_LIMIT.uom} letters.` };
    const qty = parseQty(r.qty);
    if (!qty) return { ok: false, message: `${at}: please enter a quantity above zero (up to 3 decimals).` };
    const price = parseRupees(r.unitPrice);
    if (price == null) return { ok: false, message: `${at}: please enter the rate in rupees (up to 2 decimals).` };
    const disc = (r.discountPct ?? "").trim() === "" ? 0 : parsePct(r.discountPct);
    if (disc == null) return { ok: false, message: `${at}: the discount must be a percentage from 0 to 100.` };
    const gst = parsePct(r.gstPct);
    if (gst == null) return { ok: false, message: `${at}: please choose the GST rate (0 to 100 percent).` };
    let dueOn: string | null = null;
    if (opts.withDueOn) {
      dueOn = (r.dueOn ?? "").trim() || opts.defaultDueOn;
      if (!isIsoDay(dueOn)) return { ok: false, message: `${at}: please choose a valid due date.` };
    }
    lines.push({ salesOrderLineId: r.salesOrderLineId ?? null, description, hsnSac, uom, qty, unitPricePaise: price, discountPct: disc, gstPct: gst, dueOn });
  }
  return { ok: true, lines };
}

/** The texts at the top of a sales order or invoice. */
export interface HeaderTexts {
  kindAttention: string;
  paymentTerms: string;
  deliveryTerms: string;
  otherReference: string;
  dispatchThrough: string;
  destination: string;
  narration: string;
  notes: string;
  buyerRef: string;
  internalRef: string;
}

export const emptyTexts = (): HeaderTexts => ({ kindAttention: "", paymentTerms: "", deliveryTerms: "", otherReference: "", dispatchThrough: "", destination: "", narration: "", notes: "", buyerRef: "", internalRef: "" });

const TEXT_LIMIT: Record<keyof HeaderTexts, [number, string]> = {
  kindAttention: [DOC_LIMIT.short, "Kind attention"],
  paymentTerms: [DOC_LIMIT.terms, "Payment terms"],
  deliveryTerms: [DOC_LIMIT.terms, "Delivery terms"],
  otherReference: [DOC_LIMIT.short, "Other reference"],
  dispatchThrough: [DOC_LIMIT.short, "Dispatched through"],
  destination: [DOC_LIMIT.short, "Destination"],
  narration: [DOC_LIMIT.narration, "Narration"],
  notes: [DOC_LIMIT.notes, "Notes"],
  buyerRef: [DOC_LIMIT.short, "Buyer's reference"],
  internalRef: [DOC_LIMIT.short, "Our reference"],
};

export function cleanTexts(t: Partial<HeaderTexts>): HeaderTexts {
  const out = emptyTexts();
  for (const k of Object.keys(out) as (keyof HeaderTexts)[]) out[k] = (t[k] ?? "").trim();
  return out;
}

export function textsProblem(t: HeaderTexts): string | null {
  for (const k of Object.keys(TEXT_LIMIT) as (keyof HeaderTexts)[]) {
    const [max, label] = TEXT_LIMIT[k];
    if (t[k].length > max) return `${label} can have up to ${max} letters.`;
  }
  return null;
}

export interface PartiesInput {
  billTo: InvoiceParty;
  shipTo: InvoiceParty;
  placeOfSupplyCode: string;
}

/** Cleans both parties and checks them; the place of supply must be one of India's states. */
export function checkParties(p: PartiesInput): { ok: true; billTo: InvoiceParty; shipTo: InvoiceParty; placeOfSupplyCode: string } | { ok: false; message: string } {
  const billTo = cleanParty(p.billTo);
  const shipTo = cleanParty(p.shipTo);
  const bad = partyProblem(billTo, "Bill to") ?? partyProblem(shipTo, "Ship to");
  if (bad) return { ok: false, message: bad };
  const place = (p.placeOfSupplyCode ?? "").trim();
  if (!place) return { ok: false, message: "Please choose the place of supply (the state the service is supplied in). It decides whether CGST and SGST or IGST is charged." };
  if (!/^\d{2}$/.test(place)) return { ok: false, message: "Please choose the place of supply from the list." };
  return { ok: true, billTo, shipTo, placeOfSupplyCode: place };
}

export function purchaseOrderProblem(po: { number: string; date: string | null; amount: string }): { problem: string | null; amountPaise: number | null; complete: boolean } {
  const number = po.number.trim();
  const any = !!number || !!po.date || !!po.amount.trim();
  if (!any) return { problem: null, amountPaise: null, complete: false };
  if (number.length > DOC_LIMIT.poNumber) return { problem: `The PO number can have up to ${DOC_LIMIT.poNumber} letters.`, amountPaise: null, complete: false };
  if (po.date && !isIsoDay(po.date)) return { problem: "Please choose a valid PO date.", amountPaise: null, complete: false };
  const amountPaise = po.amount.trim() ? parseRupees(po.amount) : null;
  if (po.amount.trim() && amountPaise == null) return { problem: "Please enter the PO amount in rupees (up to 2 decimals).", amountPaise: null, complete: false };
  return { problem: null, amountPaise, complete: !!number && !!po.date && amountPaise != null };
}

export function creditDaysProblem(days: number): string | null {
  if (!Number.isInteger(days) || days < 0 || days > DOC_LIMIT.maxCreditDays) return `Credit days must be a whole number from 0 to ${DOC_LIMIT.maxCreditDays}.`;
  return null;
}

/** An invoice or order date: a real day, not in the future (India's calendar). */
export function docDateProblem(day: string, today: string, what: string): string | null {
  if (!isIsoDay(day)) return `Please choose a valid ${what} date.`;
  if (day > today) return `The ${what} date cannot be in the future.`;
  return null;
}
