/**
 * What the sales order and invoice writers share: the institute's own state and tax defaults, pricing a document from its lines, and the
 * plain "who is this" lookups. Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, eq } from "drizzle-orm";
import { calcDocument, taxModeFor, totalsProblem, toRupeeString, type CalcTotals, type TaxMode } from "@/lib/invoicing/calc";
import type { DocLine } from "@/lib/invoicing/docs";
import { lineKey, takeRest, type Rest } from "@/lib/invoicing/order-rest";
import type { Rounding } from "@/lib/invoicing/settings";
import type { DB, Tx } from "./client";
import { invLog } from "./invoicing-common";
import { UserFacingError } from "./quote-writer";
import { appUsers, invoiceDocs, invoiceOutbox, invoiceTaxCodes, quotations, salesOrders, settings } from "./schema";

export interface Home {
  homeStateCode: string;
  /** The tax rate to start a line at when the quotation said "tax as applicable". */
  defaultGstPct: string;
  quoteTaxRate: string | null;
  /** The usual SAC code (Settings > Quotations); "" until it is set. */
  quoteSacCode: string;
  defaultCreditDays: number;
}

export async function loadHome(db: DB | Tx): Promise<Home> {
  const [s] = await db.select({ homeStateCode: settings.homeStateCode, gstPct: settings.gstPct, quoteTaxRate: settings.quoteTaxRate, quoteSacCode: settings.quoteSacCode, defaultCreditDays: settings.defaultCreditDays }).from(settings).where(eq(settings.id, 1));
  if (!s) throw new UserFacingError("The institute's settings are missing. Please ask your admin to check Settings.");
  return { homeStateCode: s.homeStateCode, defaultGstPct: s.gstPct, quoteTaxRate: s.quoteTaxRate, quoteSacCode: s.quoteSacCode.trim(), defaultCreditDays: s.defaultCreditDays };
}

/** The GST rate typed for an HSN/SAC code in Settings > Invoicing, when there is one (the list has no rate until Accounts types it). */
export async function rateForCode(db: DB | Tx, code: string): Promise<string | null> {
  if (!code) return null;
  const rows = await db.select({ r: invoiceTaxCodes.gstRate }).from(invoiceTaxCodes).where(and(eq(invoiceTaxCodes.code, code), eq(invoiceTaxCodes.isActive, true)));
  const rates = [...new Set(rows.map((r) => r.r).filter((r): r is string => r != null))];
  return rates.length === 1 ? rates[0] : null;
}

export interface Priced {
  mode: TaxMode;
  totals: CalcTotals;
}

/** The tax split and totals of a set of lines, for a place of supply. `rest`: what is left of the order they bill (order-rest.ts). Refuses what cannot be priced (no state, a huge total). */
export function priceLines(lines: readonly DocLine[], opts: { homeStateCode: string; placeOfSupplyCode: string; rounding: Rounding; rest?: Rest | null }): Priced {
  const mode = taxModeFor(opts.homeStateCode, opts.placeOfSupplyCode);
  if (!mode) throw new UserFacingError("The tax cannot be worked out: the institute's own state is not set (Settings) or the place of supply is not chosen.");
  const calc = lines.map((l, i) => ({ key: lineKey(l.salesOrderLineId, i), qty: l.qty, unitPricePaise: l.unitPricePaise, discountPct: l.discountPct, gstPct: l.gstPct }));
  const totals = takeRest(calcDocument(calc, mode, opts.rounding), calc, mode, opts.rest, opts.rounding);
  const tooBig = totalsProblem(totals);
  if (tooBig) throw new UserFacingError(tooBig);
  return { mode, totals };
}

/** The money columns a document keeps, as the strings the database wants. */
export function totalsColumns(t: CalcTotals) {
  return {
    subtotal: toRupeeString(t.subtotalPaise),
    discountTotal: toRupeeString(t.discountPaise),
    taxableTotal: toRupeeString(t.taxablePaise),
    cgst: toRupeeString(t.cgstPaise),
    sgst: toRupeeString(t.sgstPaise),
    igst: toRupeeString(t.igstPaise),
    roundOff: toRupeeString(t.roundOffPaise),
    grandTotal: toRupeeString(t.grandPaise),
  };
}

/** Keeps in the History why the place of supply is not the bill-to company's state. */
export async function logPlaceOfSupply(db: DB | Tx, entity: { type: string; id: string }, userId: string, place: { reason: string; text: string }): Promise<void> {
  await invLog(db, entity, "place of supply", `${await personName(db, userId)} set the place of supply to ${place.text}. Reason: ${place.reason}`);
}

export async function personName(db: DB | Tx, userId: string | null): Promise<string> {
  if (!userId) return "Someone";
  const [u] = await db.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, userId));
  return u?.n ?? "Someone";
}

/** The place of supply to start from: where it is shipped to, else where the bill goes. */
export const defaultPlace = (shipStateCode: string, billStateCode: string): string => shipStateCode || billStateCode || "";

// ---- Which department a record belongs to (the permissions to raise, make an order or cancel are for a department) --------------------

export async function deptOfSalesOrder(db: DB | Tx, id: string): Promise<string | undefined> {
  const [r] = await db.select({ d: salesOrders.deptCode }).from(salesOrders).where(eq(salesOrders.id, id));
  return r?.d;
}

export async function deptOfDoc(db: DB | Tx, id: string): Promise<string | undefined> {
  const [r] = await db.select({ d: invoiceDocs.deptCode }).from(invoiceDocs).where(eq(invoiceDocs.id, id));
  return r?.d;
}

/** The department of the invoice a waiting email belongs to (undefined when the message is not there). */
export async function deptOfOutbox(db: DB | Tx, id: string): Promise<string | undefined> {
  const [r] = await db.select({ d: invoiceDocs.deptCode }).from(invoiceOutbox).innerJoin(invoiceDocs, eq(invoiceDocs.id, invoiceOutbox.docId)).where(eq(invoiceOutbox.id, id));
  return r?.d;
}

export async function deptOfQuotation(db: DB | Tx, id: string): Promise<string | undefined> {
  const [r] = await db.select({ d: quotations.deptCode }).from(quotations).where(eq(quotations.id, id));
  return r?.d ?? undefined;
}
