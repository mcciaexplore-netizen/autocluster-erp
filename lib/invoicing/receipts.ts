/**
 * A payment received against a tax invoice, and the credit and debit notes on one: the checks, as plain functions (the writer uses the
 * same ones the screen shows). Amounts are typed in rupees and kept in paise.
 */
import { formatINR } from "@/lib/pricing";
import { isIsoDay, parseRupees } from "./docs";
import { isTdsSection, type TdsSection } from "./tds";

export const RECEIPT_MODES = { BANK: "Bank transfer (NEFT / RTGS / IMPS)", UPI: "UPI", CHEQUE: "Cheque", CASH: "Cash" } as const;
export type ReceiptMode = keyof typeof RECEIPT_MODES;
export const isReceiptMode = (m: string): m is ReceiptMode => Object.prototype.hasOwnProperty.call(RECEIPT_MODES, m);

export const RECEIPT_LIMIT = { reference: 100, notes: 300, reason: 300 } as const;

export interface ReceiptInput {
  amount: string;
  /** Tax deducted at source by the customer: optional, counts towards settling the invoice. */
  tds: string;
  /** Needed when there is TDS: the section it was deducted under. */
  tdsSection?: string;
  paidOn: string;
  mode: string;
  reference: string;
  notes: string;
}

export interface ReceiptClean {
  amountPaise: number;
  tdsPaise: number;
  tdsSection: TdsSection | null;
  paidOn: string;
  mode: ReceiptMode;
  reference: string | null;
  notes: string | null;
}

export type ReceiptResult = { ok: true; value: ReceiptClean } | { ok: false; message: string };

const squash = (s: string) => (s ?? "").replace(/\s+/g, " ").trim();

/** Checks a payment typed in against what is still owed (`leftPaise`) and today's date in India. */
export function checkReceipt(i: ReceiptInput, leftPaise: number, today: string): ReceiptResult {
  const amountText = (i.amount ?? "").trim();
  const tdsText = (i.tds ?? "").trim();
  const amountPaise = amountText ? parseRupees(amountText) : 0;
  const tdsPaise = tdsText ? parseRupees(tdsText) : 0;
  if (amountPaise == null) return { ok: false, message: "Please write the amount received in rupees, for example 25000 or 25000.50." };
  if (tdsPaise == null) return { ok: false, message: "Please write the TDS in rupees, or leave it empty." };
  if (amountPaise <= 0 && tdsPaise <= 0) return { ok: false, message: "Please enter the amount received." };
  const section = (i.tdsSection ?? "").trim();
  if (tdsPaise > 0 && !isTdsSection(section)) return { ok: false, message: "Please choose the section the TDS was deducted under." };
  if (!isIsoDay(i.paidOn)) return { ok: false, message: "Please choose the date the payment was received." };
  if (i.paidOn > today) return { ok: false, message: "The payment date cannot be in the future." };
  if (!isReceiptMode(i.mode)) return { ok: false, message: "Please choose how the payment was made." };
  const reference = squash(i.reference);
  const notes = squash(i.notes);
  if (reference.length > RECEIPT_LIMIT.reference) return { ok: false, message: `The reference can be up to ${RECEIPT_LIMIT.reference} characters.` };
  if (notes.length > RECEIPT_LIMIT.notes) return { ok: false, message: `The note can be up to ${RECEIPT_LIMIT.notes} characters.` };
  if (leftPaise <= 0) return { ok: false, message: "Nothing is left to pay on this invoice." };
  if (amountPaise + tdsPaise > leftPaise) return { ok: false, message: `This is more than the amount left (${formatINR(leftPaise)}). Please check the amount and the TDS.` };
  return { ok: true, value: { amountPaise, tdsPaise, tdsSection: tdsPaise > 0 && isTdsSection(section) ? section : null, paidOn: i.paidOn, mode: i.mode, reference: reference || null, notes: notes || null } };
}

/** A credit note cannot take back more than the invoice (and the debit notes on it) came to. */
export function creditProblem(x: { invoicePaise: number; debitsPaise: number; creditsRaisedPaise: number; thisPaise: number }): string | null {
  const room = x.invoicePaise + x.debitsPaise - x.creditsRaisedPaise;
  if (x.thisPaise > room) return `The credit notes on this invoice would come to more than the invoice. Only ${formatINR(Math.max(0, room))} can still be credited.`;
  return null;
}

/** Money on a note: the same limits as an invoice, and a reason is needed. */
export function reasonProblem(reason: string): string | null {
  const t = squash(reason);
  if (!t) return "Please write the reason for the note: it is printed on it.";
  if (t.length > RECEIPT_LIMIT.reason) return `The reason can be up to ${RECEIPT_LIMIT.reason} characters.`;
  return null;
}
