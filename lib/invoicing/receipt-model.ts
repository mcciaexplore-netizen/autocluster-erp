/**
 * What a payment receipt prints (Pratik's answer 6 for Module 7): one receipt for each payment received against a tax invoice, switched
 * on or off in Settings > Invoicing. Plain data and plain functions, so the receipt can be tested without making a PDF.
 *
 * The receipt number is the invoice number with the position of the payment on that invoice ("R1" for the first payment by date, "R2"
 * for the second...), so it needs no number series of its own and can never be used twice.
 */
import type { InvoiceDoc, InvoiceSettings, Payment } from "@/db/schema";
import { invoiceWords, toPaise } from "./calc";
import { pdfDate, type PdfOrg, type PdfPictures } from "./pdf-model";
import { RECEIPT_MODES, isReceiptMode } from "./receipts";
import type { InvoiceParty } from "./types";

export interface ReceiptPdfModel {
  title: string;
  number: string;
  /** The day the payment was received (dd-mm-yyyy). */
  date: string;
  org: PdfOrg;
  /** The paying company (the bill-to party of the invoice). */
  receivedFrom: InvoiceParty;
  invoiceNumber: string;
  invoiceDate: string;
  /** What was received in the bank or in cash, and the TDS the customer deducted: both count towards the invoice. */
  amountPaise: number;
  tdsPaise: number;
  settledPaise: number;
  words: string;
  mode: string;
  reference: string;
  note: string;
  /** What the invoice (with its notes) came to, and what is still owed after this payment and the ones before it. */
  invoicePaise: number;
  balanceAfterPaise: number;
  signatoryLabel: string;
  pictures: PdfPictures;
  footerLine: string;
  computerGenerated: string;
}

/** The payments of an invoice in the order they came in: by date received, then by when they were recorded. */
export function inReceivedOrder<T extends { paidOn: string; createdAt: Date }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.paidOn < b.paidOn ? -1 : a.paidOn > b.paidOn ? 1 : a.createdAt.getTime() - b.createdAt.getTime()));
}

/** "R1", "R2": the place of this payment among the payments of its invoice (0 when it is not one of them). */
export function receiptSuffix(all: readonly { id: string; paidOn: string; createdAt: Date }[], paymentId: string): string {
  const at = inReceivedOrder(all).findIndex((p) => p.id === paymentId);
  return at < 0 ? "" : `R${at + 1}`;
}

export function buildReceiptModel(i: {
  doc: InvoiceDoc;
  payment: Payment;
  /** Every payment on the invoice (this one included). */
  all: readonly Payment[];
  /** The invoice with its debit and credit notes, in paise. */
  invoicePaise: number;
  org: PdfOrg;
  st: Pick<InvoiceSettings, "signatoryLabel" | "footerLine" | "computerGeneratedText" | "wordsOnly">;
  pictures: PdfPictures;
}): ReceiptPdfModel {
  const ordered = inReceivedOrder(i.all);
  const upTo = ordered.slice(0, ordered.findIndex((p) => p.id === i.payment.id) + 1);
  const settledSoFar = upTo.reduce((n, p) => n + toPaise(p.amount) + toPaise(p.tdsAmount), 0);
  const amountPaise = toPaise(i.payment.amount);
  const tdsPaise = toPaise(i.payment.tdsAmount);
  return {
    title: "Payment Receipt",
    number: `${i.doc.number ?? ""}/${receiptSuffix(i.all, i.payment.id)}`,
    date: pdfDate(i.payment.paidOn),
    org: i.org,
    receivedFrom: i.doc.billTo,
    invoiceNumber: i.doc.number ?? "",
    invoiceDate: pdfDate(i.doc.docDate),
    amountPaise,
    tdsPaise,
    settledPaise: amountPaise + tdsPaise,
    words: invoiceWords(amountPaise, i.st.wordsOnly),
    mode: isReceiptMode(i.payment.mode) ? RECEIPT_MODES[i.payment.mode] : i.payment.mode,
    reference: i.payment.reference ?? "",
    note: i.payment.notes ?? "",
    invoicePaise: i.invoicePaise,
    balanceAfterPaise: i.invoicePaise - settledSoFar,
    signatoryLabel: i.st.signatoryLabel,
    pictures: i.pictures,
    footerLine: i.st.footerLine,
    computerGenerated: i.st.computerGeneratedText,
  };
}
