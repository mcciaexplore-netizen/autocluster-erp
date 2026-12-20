"use server";

/**
 * Invoicing (Module 7): sales orders, tax and proforma invoices, the e-invoice details. Every action checks its invoicing.* permission and
 * that the Invoicing module is switched on, then (for the rights that are for a department) the department of the record. Never calls the
 * older Orders & Billing actions.
 */
import "@/db/flow-hooks";
import { z } from "zod";
import { db } from "@/db";
import { askCancelInvoice, cancelProforma, discardInvoiceDraft, raiseInvoiceDoc, saveEinvoiceDetails, saveInvoiceDraft, startInvoiceDraft, startReplacementDraft } from "@/db/invoicing-doc-writer";
import { deptOfDoc, deptOfQuotation, deptOfSalesOrder } from "@/db/invoicing-doc-common";
import { listTaxCodes } from "@/db/invoicing-settings-writer";
import { askCancelSalesOrder, confirmSalesOrder, discardSalesOrderDraft, reviseSalesOrderPo, saveSalesOrderDraft, startSalesOrder } from "@/db/invoicing-so-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { needDept } from "@/lib/invoicing-access";

const OPTS = { module: "invoicing" } as const;
const text = (max = 6000) => z.string().max(max);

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

export async function confirmSalesOrderAction(id: string) {
  return runAction("invoicing.so", async (me) => {
    const sid = uuid.parse(id);
    needDept(me, "invoicing.so", await deptOfSalesOrder(db, sid));
    return confirmSalesOrder(db, sid, me.id);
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
export async function raiseInvoiceAction(id: string) {
  return runAction("invoicing.raise", async (me) => {
    const did = uuid.parse(id);
    needDept(me, "invoicing.raise", await deptOfDoc(db, did));
    return raiseInvoiceDoc(db, did, me.id);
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
