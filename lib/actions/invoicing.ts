"use server";

/**
 * Invoicing (Module 7): sales orders, tax and proforma invoices, the e-invoice details. Every action checks its invoicing.* permission and
 * that the Invoicing module is switched on, then (for the rights that are for a department) the department of the record. Never calls the
 * older Orders & Billing actions.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { addOrderToDraft, askCancelInvoice, cancelProforma, discardInvoiceDraft, raiseInvoiceDoc, saveEinvoiceDetails, saveInvoiceDraft, startInvoiceDraft, startReplacementDraft, startTaxFromProforma } from "@/db/invoicing-doc-writer";
import { deptOfDoc, deptOfQuotation, deptOfSalesOrder } from "@/db/invoicing-doc-common";
import { addFollowUp } from "@/db/invoicing-followups";
import { discardNoteDraft, raiseNote, saveNoteDraft, startNoteDraft } from "@/db/invoicing-note-writer";
import { markOutboxSent, queueInvoiceEmail, removeOutbox } from "@/db/invoicing-outbox-writer";
import { recordReceipt, removeReceipt } from "@/db/invoicing-pay-writer";
import { markInvoicingStep } from "@/db/invoicing-step-writer";
import { listTaxCodes } from "@/db/invoicing-settings-writer";
import { askCancelSalesOrder, confirmSalesOrder, discardSalesOrderDraft, reviseSalesOrderPo, saveSalesOrderDraft, startSalesOrder } from "@/db/invoicing-so-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { can } from "@/lib/auth/can";
import { denyMessage } from "@/lib/auth/guard";
import { UserFacingError } from "@/db/quote-writer";
import { needDept, overrideFrom } from "@/lib/invoicing-access";

const OPTS = { module: "invoicing" } as const;
const text = (max = 6000) => z.string().max(max);
const overrideText = z.string().max(1000).optional();

const party = z.object({
  name: text(1000),
  addressLines: z.array(text(1000)).max(20),
  city: text(1000),
  pincode: text(40),
  stateCode: text(10),
  stateName: text(200),
  gstin: text(100),
  pan: text(100),
  gstRegistered: z.boolean().nullable(),
});

const line = z.object({
  salesOrderLineId: uuid.nullable().optional(),
  description: text(5000),
  hsnSac: text(100),
  uom: text(100),
  qty: text(40),
  unitPrice: text(40),
  discountPct: text(20),
  gstPct: text(20),
  dueOn: text(20).nullable().optional(),
});

const texts = z.object({
  kindAttention: text().optional(),
  paymentTerms: text().optional(),
  deliveryTerms: text().optional(),
  otherReference: text().optional(),
  dispatchThrough: text().optional(),
  destination: text().optional(),
  narration: text().optional(),
  notes: text().optional(),
  buyerRef: text().optional(),
  internalRef: text().optional(),
});

const soForm = z.object({
  soDate: text(20),
  billTo: party,
  shipTo: party,
  placeOfSupplyCode: text(10),
  texts,
  po: z.object({ number: text(400), date: text(20).nullable(), amount: text(40), fileId: uuid.nullable() }),
  lines: z.array(line).max(200),
});

const invoiceForm = z.object({
  docDate: text(20),
  billTo: party,
  shipTo: party,
  placeOfSupplyCode: text(10),
  texts,
  buyerRefDate: text(20).nullable(),
  internalRefDate: text(20).nullable(),
  creditDays: z.number(),
  lines: z.array(line).max(200),
});

const einvoice = z.object({ irn: text(400), ackNo: text(100), ackAt: text(40), signedQr: text(8000), ewayNo: text(100), ewayAt: text(40), transportMode: text(40) });
const reason = z.string().max(2000);

// ---- Sales orders ---------------------------------------------------------------------------------------------------------------------

/** Makes a draft sales order from an accepted quotation. */
export async function startSalesOrderAction(quotationId: string) {
  return runAction("invoicing.so", async (me) => {
    const id = uuid.parse(quotationId);
    needDept(me, "invoicing.so", await deptOfQuotation(db, id));
    return startSalesOrder(db, id, me.id);
  }, OPTS);
}

export async function saveSalesOrderAction(id: string, form: unknown) {
  return runAction("invoicing.so", async (me) => {
    const sid = uuid.parse(id);
    needDept(me, "invoicing.so", await deptOfSalesOrder(db, sid));
    await saveSalesOrderDraft(db, sid, soForm.parse(form), me.id);
    return {};
  }, OPTS);
}

export async function confirmSalesOrderAction(id: string, overrideReason?: string) {
  return runAction("invoicing.so", async (me) => {
    const sid = uuid.parse(id);
    needDept(me, "invoicing.so", await deptOfSalesOrder(db, sid));
    return confirmSalesOrder(db, sid, me.id, overrideFrom(me, overrideText.parse(overrideReason)));
  }, OPTS);
}

export async function discardSalesOrderAction(id: string) {
  return runAction("invoicing.so", async (me) => {
    const sid = uuid.parse(id);
    needDept(me, "invoicing.so", await deptOfSalesOrder(db, sid));
    await discardSalesOrderDraft(db, sid, me.id);
    return {};
  }, OPTS);
}

/** A revised PO, or a PO that came after the order was made. The old one stays in the order's PO history. */
export async function reviseSalesOrderPoAction(id: string, po: unknown, why: string) {
  return runAction("invoicing.so", async (me) => {
    const sid = uuid.parse(id);
    needDept(me, "invoicing.so", await deptOfSalesOrder(db, sid));
    const v = z.object({ number: text(400), date: text(20).nullable(), amount: text(40), fileId: uuid.nullable() }).parse(po);
    await reviseSalesOrderPo(db, sid, v, reason.parse(why), me.id);
    return {};
  }, OPTS);
}

/** Asks to cancel a confirmed sales order: the approval table decides (row 5). */
export async function askCancelSalesOrderAction(id: string, why: string) {
  return runAction("invoicing.cancel", async (me) => {
    const sid = uuid.parse(id);
    needDept(me, "invoicing.cancel", await deptOfSalesOrder(db, sid));
    return askCancelSalesOrder(db, sid, me.id, reason.parse(why));
  }, OPTS);
}

/** Looks a service up in the HSN / SAC list (Settings > Invoicing) while a line is typed: the code, the unit and the GST rate if Accounts has typed one. */
export async function searchHsnAction(q: string) {
  return runAction(["invoicing.so", "invoicing.raise"], async () => {
    const r = await listTaxCodes(db, { q: z.string().max(100).parse(q), activeOnly: true, limit: 12 });
    return { rows: r.rows.map((x) => ({ id: x.id, name: x.name, code: x.code, uom: x.uom, gstRate: x.gstRate ?? "", deptCode: x.deptCode })), total: r.total };
  }, OPTS);
}

// ---- Invoices -------------------------------------------------------------------------------------------------------------------------

export async function startInvoiceAction(salesOrderId: string, kind: string) {
  return runAction("invoicing.raise", async (me) => {
    const sid = uuid.parse(salesOrderId);
    needDept(me, "invoicing.raise", await deptOfSalesOrder(db, sid));
    return startInvoiceDraft(db, sid, z.enum(["TAX", "PROFORMA"]).parse(kind), me.id);
  }, OPTS);
}

export async function saveInvoiceAction(id: string, form: unknown) {
  return runAction("invoicing.raise", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.raise", await deptOfDoc(db, did));
    await saveInvoiceDraft(db, did, invoiceForm.parse(form), me.id);
    return {};
  }, OPTS);
}

/** Raises a draft: the number, the older invoices row and the lock, in one step. */
export async function raiseInvoiceAction(id: string, overrideReason?: string) {
  return runAction("invoicing.raise", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.raise", await deptOfDoc(db, did));
    return raiseInvoiceDoc(db, did, me.id, undefined, overrideFrom(me, overrideText.parse(overrideReason)));
  }, OPTS);
}

export async function discardInvoiceAction(id: string) {
  return runAction("invoicing.raise", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.raise", await deptOfDoc(db, did));
    await discardInvoiceDraft(db, did, me.id);
    return {};
  }, OPTS);
}

/** Starts a new draft that replaces a cancelled invoice. */
export async function startReplacementAction(id: string) {
  return runAction("invoicing.raise", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.raise", await deptOfDoc(db, did));
    return startReplacementDraft(db, did, me.id);
  }, OPTS);
}

/** Turns a raised proforma invoice into a draft tax invoice. */
export async function startTaxFromProformaAction(id: string) {
  return runAction("invoicing.raise", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.raise", await deptOfDoc(db, did));
    return startTaxFromProforma(db, did, me.id);
  }, OPTS);
}

/** Puts what is left to bill on another sales order of the same PO onto a draft invoice. */
export async function addOrderToInvoiceDraftAction(id: string, otherSalesOrderId: string) {
  return runAction("invoicing.raise", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.raise", await deptOfDoc(db, did));
    const other = uuid.parse(otherSalesOrderId);
    // Someone limited to their own departments cannot pull in an order of another department either.
    needDept(me, "invoicing.raise", await deptOfSalesOrder(db, other));
    return addOrderToDraft(db, did, other, me.id);
  }, OPTS);
}

const followUp = z.object({ method: text(20), note: text(2000), promisedDate: text(20), nextFollowUpDate: text(20) });

/** A note about following up a payment (kept in the follow-ups of the invoice). Only people who record payments. */
export async function addInvoiceFollowUpAction(id: string, input: unknown) {
  return runAction("invoicing.payments", async (me) => {
    await addFollowUp(db, uuid.parse(id), followUp.parse(input), me.id);
    return {};
  }, OPTS);
}

/** Accounts types the IRN and the rest after raising. Only people with invoicing.einvoice. */
export async function saveEinvoiceAction(id: string, input: unknown) {
  return runAction("invoicing.einvoice", async (me) => {
    await saveEinvoiceDetails(db, uuid.parse(id), einvoice.parse(input), me.id);
    return {};
  }, OPTS);
}

/** Asks to cancel a raised tax invoice: the approval table decides (row 5). */
export async function askCancelInvoiceAction(id: string, why: string) {
  return runAction("invoicing.cancel", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.cancel", await deptOfDoc(db, did));
    return askCancelInvoice(db, did, me.id, reason.parse(why));
  }, OPTS);
}

export async function cancelProformaAction(id: string, why: string) {
  return runAction("invoicing.cancel", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.cancel", await deptOfDoc(db, did));
    await cancelProforma(db, did, me.id, reason.parse(why));
    return {};
  }, OPTS);
}

// ---- Credit and debit notes (Level 11) ------------------------------------------------------------------------------------------------

/** Starts a credit or debit note against a raised tax invoice. */
export async function startNoteAction(refDocId: string, kind: string) {
  return runAction("invoicing.notes", async (me) => startNoteDraft(db, uuid.parse(refDocId), z.enum(["CREDIT", "DEBIT"]).parse(kind), me.id), OPTS);
}

export async function saveNoteAction(id: string, form: unknown) {
  return runAction("invoicing.notes", async (me) => {
    await saveNoteDraft(db, uuid.parse(id), invoiceForm.parse(form), me.id);
    return {};
  }, OPTS);
}

/** Raises a note: the number and the lock. */
export async function raiseNoteAction(id: string, overrideReason?: string) {
  return runAction("invoicing.notes", async (me) => raiseNote(db, uuid.parse(id), me.id, undefined, overrideFrom(me, overrideText.parse(overrideReason))), OPTS);
}

export async function discardNoteAction(id: string) {
  return runAction("invoicing.notes", async (me) => {
    await discardNoteDraft(db, uuid.parse(id), me.id);
    return {};
  }, OPTS);
}

// ---- Payments received (Level 11) -----------------------------------------------------------------------------------------------------

const receipt = z.object({ amount: text(40), tds: text(40), paidOn: text(20), mode: text(20), reference: text(500), notes: text(1000) });

/** Records a payment received against a raised tax invoice (part payments and TDS are fine). */
export async function recordReceiptAction(docId: string, input: unknown) {
  return runAction("invoicing.payments", async (me) => recordReceipt(db, uuid.parse(docId), receipt.parse(input), me.id), OPTS);
}

/** Takes a wrongly entered payment out, with a reason. */
export async function removeReceiptAction(paymentId: string, why: string) {
  return runAction("invoicing.payments", async (me) => {
    await removeReceipt(db, uuid.parse(paymentId), reason.parse(why), me.id);
    return {};
  }, OPTS);
}

// ---- The outbox -----------------------------------------------------------------------------------------------------------------------

const mail = z.object({ toEmail: text(300), subject: text(500), body: text(8000) });
const OUTBOX_PERMS = ["invoicing.raise", "invoicing.payments"] as const;

/** Puts the email with an invoice (and issued test reports of the same project) in the outbox. Nothing is sent: email is not connected. */
export async function queueInvoiceEmailAction(docId: string, input: unknown, reportIds: string[]) {
  return runAction([...OUTBOX_PERMS], async (me) => {
    const reports = z.array(uuid).max(20).parse(reportIds);
    // A test report goes with the invoice only for someone who may open test reports too (both permissions).
    if (reports.length && !can(me, "lab.view")) throw new UserFacingError(denyMessage("lab.view"));
    return queueInvoiceEmail(db, uuid.parse(docId), me.id, mail.parse(input), reports);
  }, OPTS);
}

export async function markOutboxSentAction(id: string) {
  return runAction([...OUTBOX_PERMS], async (me) => {
    await markOutboxSent(db, uuid.parse(id), me.id);
    return {};
  }, OPTS);
}

export async function removeOutboxAction(id: string) {
  return runAction([...OUTBOX_PERMS], async (me) => {
    await removeOutbox(db, uuid.parse(id), me.id);
    return {};
  }, OPTS);
}

// ---- Projects steps -------------------------------------------------------------------------------------------------------------------

/**
 * Ticks Sales Order, Invoice or Payment Follow-up on a project after the person confirmed it. The work behind the step is checked first and
 * the step's owner rules still apply (the board's own "Mark done").
 */
export async function markInvoicingStepAction(projectId: string, stepKey: string, note: string) {
  return runAction("projects.steps", async (me) => {
    await markInvoicingStep(db, uuid.parse(projectId), z.string().max(40).parse(stepKey), me.id, z.string().max(300).parse(note ?? ""));
    return {};
  }, OPTS);
}
