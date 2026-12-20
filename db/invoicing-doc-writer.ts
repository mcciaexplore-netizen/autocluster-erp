/**
 * Tax invoices and proforma invoices (Module 7). A document starts as a draft made from a confirmed sales order (all that is left to bill,
 * or less: a partial invoice), is changed freely, and is then RAISED: it gets its number, the older `invoices` row that payments and
 * dues use is made in the SAME transaction, and the document is locked. A raised document is never changed or deleted: a change is a
 * cancel with a reason (the approval table decides, row 5) and a new document that replaces it; the old number stays on record.
 * Accounts types the e-invoice details (IRN and the rest) afterwards: this system does not connect to the e-invoice portal.
 * Never calls the older Orders & Billing writers. Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { dueDateOf, toRupeeString } from "@/lib/invoicing/calc";
import { OVERRIDE_HINT, poBalanceProblem } from "@/lib/invoicing/po-balance";
import { buyerGate } from "@/lib/invoicing/parties";
import { checkParties, cleanTexts, creditDaysProblem, docDateProblem, isIsoDay, normalizeLines, textsProblem, type DocLine, type HeaderTexts, type RawLine } from "@/lib/invoicing/docs";
import { einvoiceProviderFor, type EinvoiceInput } from "@/lib/invoicing/einvoice";
import type { Rounding } from "@/lib/invoicing/settings";
import type { InvoiceParty } from "@/lib/invoicing/types";
import { cleanReason, withReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { raiseCancelRequest } from "./invoicing-approval";
import { getInvoiceSettings, invLog } from "./invoicing-common";
import { lockPurchaseOrder, overrideColumns, raisedOnPoPaise, type Override } from "./invoicing-po";
import { loadHome, personName, priceLines, totalsColumns } from "./invoicing-doc-common";
import { takeDocNumber } from "./invoicing-numbers";
import { ensureCustomerForCompany } from "./quote-acdri-writer";
import { UserFacingError } from "./quote-writer";
import { crmCompanies, customers, followUps, invoiceDocLines, invoiceDocs, invoices, payments, salesOrderLines, salesOrders, type InvoiceDoc } from "./schema";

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

/** How much of each sales order line is on raised tax invoices (a draft or a proforma does not count; a cancelled invoice frees its quantity). */
export async function billedQtyByLine(tx: DB | Tx, salesOrderId: string, exceptDocId?: string): Promise<Map<string, number>> {
  const rows = await tx
    .select({ line: invoiceDocLines.salesOrderLineId, qty: sql<string>`sum(${invoiceDocLines.qty})` })
    .from(invoiceDocLines)
    .innerJoin(invoiceDocs, eq(invoiceDocs.id, invoiceDocLines.docId))
    .where(and(eq(invoiceDocs.salesOrderId, salesOrderId), eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"), exceptDocId ? ne(invoiceDocs.id, exceptDocId) : sql`true`))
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
  const left: RawLine[] = [];
  for (const l of lines) {
    const remaining = Number(l.qty) - (billed.get(l.id) ?? 0);
    if (remaining <= 0.0005) continue;
    left.push({ salesOrderLineId: l.id, description: l.description, hsnSac: l.hsnSac, uom: l.uom, qty: qty3(remaining), unitPrice: l.unitPrice, discountPct: l.discountPct, gstPct: l.gstPct });
  }
  if (!left.length) throw new UserFacingError("Everything on this sales order has already been billed.");
  const home = await loadHome(db);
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

export async function price(tx: Tx | DB, c: Checked) {
  const home = await loadHome(tx);
  const inv = await getInvoiceSettings(tx);
  return priceLines(c.lines, { homeStateCode: home.homeStateCode, placeOfSupplyCode: c.placeOfSupplyCode, rounding: inv.rounding as Rounding });
}

/** Makes a draft tax invoice or proforma invoice from a confirmed sales order. Several drafts may be open: a partial invoice bills part of the order. */
export async function startInvoiceDraft(db: DB, salesOrderId: string, kind: DocKindPlain, userId: string, today: string = todayInIndia()): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    await tx.select({ id: salesOrders.id }).from(salesOrders).where(eq(salesOrders.id, salesOrderId)).for("update");
    const made = await formFromSalesOrder(tx, salesOrderId, today);
    const c = checkForm(made.form, today, kind === "TAX" ? "invoice" : "proforma invoice");
    const priced = await price(tx, c);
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
    const priced = await price(tx, c);
    const [row] = await tx
      .insert(invoiceDocs)
      .values({ ...headerColumns(c, priced), kind: old.kind, status: "DRAFT", salesOrderId: old.salesOrderId, quotationId: old.quotationId, projectId: old.projectId, companyId: old.companyId, deptCode: old.deptCode, replacesId: old.id, createdBy: userId })
      .returning({ id: invoiceDocs.id });
    await tx.insert(invoiceDocLines).values(lineRows(row.id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id: row.id }, "created", `${await personName(tx, userId)} started a replacement for ${KIND_WORDS[old.kind]} ${old.number}.`);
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
    const priced = await price(tx, c);
    await tx.update(invoiceDocs).set(headerColumns(c, priced)).where(eq(invoiceDocs.id, id));
    await tx.delete(invoiceDocLines).where(eq(invoiceDocLines.docId, id));
    await tx.insert(invoiceDocLines).values(lineRows(id, c.lines, priced.totals.lines));
    await invLog(tx, { type: DOC_ENTITY, id }, "edited", `${await personName(tx, userId)} saved the draft ${KIND_WORDS[d.kind]}.`);
  });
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
    const rows = await tx.select().from(invoiceDocLines).where(eq(invoiceDocLines.docId, id)).orderBy(asc(invoiceDocLines.lineNo));
    const form: InvoiceForm = {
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
    const c = checkForm(form, today, d.kind === "TAX" ? "invoice" : "proforma invoice");
    let unregistered = false;
    if (d.kind === "TAX") {
      const gate = buyerGate(c.billTo);
      if (!gate.ok) throw new UserFacingError(gate.message);
      unregistered = gate.unregistered;
      const missing = c.lines.findIndex((l) => !l.hsnSac);
      if (missing >= 0) throw new UserFacingError(`Line ${missing + 1}: please fill in the HSN / SAC code. A tax invoice needs it on every line.`);
    }
    let poId: string | null = null;
    if (d.salesOrderId) {
      const [so] = await tx.select({ status: salesOrders.status, purchaseOrderId: salesOrders.purchaseOrderId }).from(salesOrders).where(eq(salesOrders.id, d.salesOrderId));
      poId = so?.purchaseOrderId ?? null;
      if (!so || so.status !== "CONFIRMED") throw new UserFacingError("The sales order of this document is not confirmed any more, so it cannot be raised.");
      if (d.kind === "TAX") {
        const soLines = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.salesOrderId, d.salesOrderId));
        const billed = await billedQtyByLine(tx, d.salesOrderId, id);
        for (let i = 0; i < c.lines.length; i++) {
          const l = c.lines[i];
          const sol = soLines.find((x) => x.id === l.salesOrderLineId);
          if (!sol) continue;
          const left = Number(sol.qty) - (billed.get(sol.id) ?? 0);
          if (Number(l.qty) > left + 0.0005) throw new UserFacingError(`Line ${i + 1}: only ${qty3(Math.max(0, left))} is left to bill on the sales order (${qty3(billed.get(sol.id) ?? 0)} is already on raised invoices).`);
        }
      }
    }
    const priced = await price(tx, c);
    // An invoice cannot be for more than what is left on its PO, unless someone with invoicing.override says why.
    let overridden: Override | null = null;
    if (d.kind === "TAX" && poId) {
      const po = await lockPurchaseOrder(tx, poId);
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
    if (overridden) await invLog(tx, { type: DOC_ENTITY, id }, "past the PO balance", withReason(`${await personName(tx, userId)} raised invoice ${taken.number} for more than what was left on the PO (override).`, overridden.reason));
    return { number: taken.number, invoiceId };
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
