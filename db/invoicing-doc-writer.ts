/**
 * Tax invoices and proforma invoices (Module 7). A document starts as a draft made from a confirmed sales order (all that is left to bill,
 * or less: a partial invoice), is changed freely, and is then RAISED: it gets its number, the older `invoices` row that payments and
 * dues use is made in the SAME transaction, and the document is locked. A raised document is never changed or deleted: a change is a
 * cancel with a reason (the approval table decides, row 5) and a new document that replaces it; the old number stays on record.
 * Accounts types the e-invoice details (IRN and the rest) afterwards: this system does not connect to the e-invoice portal.
 * Never calls the older Orders & Billing writers. Kept free of Next.js imports so scripts and tests can use it.
 */
import { missingCodeProblem } from "@/lib/quotes/line-codes";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { dueDateOf, toRupeeString } from "@/lib/invoicing/calc";
import { OVERRIDE_HINT, poBalanceNote, poBalanceProblem } from "@/lib/invoicing/po-balance";
import { buyerGate } from "@/lib/invoicing/parties";
import { checkParties, cleanTexts, creditDaysProblem, docDateProblem, isIsoDay, normalizeLines, textsProblem, type DocLine, type HeaderTexts, type RawLine } from "@/lib/invoicing/docs";
import { einvoiceProviderFor, type EinvoiceInput } from "@/lib/invoicing/einvoice";
import type { Rest } from "@/lib/invoicing/order-rest";
import type { Rounding } from "@/lib/invoicing/settings";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { cleanReason, withReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { isRentBill, rentBillBuyer, rentBillRaiseProblem, rentBillSaveProblem } from "./admin-rent-bill-guard";
import { raiseCancelRequest } from "./invoicing-approval";
import { getInvoiceSettings, invLog } from "./invoicing-common";
import { lockOrders, orderScope, sameOrderGroupProblem } from "./invoicing-orders";
import { lockPurchaseOrder, overrideColumns, raisedOnPoPaise, type Override } from "./invoicing-po";
import { loadHome, personName, priceLines, totalsColumns } from "./invoicing-doc-common";
import { takeDocNumber } from "./invoicing-numbers";
import { orderRest } from "./invoicing-rest";
import { ensureCustomerForCompany } from "./quote-acdri-writer";
import { syncStepsOfInvoice } from "./project-auto-steps";
import { UserFacingError } from "./quote-writer";
import { crmCompanies, customers, followUps, invoiceDocLines, invoiceDocs, invoices, payments, salesOrderLines, salesOrders, type InvoiceDoc, type InvoiceDocLine } from "./schema";

export const DOC_ENTITY = "invoice_doc";
export const DOC_CANCEL_SUBJECT = "invoice_doc_cancel";

export type DocKindPlain = "TAX" | "PROFORMA";
export const KIND_WORDS: Record<string, string> = { TAX: "tax invoice", PROFORMA: "proforma invoice", CREDIT: "credit note", DEBIT: "debit note" };

export interface InvoiceForm {
  docDate: string;
  billTo: InvoiceParty;
  shipTo: InvoiceParty;
  placeOfSupplyCode: string;
  texts: Partial<HeaderTexts>;
  buyerRefDate: string | null;
  internalRefDate: string | null;
  creditDays: number;
  lines: RawLine[];
}

export async function lockDoc(tx: Tx, id: string): Promise<InvoiceDoc> {
  const [d] = await tx.select().from(invoiceDocs).where(eq(invoiceDocs.id, id)).for("update");
  if (!d) throw new UserFacingError("This document could not be found. It may have been removed.");
  return d;
}

export const docLabel = (d: Pick<InvoiceDoc, "kind" | "number">): string => `${KIND_WORDS[d.kind] ?? "document"}${d.number ? ` ${d.number}` : " (draft)"}`;

// ---- What is already billed -----------------------------------------------------------------------------------------------------------

/**
 * How much of each sales order line is on raised tax invoices (a draft or a proforma does not count; a cancelled invoice frees its
 * quantity). Counted by the sales order line, so an invoice that also took lines from this order counts, whichever order it started from.
 */
export async function billedQtyByLine(tx: DB | Tx, salesOrderId: string, exceptDocId?: string): Promise<Map<string, number>> {
  const rows = await tx
    .select({ line: invoiceDocLines.salesOrderLineId, qty: sql<string>`sum(${invoiceDocLines.qty})` })
    .from(invoiceDocLines)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, invoiceDocLines.docId))
    .innerJoin(salesOrderLines, eq(salesOrderLines.id, invoiceDocLines.salesOrderLineId))
    .where(and(eq(salesOrderLines.salesOrderId, salesOrderId), eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), exceptDocId ? ne(invoiceDocs.id, exceptDocId) : sql`true`))
    .groupBy(invoiceDocLines.salesOrderLineId);
  const m = new Map<string, number>();
  for (const r of rows) if (r.line) m.set(r.line, Number(r.qty));
  return m;
}

const qty3 = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);

// ---- Starting a draft -----------------------------------------------------------------------------------------------------------------

/**
 * The payment terms of a new invoice, in days: the days the customer has been given when the company is already a customer (a customer
 * made only to hold a quotation has no terms of its own), otherwise the usual days in Settings.
 */
export async function creditDaysFor(db: DB | Tx, companyId: string, settingsDays: number): Promise<number> {
  const [co] = await db.select({ customerId: crmCompanies.customerId }).from(crmCompanies).where(eq(crmCompanies.id, companyId));
  const [c] = await db
    .select({ days: customers.creditDays })
    .from(customers)
    .where(and(co?.customerId ? or(eq(customers.id, co.customerId), eq(customers.crmCompanyId, companyId)) : eq(customers.crmCompanyId, companyId), eq(customers.status, "ACTIVE"), isNull(customers.deletedAt)))
    .orderBy(asc(customers.createdAt))
    .limit(1);
  return c && Number.isInteger(c.days) && c.days >= 0 ? c.days : settingsDays;
}

/** What a new invoice starts with: the confirmed sales order's header, and every line with what is still left to bill. */
export async function formFromSalesOrder(db: DB | Tx, salesOrderId: string, today: string = todayInIndia()): Promise<{ form: InvoiceForm; companyId: string; deptCode: string; quotationId: string; projectId: string | null }> {
  const [so] = await db.select().from(salesOrders).where(eq(salesOrders.id, salesOrderId));
  if (!so) throw new UserFacingError("This sales order could not be found.");
  if (so.status !== "CONFIRMED") throw new UserFacingError(so.status === "CANCELLED" ? "This sales order was cancelled." : "An invoice is made from a confirmed sales order. Please confirm the sales order first.");
  const lines = await db.select().from(salesOrderLines).where(eq(salesOrderLines.salesOrderId, salesOrderId)).orderBy(asc(salesOrderLines.lineNo));
  const billed = await billedQtyByLine(db, salesOrderId);
  const home = await loadHome(db);
  const left: RawLine[] = [];
  for (const l of lines) {
    const remaining = Number(l.qty) - (billed.get(l.id) ?? 0);
    if (remaining <= 0.0005) continue;
    left.push({ salesOrderLineId: l.id, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: qty3(remaining), unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct });
  }
  if (!left.length) throw new UserFacingError("Everything on this sales order has already been billed.");
  const inv = await getInvoiceSettings(db);
  return {
    form: {
      docDate: today,
      billTo: so.billTo,
      shipTo: so.shipTo,
      placeOfSupplyCode: so.placeOfSupplyCode,
      texts: { kindAttention: so.kindAttention, paymentTerms: so.paymentTerms, deliveryTerms: so.deliveryTerms, notes: inv.defaultNotes, buyerRef: so.poNumber, internalRef: so.number ?? "" },
      buyerRefDate: so.poDate,
      internalRefDate: so.soDate,
      creditDays: await creditDaysFor(db, so.companyId, home.defaultCreditDays),
      lines: left,
    },
    companyId: so.companyId,
    deptCode: so.deptCode,
    quotationId: so.quotationId,
    projectId: so.projectId,
  };
}

export interface Checked {
  docDate: string;
  billTo: InvoiceParty;
  shipTo: InvoiceParty;
  placeOfSupplyCode: string;
  texts: HeaderTexts;
  buyerRefDate: string | null;
  internalRefDate: string | null;
  creditDays: number;
  lines: DocLine[];
}

export function checkForm(f: InvoiceForm, today: string, what: string): Checked {
  const bad = docDateProblem(f.docDate, today, what);
  if (bad) throw new UserFacingError(bad);
  const parties = checkParties(f);
  if (!parties.ok) throw new UserFacingError(parties.message);
  const texts = cleanTexts(f.texts);
  const textBad = textsProblem(texts);
  if (textBad) throw new UserFacingError(textBad);
  for (const [d, n] of [[f.buyerRefDate, "buyer's reference"], [f.internalRefDate, "our reference"]] as const) if (d && !isIsoDay(d)) throw new UserFacingError(`Please choose a valid date for the ${n}.`);
  const creditBad = creditDaysProblem(f.creditDays);
  if (creditBad) throw new UserFacingError(creditBad);
  const lines = normalizeLines(f.lines, { withDueOn: false, defaultDueOn: "" });
  if (!lines.ok) throw new UserFacingError(lines.message);
  return { docDate: f.docDate, billTo: parties.billTo, shipTo: parties.shipTo, placeOfSupplyCode: parties.placeOfSupplyCode, texts, buyerRefDate: f.buyerRefDate || null, internalRefDate: f.internalRefDate || null, creditDays: f.creditDays, lines: lines.lines };
}

export function lineRows(docId: string, lines: DocLine[], calc: ReturnType<typeof priceLines>["totals"]["lines"]) {
  return lines.map((l, i) => ({
    docId,
    lineNo: i + 1,
    salesOrderLineId: l.salesOrderLineId,
    description: l.description,
    hsnSac: l.hsnSac,
    uom: l.uom,
    qty: l.qty,
    unitPrice: toRupeeString(l.unitPricePaise),
    discountPct: String(l.discountPct),
    gstPct: String(l.gstPct),
    taxable: toRupeeString(calc[i].taxablePaise),
    tax: toRupeeString(calc[i].taxPaise),
    total: toRupeeString(calc[i].totalPaise),
  }));
}

export function headerColumns(c: Checked, priced: ReturnType<typeof priceLines>) {
  return {
    docDate: c.docDate,
    billTo: c.billTo,
    shipTo: c.shipTo,
    placeOfSupplyCode: c.placeOfSupplyCode,
    taxMode: priced.mode,
    kindAttention: c.texts.kindAttention,
    buyerRef: c.texts.buyerRef,
    buyerRefDate: c.buyerRefDate,
    internalRef: c.texts.internalRef,
    internalRefDate: c.internalRefDate,
    paymentTerms: c.texts.paymentTerms,
    deliveryTerms: c.texts.deliveryTerms,
    notes: c.texts.notes,
    creditDays: c.creditDays,
    ...totalsColumns(priced.totals),
    updatedAt: new Date(),
  };
}

export async function price(tx: Tx | DB, c: Checked, rest: Rest | null) {
  const home = await loadHome(tx);
  const inv = await getInvoiceSettings(tx);
  return priceLines(c.lines, { homeStateCode: home.homeStateCode, placeOfSupplyCode: c.placeOfSupplyCode, rounding: inv.rounding as Rounding, rest });
}

/** An invoice: when it bills the last of its sales order it takes exactly what is left of the order (lib/invoicing/order-rest.ts). */
const priceInvoice = async (tx: Tx, c: Checked, docId?: string) => price(tx, c, await orderRest(tx, c.lines.map((l) => l.salesOrderLineId), docId));

/** Makes a draft tax invoice or proforma invoice from a confirmed sales order. Several drafts may be open: a partial invoice bills part of the order. */
export async function startInvoiceDraft(db: DB, salesOrderId: string, kind: DocKindPlain, userId: string, today: string = todayInIndia()): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    await tx.select({ id: salesOrders.id }).from(salesOrders).where(eq(salesOrders.id, salesOrderId)).for("update");
    const made = await formFromSalesOrder(tx, salesOrderId, today);
    const c = checkForm(made.form, today, kind === "TAX" ? "invoice" : "proforma invoice");
    const priced = await priceInvoice(tx, c);
    const [row] = await tx
      .insert(invoiceDocs)
      .values({ ...headerColumns(c, priced), kind, status: "DRAFT", salesOrderId, quotationId: made.quotationId, projectId: made.projectId, companyId: made.companyId, deptCode: made.deptCode, createdBy: userId })
      .returning({ id: invoiceDocs.id });
    await tx.insert(invoiceDocLines).values(lineRows(row.id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id: row.id }, "created", `${await personName(tx, userId)} started a ${KIND_WORDS[kind]} from a sales order.`);
    return { id: row.id };
  });
}

/** A new draft that replaces a cancelled tax invoice: the same lines and parties, ready to correct, pointing back at the old one. */
export async function startReplacementDraft(db: DB, cancelledDocId: string, userId: string, today: string = todayInIndia()): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const old = await lockDoc(tx, cancelledDocId);
    if (old.status !== "CANCELLED" || (old.kind !== "TAX" && old.kind !== "PROFORMA")) throw new UserFacingError("A replacement is made for a cancelled invoice.");
    const [already] = await tx.select({ id: invoiceDocs.id }).from(invoiceDocs).where(and(eq(invoiceDocs.replacesId, old.id), ne(invoiceDocs.status, "CANCELLED"))).limit(1);
    if (already) throw new UserFacingError("A replacement for this invoice has already been started. Please open that one.");
    const oldLines = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, old.id)).orderBy(asc(invoiceDocLines.lineNo));
    const form: InvoiceForm = {
      docDate: today,
      billTo: old.billTo,
      shipTo: old.shipTo,
      placeOfSupplyCode: old.placeOfSupplyCode,
      texts: { kindAttention: old.kindAttention, paymentTerms: old.paymentTerms, deliveryTerms: old.deliveryTerms, notes: old.notes, buyerRef: old.buyerRef, internalRef: old.internalRef },
      buyerRefDate: old.buyerRefDate,
      internalRefDate: old.internalRefDate,
      creditDays: old.creditDays,
      lines: oldLines.map((l) => ({ salesOrderLineId: l.salesOrderLineId, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
    };
    const c = checkForm(form, today, "invoice");
    const priced = await priceInvoice(tx, c);
    const [row] = await tx
      .insert(invoiceDocs)
      .values({ ...headerColumns(c, priced), kind: old.kind, status: "DRAFT", salesOrderId: old.salesOrderId, quotationId: old.quotationId, projectId: old.projectId, companyId: old.companyId, deptCode: old.deptCode, replacesId: old.id, createdBy: userId })
      .returning({ id: invoiceDocs.id });
    await tx.insert(invoiceDocLines).values(lineRows(row.id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id: row.id }, "created", `${await personName(tx, userId)} started a replacement for ${KIND_WORDS[old.kind]} ${old.number}.`);
    return { id: row.id };
  });
}

/**
 * Turns a raised proforma invoice into a tax invoice: a new DRAFT tax invoice with the proforma's parties, lines and terms, dated today,
 * pointing back at the proforma. The proforma stays as it was (it is not a bill). One at a time: while a tax invoice made from it is
 * open or raised, it cannot be turned again.
 */
export async function startTaxFromProforma(db: DB, proformaId: string, userId: string, today: string = todayInIndia()): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const pi = await lockDoc(tx, proformaId);
    if (pi.kind !== "PROFORMA") throw new UserFacingError("Only a proforma invoice is turned into a tax invoice.");
    if (pi.status !== "RAISED") throw new UserFacingError(pi.status === "CANCELLED" ? "This proforma invoice was cancelled." : "Please raise the proforma invoice first.");
    const [open] = await tx.select({ id: invoiceDocs.id, number: invoiceDocs.number }).from(invoiceDocs).where(and(eq(invoiceDocs.proformaId, pi.id), ne(invoiceDocs.status, "CANCELLED"))).limit(1);
    if (open) throw new UserFacingError(`A tax invoice has already been made from this proforma invoice${open.number ? ` (${open.number})` : " and is still a draft"}. Please open that one.`);
    const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, pi.id)).orderBy(asc(invoiceDocLines.lineNo));
    const form = { ...docForm(pi, rows), docDate: today };
    const c = checkForm(form, today, "invoice");
    const priced = await priceInvoice(tx, c);
    const [row] = await tx
      .insert(invoiceDocs)
      .values({ ...headerColumns(c, priced), kind: "TAX", status: "DRAFT", salesOrderId: pi.salesOrderId, quotationId: pi.quotationId, projectId: pi.projectId, companyId: pi.companyId, deptCode: pi.deptCode, proformaId: pi.id, createdBy: userId })
      .returning({ id: invoiceDocs.id });
    await tx.insert(invoiceDocLines).values(lineRows(row.id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id: row.id }, "created", `${await personName(tx, userId)} started a tax invoice from proforma invoice ${pi.number}.`);
    await invLog(tx, { type: DOC_ENTITY, id: pi.id }, "turned into a tax invoice", `${await personName(tx, userId)} started a tax invoice from this proforma invoice.`);
    return { id: row.id };
  });
}

// ---- Changing and discarding a draft --------------------------------------------------------------------------------------------------

export async function saveInvoiceDraft(db: DB, id: string, form: InvoiceForm, userId: string, today: string = todayInIndia()): Promise<void> {
  await db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.status !== "DRAFT") throw new UserFacingError(`A raised document is locked. To change it, cancel it with a reason and make a new one that replaces it.`);
    if (d.kind !== "TAX" && d.kind !== "PROFORMA") throw new UserFacingError("This kind of document is changed from its own screen.");
    const c = checkForm(form, today, d.kind === "TAX" ? "invoice" : "proforma invoice");
    // A rent bill made by Admin: changing its lines needs a reason on the narration.
    const rentProblem = await rentBillSaveProblem(tx, id, c.lines, c.texts.notes, d.notes);
    if (rentProblem) throw new UserFacingError(rentProblem);
    const scope = await orderScope(tx, d, c.lines.map((l) => l.salesOrderLineId));
    if (!scope.ok) throw new UserFacingError(scope.message);
    const priced = await priceInvoice(tx, c, id);
    await tx.update(invoiceDocs).set(headerColumns(c, priced)).where(eq(invoiceDocs.id, id));
    await tx.delete(invoiceDocLines).where(eq(invoiceDocLines.docId, id));
    await tx.insert(invoiceDocLines).values(lineRows(id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id }, "edited", `${await personName(tx, userId)} saved the draft ${KIND_WORDS[d.kind]}.`);
  });
}

/**
 * Takes what is left to bill on another sales order of the same PO onto a draft: the customer ordered under one PO number, and the lines
 * of two or more quotations go on one invoice. Same company, same department, same PO number; the other order must be confirmed.
 * Nothing already on the draft is changed; the new lines can be made smaller or taken out like any other line.
 */
export async function addOrderToDraft(db: DB, id: string, otherSalesOrderId: string, userId: string, today: string = todayInIndia()): Promise<{ added: number }> {
  return db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.status !== "DRAFT") throw new UserFacingError("Lines can be added to a draft only. A raised document is locked.");
    if (d.kind !== "TAX" && d.kind !== "PROFORMA") throw new UserFacingError("Another sales order can be added to a tax invoice or a proforma invoice.");
    if (!d.salesOrderId) throw new UserFacingError("This document did not start from a sales order.");
    if (otherSalesOrderId === d.salesOrderId) throw new UserFacingError("The invoice already started from this sales order.");
    const orders = await lockOrders(tx, [d.salesOrderId, otherSalesOrderId]);
    const main = orders.find((o) => o.id === d.salesOrderId);
    const other = orders.find((o) => o.id === otherSalesOrderId);
    if (!main || !other) throw new UserFacingError("This sales order could not be found.");
    const problem = sameOrderGroupProblem(main, other);
    if (problem) throw new UserFacingError(problem);
    const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, id)).orderBy(asc(invoiceDocLines.lineNo));
    const otherLines = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.salesOrderId, other.id)).orderBy(asc(salesOrderLines.lineNo));
    const onDraft = new Set(rows.map((r) => r.salesOrderLineId).filter(Boolean));
    if (otherLines.some((l) => onDraft.has(l.id))) throw new UserFacingError(`Lines of sales order ${other.number} are already on this draft.`);
    const billed = await billedQtyByLine(tx, other.id);
    const add: RawLine[] = [];
    for (const l of otherLines) {
      const remaining = Number(l.qty) - (billed.get(l.id) ?? 0);
      if (remaining <= 0.0005) continue;
      add.push({ salesOrderLineId: l.id, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: qty3(remaining), unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct });
    }
    if (!add.length) throw new UserFacingError(`Everything on sales order ${other.number} has already been billed.`);
    const base = docForm(d, rows);
    const form = { ...base, lines: [...base.lines, ...add] };
    const c = checkForm(form, today, d.kind === "TAX" ? "invoice" : "proforma invoice");
    const priced = await priceInvoice(tx, c, id);
    // "Our reference" shows every sales order on the invoice, unless someone typed their own text there.
    const refs = main.number && d.internalRef === main.number ? { internalRef: `${main.number}, ${other.number}` } : {};
    await tx.update(invoiceDocs).set({ ...headerColumns(c, priced), ...refs }).where(eq(invoiceDocs.id, id));
    await tx.delete(invoiceDocLines).where(eq(invoiceDocLines.docId, id));
    await tx.insert(invoiceDocLines).values(lineRows(id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id }, "edited", `${await personName(tx, userId)} added what is left to bill on sales order ${other.number} (the same PO) to the draft ${KIND_WORDS[d.kind]}.`);
    return { added: add.length };
  });
}

/** The typed form of a stored document: the same thing the screen sends when it saves. */
export function docForm(d: InvoiceDoc, rows: InvoiceDocLine[]): InvoiceForm {
  return {
    docDate: d.docDate,
    billTo: d.billTo,
    shipTo: d.shipTo,
    placeOfSupplyCode: d.placeOfSupplyCode,
    texts: { kindAttention: d.kindAttention, paymentTerms: d.paymentTerms, deliveryTerms: d.deliveryTerms, notes: d.notes, buyerRef: d.buyerRef, internalRef: d.internalRef },
    buyerRefDate: d.buyerRefDate,
    internalRefDate: d.internalRefDate,
    creditDays: d.creditDays,
    lines: rows.map((l) => ({ salesOrderLineId: l.salesOrderLineId, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct })),
  };
}

export async function discardInvoiceDraft(db: DB, id: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.status !== "DRAFT") throw new UserFacingError("Only a draft can be discarded. A raised document is cancelled with a reason instead.");
    await tx.delete(invoiceDocs).where(eq(invoiceDocs.id, id));
    await invLog(tx, { type: DOC_ENTITY, id }, "discarded", `${await personName(tx, userId)} discarded a draft ${KIND_WORDS[d.kind] ?? "document"}.`);
  });
}

// ---- Raising --------------------------------------------------------------------------------------------------------------------------

/**
 * Raises a draft: checks it, gives it its number, locks it. For a tax invoice the older `invoices` row (what payments, dues and ageing use)
 * is made in the same transaction, so a tax invoice never exists without it. A buyer registered for GST must have a valid GST number; an
 * unregistered buyer is allowed (printed as such, no IRN). Every line needs its HSN/SAC code, and nothing can be billed twice over.
 */
export async function raiseInvoiceDoc(db: DB, id: string, userId: string, today: string = todayInIndia(), override: Override | null = null): Promise<{ number: string; invoiceId: string | null }> {
  return db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.status !== "DRAFT") throw new UserFacingError(d.status === "RAISED" ? "This document is already raised." : "This document was cancelled.");
    if (d.kind !== "TAX" && d.kind !== "PROFORMA") throw new UserFacingError("This kind of document is raised from its own screen.");
    // A rent bill whose month has no usable meter reading waits for its electricity (Admin adds it, or leaves it out with a reason).
    const held = await rentBillRaiseProblem(tx, id);
    if (held) throw new UserFacingError(held);
    const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, id)).orderBy(asc(invoiceDocLines.lineNo));
    // A rent bill still in draft takes the company's GST number as it is now (one added to the tenant after the draft was made reaches it here).
    const form = docForm(d, rows);
    const buyer = await rentBillBuyer(tx, id, form.billTo, form.shipTo);
    const c = checkForm(buyer ? { ...form, ...buyer } : form, today, d.kind === "TAX" ? "invoice" : "proforma invoice");
    let unregistered = false;
    if (d.kind === "TAX") {
      // A rent bill's tax follows the property's state (its place of supply), so an unregistered tenant needs no state of its own.
      const gate = buyerGate(c.billTo, { stateNotNeeded: await isRentBill(tx, id) });
      if (!gate.ok) throw new UserFacingError(gate.message);
      unregistered = gate.unregistered;
      const noCode = missingCodeProblem(c.lines, "A tax invoice");
      if (noCode) throw new UserFacingError(noCode);
    }
    let poId: string | null = null;
    if (d.salesOrderId) {
      const scope = await orderScope(tx, d, c.lines.map((l) => l.salesOrderLineId));
      if (!scope.ok) throw new UserFacingError(scope.message);
      // Every order on the invoice is locked (in one fixed order) before what is left on it is counted: two invoices cannot both take the same quantity.
      const orders = await lockOrders(tx, scope.orderIds);
      const main = orders.find((o) => o.id === d.salesOrderId);
      if (!main || main.status !== "CONFIRMED") throw new UserFacingError("The sales order of this document is not confirmed any more, so it cannot be raised.");
      const other = orders.find((o) => o.status !== "CONFIRMED");
      if (other) throw new UserFacingError(`Sales order${other.number ? ` ${other.number}` : ""} on this document is not confirmed any more, so it cannot be raised.`);
      const [mainRow] = await tx.select({ purchaseOrderId: salesOrders.purchaseOrderId }).from(salesOrders).where(eq(salesOrders.id, d.salesOrderId));
      poId = mainRow?.purchaseOrderId ?? null;
      if (d.kind === "TAX") {
        const soLines = await tx.select().from(salesOrderLines).where(inArray(salesOrderLines.salesOrderId, scope.orderIds));
        const billed = new Map<string, number>();
        for (const oid of scope.orderIds) for (const [k, v] of await billedQtyByLine(tx, oid, id)) billed.set(k, v);
        for (let i = 0; i < c.lines.length; i++) {
          const l = c.lines[i];
          const sol = soLines.find((x) => x.id === l.salesOrderLineId);
          if (!sol) continue;
          const left = Number(sol.qty) - (billed.get(sol.id) ?? 0);
          if (Number(l.qty) > left + 0.0005) throw new UserFacingError(`Line ${i + 1}: only ${qty3(Math.max(0, left))} is left to bill on the sales order (${qty3(billed.get(sol.id) ?? 0)} is already on raised invoices).`);
        }
      }
    }
    const priced = await priceInvoice(tx, c, id);
    // An invoice cannot be for more than what is left on its PO, unless someone with invoicing.override says why.
    let overridden: Override | null = null;
    let lockedPo: { id: string; poNumber: string; poAmountPaise: number } | null = null;
    if (d.kind === "TAX" && poId) {
      const po = await lockPurchaseOrder(tx, poId);
      lockedPo = po;
      const problem = poBalanceProblem({ poNumber: po.poNumber, poAmountPaise: po.poAmountPaise, raisedPaise: await raisedOnPoPaise(tx, po.id), thisPaise: priced.totals.grandPaise });
      if (problem) {
        if (!override) throw new UserFacingError(`${problem} ${OVERRIDE_HINT}`);
        overridden = override;
      }
    }
    const taken = await takeDocNumber(tx, d.kind === "TAX" ? "TAX_INVOICE" : "PROFORMA", d.deptCode, c.docDate);
    const due = dueDateOf(c.docDate, c.creditDays);
    let invoiceId: string | null = null;
    let customerId: string | null = null;
    if (d.kind === "TAX") {
      customerId = await ensureCustomerForCompany(tx, d.companyId);
      const [inv] = await tx
        .insert(invoices)
        .values({ customerId, invoiceNumber: taken.number, invoiceDate: c.docDate, amount: toRupeeString(priced.totals.grandPaise), creditDays: c.creditDays, dueDate: due })
        .returning({ id: invoices.id });
      invoiceId = inv.id;
    }
    await tx.update(invoiceDocs).set({ ...headerColumns(c, priced), number: taken.number, status: "RAISED", unregisteredBuyer: unregistered, customerId, invoiceId, dueDate: d.kind === "TAX" ? due : null, raisedAt: new Date(), raisedBy: userId, ...(overridden ? overrideColumns(overridden, userId) : {}) }).where(eq(invoiceDocs.id, id));
    await tx.delete(invoiceDocLines).where(eq(invoiceDocLines.docId, id));
    await tx.insert(invoiceDocLines).values(lineRows(id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id }, "raised", `${await personName(tx, userId)} raised ${KIND_WORDS[d.kind]} ${taken.number} for ${toRupeeString(priced.totals.grandPaise)}.`);
    // The PO balance after this invoice is kept in History (the invoice is raised by now, so it is part of what is counted).
    if (lockedPo) await invLog(tx, { type: DOC_ENTITY, id }, "PO balance", poBalanceNote({ poNumber: lockedPo.poNumber, poAmountPaise: lockedPo.poAmountPaise, raisedPaise: await raisedOnPoPaise(tx, lockedPo.id) }));
    if (overridden) await invLog(tx, { type: DOC_ENTITY, id }, "past the PO balance", withReason(`${await personName(tx, userId)} raised invoice ${taken.number} for more than what was left on the PO (override).`, overridden.reason));
    await syncStepsOfInvoice(tx, id);
    return { number: taken.number, invoiceId };
  });
}

// ---- After raising: the narration, and nothing once the IRN is in -----------------------------------------------------------------------

/** The IRN is the government's registration of the document: from then on nothing on the document changes, the notes included. */
export const IRN_LOCK = "This invoice has its IRN, so nothing on it can change any more. If it is wrong, it is cancelled with a reason and a new one replaces it.";

/**
 * The one thing that may change on a raised tax or proforma invoice: its notes (the narration printed under the lines). Never on a draft (the form
 * changes everything there), never on a cancelled document, never on a credit or debit note (its reason is part of the record: it is put right with a
 * note the other way), and never once the IRN has been entered. The old and the new words are kept in History.
 */
export async function saveRaisedNarration(db: DB, id: string, narration: string, reason: string, userId: string): Promise<boolean> {
  const t = cleanTexts({ notes: narration });
  const bad = textsProblem(t);
  if (bad) throw new UserFacingError(bad);
  return db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.status === "DRAFT") throw new UserFacingError("A draft is changed in its form. Only the narration of a raised document is changed here.");
    if (d.status !== "RAISED") throw new UserFacingError("This document was cancelled, so nothing on it changes.");
    if (d.kind === "CREDIT" || d.kind === "DEBIT") throw new UserFacingError("The reason on a credit or debit note does not change after it is raised. Put it right with a note the other way.");
    if (d.irn) throw new UserFacingError(IRN_LOCK);
    if (d.notes === t.notes) return false;
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    await tx.update(invoiceDocs).set({ notes: t.notes, updatedAt: new Date() }).where(eq(invoiceDocs.id, id));
    await invLog(tx, { type: DOC_ENTITY, id }, "narration", withReason(`${await personName(tx, userId)} changed the narration (notes) of ${d.number}. It was "${d.notes || "empty"}"; it is now "${t.notes || "empty"}".`, why.reason).slice(0, 2500));
    return true;
  });
}

// ---- E-invoice details ----------------------------------------------------------------------------------------------------------------

/** Accounts types in the IRN and the rest after raising. An empty form clears them. Never for an unregistered buyer or a cancelled invoice. */
export async function saveEinvoiceDetails(db: DB, id: string, input: EinvoiceInput, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.kind === "PROFORMA") throw new UserFacingError("E-invoice details belong to a tax invoice, a credit note or a debit note, not to a proforma invoice.");
    if (d.status !== "RAISED") throw new UserFacingError(d.status === "CANCELLED" ? "This invoice was cancelled." : "Please raise the invoice first. The e-invoice details are entered after it is raised.");
    if (d.unregisteredBuyer && (input.irn || input.ackNo || input.signedQr || input.ackAt)) throw new UserFacingError("This invoice is to an unregistered buyer, so it has no IRN. Only the e-way bill and transport details can be entered.");
    const r = einvoiceProviderFor((await getInvoiceSettings(tx)).einvoiceMode).prepare(input);
    if (!r.ok) throw new UserFacingError(r.message);
    const v = r.value;
    // Once the IRN is in it stays as it is (with its acknowledgement and QR): it cannot be changed or cleared. The e-way bill and the transport
    // details go with the goods, not with the document, so they may still be added or changed.
    if (d.irn && (v.irn !== d.irn || v.ackNo !== d.ackNo || (v.ackAt?.getTime() ?? null) !== (d.ackAt?.getTime() ?? null) || v.signedQr !== d.signedQr)) {
      throw new UserFacingError("The IRN, its acknowledgement and its QR text are registered and cannot be changed or cleared. Only the e-way bill and the transport details can still change.");
    }
    await tx
      .update(invoiceDocs)
      .set({ irn: v.irn, ackNo: v.ackNo, ackAt: v.ackAt, signedQr: v.signedQr, ewayNo: v.ewayNo, ewayAt: v.ewayAt, transportMode: v.transportMode, einvoiceBy: userId, einvoiceAt: new Date(), updatedAt: new Date() })
      .where(eq(invoiceDocs.id, id));
    const what = v.irn ? "entered the e-invoice details (IRN)" : v.ewayNo || v.transportMode ? "entered the e-way bill and transport details" : "cleared the e-invoice details";
    await invLog(tx, { type: DOC_ENTITY, id }, "e-invoice", `${await personName(tx, userId)} ${what} of invoice ${d.number}.`);
  });
}

// ---- Cancelling a raised tax invoice (approval table row 5) ----------------------------------------------------------------------------

async function cancelBlockers(tx: Tx | DB, d: InvoiceDoc): Promise<string | null> {
  if (d.invoiceId) {
    const [p] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.invoiceId, d.invoiceId)).limit(1);
    if (p) return "A payment has been recorded against this invoice, so it cannot be cancelled. If the payment was entered by mistake, Accounts can remove it (with a reason) first.";
  }
  const [note] = await tx.select({ number: invoiceDocs.number }).from(invoiceDocs).where(and(eq(invoiceDocs.refDocId, d.id), inArray(invoiceDocs.kind, ["CREDIT", "DEBIT"]), eq(invoiceDocs.status, "RAISED"))).limit(1);
  if (note) return `A credit or debit note (${note.number}) has been raised on this invoice, so it cannot be cancelled. Put it right with a note the other way instead.`;
  return null;
}

/** Asks to cancel a raised tax invoice. Nothing changes until the approval table's people have said yes. */
export async function askCancelInvoice(db: DB, id: string, userId: string, reason: string): Promise<{ requestId: string }> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.kind !== "TAX") throw new UserFacingError("Only a tax invoice is cancelled with an approval.");
    if (d.status === "CANCELLED") throw new UserFacingError("This invoice is already cancelled.");
    if (d.status === "DRAFT") throw new UserFacingError("A draft is discarded, not cancelled.");
    const blocker = await cancelBlockers(tx, d);
    if (blocker) throw new UserFacingError(blocker);
    const [c] = await tx.select({ n: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, d.companyId));
    const req = await raiseCancelRequest(tx, {
      subjectKind: DOC_CANCEL_SUBJECT,
      subjectId: d.id,
      subjectLabel: `Invoice ${d.number}`,
      link: `/invoicing/invoices/${d.id}`,
      deptCode: d.deptCode,
      summary: `Cancel invoice ${d.number}${c ? ` (${c.n})` : ""}`,
      reason: why.reason,
      requestedBy: userId,
    });
    await tx.update(invoiceDocs).set({ cancelRequestId: req.id, updatedAt: new Date() }).where(eq(invoiceDocs.id, id));
    await invLog(tx, { type: DOC_ENTITY, id }, "cancel asked", withReason(`${await personName(tx, userId)} asked to cancel invoice ${d.number}. It waits for approval.`, why.reason));
    return { requestId: req.id };
  });
}

export async function invoiceCancelBeforeFinal(tx: Tx, subjectId: string | null): Promise<void> {
  if (!subjectId) return;
  const [d] = await tx.select().from(invoiceDocs).where(eq(invoiceDocs.id, subjectId));
  if (!d) return;
  const blocker = await cancelBlockers(tx, d);
  if (blocker) throw new UserFacingError(blocker);
}

/**
 * The approval was given: the invoice is cancelled, its number stays on record, and its row in the older `invoices` table (dues and
 * ageing) is taken away, together with any follow-ups on it. Payments were checked just before, so none are lost.
 */
export async function applyInvoiceCancel(tx: Tx, id: string, reason: string, requestedBy: string): Promise<void> {
  const d = await lockDoc(tx, id);
  if (d.status === "CANCELLED") return;
  await tx.update(invoiceDocs).set({ status: "CANCELLED", cancelReason: reason, cancelledAt: new Date(), cancelRequestId: null, invoiceId: null, updatedAt: new Date() }).where(eq(invoiceDocs.id, id));
  if (d.invoiceId) {
    await tx.delete(followUps).where(eq(followUps.invoiceId, d.invoiceId));
    await tx.delete(invoices).where(eq(invoices.id, d.invoiceId));
  }
  await invLog(tx, { type: DOC_ENTITY, id }, "cancelled", withReason(`Invoice ${d.number} was cancelled (approved; asked by ${await personName(tx, requestedBy)}). The number stays on record and cannot be used again.`, reason));
  await syncStepsOfInvoice(tx, id);
}

export async function invoiceCancelRefused(tx: Tx, id: string, why: "rejected" | "withdrawn"): Promise<void> {
  const [d] = await tx.select().from(invoiceDocs).where(eq(invoiceDocs.id, id));
  if (!d) return;
  await tx.update(invoiceDocs).set({ cancelRequestId: null, updatedAt: new Date() }).where(eq(invoiceDocs.id, id));
  await reportActivity(tx, { area: "Invoicing", action: "cancel refused", summary: why === "rejected" ? `The request to cancel invoice ${d.number} was not approved. The invoice carries on.` : `The request to cancel invoice ${d.number} was withdrawn.`, entityType: DOC_ENTITY, entityId: id });
}

/** A proforma invoice is not a bill: it is cancelled straight away, with a reason, by anyone who may cancel. */
export async function cancelProforma(db: DB, id: string, userId: string, reason: string): Promise<void> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  await db.transaction(async (tx) => {
    const d = await lockDoc(tx, id);
    if (d.kind !== "PROFORMA") throw new UserFacingError("Only a proforma invoice is cancelled this way.");
    if (d.status !== "RAISED") throw new UserFacingError(d.status === "CANCELLED" ? "This proforma invoice is already cancelled." : "A draft is discarded, not cancelled.");
    await tx.update(invoiceDocs).set({ status: "CANCELLED", cancelReason: why.reason, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(invoiceDocs.id, id));
    await invLog(tx, { type: DOC_ENTITY, id }, "cancelled", withReason(`${await personName(tx, userId)} cancelled proforma invoice ${d.number}.`, why.reason));
  });
}
