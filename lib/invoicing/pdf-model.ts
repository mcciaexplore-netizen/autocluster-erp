/**
 * What the sales order and the tax invoice PDFs print, worked out from the saved rows and the settings. Plain functions, no database and
 * no PDF library: the loader (lib/invoicing-pdf-data.ts) fetches the rows and the pictures, this decides what is printed, and
 * lib/pdf/invoicing-pdf.tsx only draws it. So the rules (copies, e-invoice block, "Unregistered buyer", draft marking, dates, total quantity)
 * can be tested without making a PDF. The tax summary is worked out here (`summary`); the print draws it only when Settings > Invoicing switches it on (`showSummary`, off by default because ACDRI's own invoice does not have it).
 */
import type { InvoiceDoc, InvoiceDocLine, InvoiceSettings, SalesOrder, SalesOrderLine } from "@/db/schema";
import { invoiceWords, taxSummary, toPaise, type TaxMode, type TaxSummaryRow } from "./calc";
import { code128Problem } from "./code128";
import { UNREGISTERED_BUYER, dateToIst } from "./einvoice";
import type { InvoiceParty } from "./types";

export interface PdfOrg {
  name: string;
  address: string;
  gstin: string;
  phone: string;
  email: string;
  pan: string;
  cin: string;
  isoLine: string;
  letterhead: string;
  website: string;
  registeredOffice: string;
  homeStateName: string;
}

export interface PdfLine {
  no: number;
  description: string;
  hsnSac: string;
  qty: string;
  uom: string;
  ratePaise: number;
  discountPct: string;
  gstPct: string;
  taxablePaise: number;
  /** Sales order only: the date the work is due. */
  dueOn: string | null;
}

export interface PdfTotals {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  grandPaise: number;
}

/** The pictures the loader fetched (data addresses): null when none was uploaded or storage is not set up. */
export interface PdfPictures {
  /** The institute logo, printed in the heading. */
  logo: string | null;
  seal: string | null;
  signature: string | null;
  /** The picture of the signed QR code, made from the signed QR text; null when there is no such text or it cannot be drawn. */
  qr: string | null;
}

export type EinvoiceBlock =
  | { state: "NOT_APPLICABLE" }
  | { state: "UNREGISTERED"; text: string }
  /** Registered buyer, nothing typed in yet: nothing is printed (no QR, no ACK lines, no IRN, no barcode). */
  | { state: "NOT_ENTERED" }
  | { state: "ENTERED"; irn: string; ackNo: string; ackAt: string; qr: string | null; barcodeText: string | null };

export interface InvoicePdfModel {
  title: string;
  /** "Invoice no", "Credit note no"... */
  numberLabel: string;
  /** A credit or debit note: the invoice it is against. */
  refInvoice: { number: string; date: string } | null;
  /** Printed large across the top when the document is not a valid invoice yet (or any more). */
  mark: "DRAFT" | "CANCELLED" | null;
  copies: string[];
  org: PdfOrg;
  number: string;
  date: string;
  dueDate: string | null;
  creditDays: number;
  buyerRef: string;
  buyerRefDate: string | null;
  internalRef: string;
  internalRefDate: string | null;
  salesOrderNumber: string | null;
  kindAttention: string;
  billTo: InvoiceParty;
  shipTo: InvoiceParty;
  placeOfSupply: string | null;
  /** The e-way bill number and its date and time (dd-mm-yyyy hh:mm); both null unless the settings say to print them. */
  ewayNo: string | null;
  ewayDate: string | null;
  transportMode: string | null;
  taxMode: TaxMode;
  lines: PdfLine[];
  /** The quantity of the TOTAL row: the sum when every line is counted in the same unit, otherwise null (adding hours to numbers means nothing). */
  totalQty: string | null;
  totals: PdfTotals;
  summary: TaxSummaryRow[];
  /** Print the tax summary table (Settings > Invoicing). Off unless Accounts switch it on: ACDRI's own invoice does not have it. */
  showSummary: boolean;
  words: string;
  einvoice: EinvoiceBlock;
  paymentTerms: string;
  deliveryTerms: string;
  notes: string;
  taxNote: string;
  declaration: string;
  certificate: string;
  computerGenerated: string;
  footerLine: string;
  signatoryLabel: string;
  bank: { accountName: string; bankName: string; branch: string; accountNo: string; ifsc: string };
  pictures: PdfPictures;
}

export interface SalesOrderPdfModel {
  mark: "DRAFT" | "CANCELLED" | null;
  org: PdfOrg;
  number: string;
  date: string;
  quotationNo: string;
  billTo: InvoiceParty;
  shipTo: InvoiceParty;
  placeOfSupply: string | null;
  kindAttention: string;
  poNumber: string;
  poDate: string | null;
  poAmountPaise: number | null;
  otherReference: string;
  dispatchThrough: string;
  destination: string;
  narration: string;
  taxMode: TaxMode;
  lines: PdfLine[];
  totals: PdfTotals;
  words: string;
  paymentTerms: string;
  deliveryTerms: string;
  taxNote: string;
  certificate: string;
  signatoryLabel: string;
  footerLine: string;
  computerGenerated: string;
  pictures: PdfPictures;
}

const only = (st: InvoiceSettings) => st.wordsOnly;

const totalsOf = (d: { subtotal: string; discountTotal: string; taxableTotal: string; cgst: string; sgst: string; igst: string; roundOff: string; grandTotal: string }): PdfTotals => ({
  subtotalPaise: toPaise(d.subtotal),
  discountPaise: toPaise(d.discountTotal),
  taxablePaise: toPaise(d.taxableTotal),
  cgstPaise: toPaise(d.cgst),
  sgstPaise: toPaise(d.sgst),
  igstPaise: toPaise(d.igst),
  roundOffPaise: toPaise(d.roundOff),
  grandPaise: toPaise(d.grandTotal),
});

/** The quantity as typed: "10.000" prints as "10", "2.500" as "2.5". */
export const qtyText = (q: string): string => String(Number(q));

/** A date as the printed documents show it: "2026-12-20" prints as "20-12-2026". Anything that is not a date is returned as it is. */
export function pdfDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : (iso ?? "");
}

/** A date and time, "2026-12-20 14:05" or "2026-12-20T14:05", as "20-12-2026 14:05". */
export function pdfDateTime(iso: string | null | undefined): string {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(iso ?? "");
  return m ? `${pdfDate(m[1])} ${m[2]}` : pdfDate(iso);
}

/** The quantity of the TOTAL row: the sum of the lines when they all use the same unit (compared without case), else null. */
export function totalQtyOf(lines: { qty: string; uom: string }[]): string | null {
  if (!lines.length) return null;
  const unit = lines[0].uom.trim().toLowerCase();
  if (lines.some((l) => l.uom.trim().toLowerCase() !== unit)) return null;
  // thousandths, as the quantities are stored: no floating point drift (0.1 + 0.2)
  const milli = lines.reduce((sum, l) => sum + Math.round(Number(l.qty) * 1000), 0);
  return String(milli / 1000);
}

const place = (code: string, name: (code: string) => string | null): string | null => (code ? (name(code) ? `${name(code)} (${code})` : code) : null);

/** The copies to print: the settings' list (empty entries dropped); one unlabelled copy when the list is empty. */
export function copiesOf(st: Pick<InvoiceSettings, "copies">): string[] {
  const list = (st.copies ?? []).map((c) => c.trim()).filter(Boolean);
  return list.length ? list : [""];
}

/** The e-invoice block of a tax invoice, from what Accounts typed in. Nothing is made up: until it is typed in, nothing is printed. */
export function einvoiceBlock(doc: Pick<InvoiceDoc, "kind" | "status" | "unregisteredBuyer" | "irn" | "ackNo" | "ackAt">, qr: string | null): EinvoiceBlock {
  if (doc.kind === "PROFORMA") return { state: "NOT_APPLICABLE" };
  if (doc.unregisteredBuyer) return { state: "UNREGISTERED", text: UNREGISTERED_BUYER };
  if (!doc.irn) return { state: "NOT_ENTERED" };
  return { state: "ENTERED", irn: doc.irn, ackNo: doc.ackNo ?? "", ackAt: doc.ackAt ? pdfDateTime(dateToIst(doc.ackAt)) : "", qr, barcodeText: code128Problem(doc.irn) ? null : doc.irn };
}

export function buildInvoiceModel(i: {
  doc: InvoiceDoc;
  lines: InvoiceDocLine[];
  org: PdfOrg;
  st: InvoiceSettings;
  salesOrderNumber: string | null;
  refInvoice?: { number: string; date: string } | null;
  stateName: (code: string) => string | null;
  pictures: PdfPictures;
}): InvoicePdfModel {
  const { doc, st } = i;
  const mode = doc.taxMode as TaxMode;
  // The tax table is made of the figures SAVED on the lines, never worked out again, so it always adds up to the invoice's own totals. Total tax is
  // CGST and SGST together (Pratik, 29 Dec 2026); a line saved before the equal halves may hold an odd paisa, which goes on CGST.
  const saved = i.lines.map((l) => {
    const taxPaise = toPaise(l.tax);
    const cgstPaise = mode === "IGST" ? 0 : Math.ceil(taxPaise / 2);
    return { taxablePaise: toPaise(l.taxable), cgstPaise, sgstPaise: mode === "IGST" ? 0 : taxPaise - cgstPaise, igstPaise: mode === "IGST" ? taxPaise : 0 };
  });
  const totals = totalsOf(doc);
  const titles: Record<string, string> = { TAX: "Tax Invoice", PROFORMA: "Proforma Invoice", CREDIT: "Credit Note", DEBIT: "Debit Note" };
  return {
    title: titles[doc.kind] ?? "Invoice",
    numberLabel: { TAX: "Invoice no", PROFORMA: "Proforma no", CREDIT: "Credit note no", DEBIT: "Debit note no" }[doc.kind] ?? "Number",
    refInvoice: i.refInvoice ?? null,
    mark: doc.status === "DRAFT" ? "DRAFT" : doc.status === "CANCELLED" ? "CANCELLED" : null,
    // A proforma invoice and a draft are single sheets; the copies are for a raised tax invoice, credit note or debit note.
    copies: doc.kind !== "PROFORMA" && doc.status === "RAISED" ? copiesOf(st) : [""],
    org: i.org,
    number: doc.number ?? "",
    date: doc.docDate,
    dueDate: doc.dueDate,
    creditDays: doc.creditDays,
    // The buyer's order is the PO: NA when there is none, and a date is printed only next to a number.
    buyerRef: doc.buyerRef.trim() || "NA",
    buyerRefDate: doc.buyerRef.trim() ? doc.buyerRefDate : null,
    internalRef: doc.internalRef,
    internalRefDate: doc.internalRefDate,
    salesOrderNumber: i.salesOrderNumber,
    kindAttention: doc.kindAttention,
    billTo: doc.billTo,
    shipTo: doc.shipTo,
    placeOfSupply: st.showPlaceOfSupply ? place(doc.placeOfSupplyCode, i.stateName) : null,
    ewayNo: st.showEway && doc.ewayNo ? doc.ewayNo : null,
    ewayDate: st.showEway && doc.ewayNo && doc.ewayAt ? pdfDateTime(dateToIst(doc.ewayAt)) : null,
    transportMode: st.showTransport ? doc.transportMode : null,
    taxMode: mode,
    lines: i.lines.map((l) => ({ no: l.lineNo, description: l.description, hsnSac: l.hsnSac, qty: qtyText(l.qty), uom: l.uom, ratePaise: toPaise(l.unitPrice), discountPct: String(Number(l.discountPct)), gstPct: String(Number(l.gstPct)), taxablePaise: toPaise(l.taxable), dueOn: null })),
    totalQty: totalQtyOf(i.lines.map((l) => ({ qty: l.qty, uom: l.uom }))),
    totals,
    summary: taxSummary(
      i.lines.map((l) => ({ hsnSac: l.hsnSac, gstPct: Number(l.gstPct) })),
      saved,
    ),
    showSummary: !!st.showTaxSummary,
    words: invoiceWords(totals.grandPaise, only(st)),
    einvoice: einvoiceBlock(doc, i.pictures.qr),
    paymentTerms: doc.paymentTerms,
    deliveryTerms: doc.deliveryTerms,
    notes: doc.notes,
    taxNote: st.taxNote,
    declaration: st.declarationText,
    certificate: st.certificateText,
    computerGenerated: st.computerGeneratedText,
    footerLine: st.footerLine,
    signatoryLabel: st.signatoryLabel,
    bank: { accountName: st.bankAccountName, bankName: st.bankName, branch: st.bankBranch, accountNo: st.bankAccountNo, ifsc: st.bankIfsc },
    pictures: i.pictures,
  };
}

export function buildSalesOrderModel(i: {
  so: SalesOrder;
  lines: SalesOrderLine[];
  org: PdfOrg;
  st: InvoiceSettings;
  quotationNo: string;
  stateName: (code: string) => string | null;
  pictures: PdfPictures;
}): SalesOrderPdfModel {
  const { so, st } = i;
  const totals = totalsOf(so);
  return {
    mark: so.status === "DRAFT" ? "DRAFT" : so.status === "CANCELLED" ? "CANCELLED" : null,
    org: i.org,
    number: so.number ?? "",
    date: so.soDate,
    quotationNo: i.quotationNo,
    billTo: so.billTo,
    shipTo: so.shipTo,
    placeOfSupply: st.showPlaceOfSupply ? place(so.placeOfSupplyCode, i.stateName) : null,
    kindAttention: so.kindAttention,
    poNumber: so.poNumber,
    poDate: so.poDate,
    poAmountPaise: so.poAmount == null ? null : toPaise(so.poAmount),
    otherReference: so.otherReference,
    dispatchThrough: so.dispatchThrough,
    destination: so.destination,
    narration: so.narration,
    taxMode: so.taxMode as TaxMode,
    lines: i.lines.map((l) => ({ no: l.lineNo, description: l.description, hsnSac: l.hsnSac, qty: qtyText(l.qty), uom: l.uom, ratePaise: toPaise(l.unitPrice), discountPct: String(Number(l.discountPct)), gstPct: String(Number(l.gstPct)), taxablePaise: toPaise(l.taxable), dueOn: l.dueOn })),
    totals,
    words: invoiceWords(totals.grandPaise, only(st)),
    paymentTerms: so.paymentTerms,
    deliveryTerms: so.deliveryTerms,
    taxNote: st.taxNote,
    certificate: st.certificateText,
    signatoryLabel: st.signatoryLabel,
    footerLine: st.footerLine,
    computerGenerated: st.computerGeneratedText,
    pictures: i.pictures,
  };
}
