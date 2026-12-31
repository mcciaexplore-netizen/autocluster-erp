/**
 * Sales orders (Module 7). A sales order is the customer's order for what an ACCEPTED quotation offered, with the purchase order (PO) it
 * came on. It starts as a draft made from the quotation, is changed freely until it is confirmed (that gives it its number and locks it),
 * and after that can only change in two ways: a revised PO (the old numbers stay on the order), or a cancel, which the approval table
 * decides (row 5) and which needs a reason. This module never calls the older Orders & Billing writers.
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { missingCodeProblem } from "@/lib/quotes/line-codes";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { toRupeeString, toPaise } from "@/lib/invoicing/calc";
import { OVERRIDE_HINT, poOrdersNote, poOrdersProblem } from "@/lib/invoicing/po-balance";
import { partyFromCompany } from "@/lib/invoicing/parties";
import { checkParties, cleanTexts, docDateProblem, normalizeLines, purchaseOrderProblem, textsProblem, type DocLine, type HeaderTexts, type RawLine } from "@/lib/invoicing/docs";
import type { Rounding } from "@/lib/invoicing/settings";
import type { InvoiceParty, PoHistoryEntry } from "@/lib/invoicing/types";
import { cleanReason, withReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { raiseCancelRequest } from "./invoicing-approval";
import { checkInvoiceFiles, getInvoiceSettings, invLog } from "./invoicing-common";
import { docOnOrder } from "./invoicing-orders";
import { facilityCodesOf, facilityKey, facilityNamesOf } from "./invoicing-facility-codes";
import { defaultPlace, loadHome, personName, priceLines, rateForCode, totalsColumns } from "./invoicing-doc-common";
import { takeDocNumber } from "./invoicing-numbers";
import { lockPurchaseOrder, otherOrdersOnPoPaise, overrideColumns, type Override } from "./invoicing-po";
import { ensureCustomerForCompany } from "./quote-acdri-writer";
import { syncStepsOfSalesOrder } from "./project-auto-steps";
import { unitOf } from "@/lib/quotes/units";
import { UserFacingError } from "./quote-writer";
import { crmCompanies, invoiceDocs, leads, projects, purchaseOrders, quoteRevisions, quotations, salesOrderLines, salesOrders, type SalesOrder } from "./schema";

export const SO_ENTITY = "sales_order";
/** The witness charge of a quotation (Issue #112) is its own line on the order, and so on the proforma and the tax invoice made from it. */
export const WITNESS_LINE = "Witness charges";
export const SO_CANCEL_SUBJECT = "sales_order_cancel";

export interface SalesOrderForm {
  soDate: string;
  billTo: InvoiceParty;
  shipTo: InvoiceParty;
  placeOfSupplyCode: string;
  texts: Partial<HeaderTexts>;
  po: { number: string; date: string | null; amount: string; fileId: string | null };
  lines: RawLine[];
}

async function lockSo(tx: Tx, id: string): Promise<SalesOrder> {
  const [so] = await tx.select().from(salesOrders).where(eq(salesOrders.id, id)).for("update");
  if (!so) throw new UserFacingError("This sales order could not be found. It may have been removed.");
  return so;
}

const label = (so: Pick<SalesOrder, "number">) => (so.number ? `Sales order ${so.number}` : "Sales order (draft)");

// ---- Checking a form ------------------------------------------------------------------------------------------------------------------

interface Checked {
  soDate: string;
  billTo: InvoiceParty;
  shipTo: InvoiceParty;
  placeOfSupplyCode: string;
  texts: HeaderTexts;
  po: { number: string; date: string | null; amountPaise: number | null; fileId: string | null; complete: boolean };
  lines: DocLine[];
}

async function checkForm(tx: DB | Tx, f: SalesOrderForm, today: string): Promise<Checked> {
  const bad = docDateProblem(f.soDate, today, "sales order");
  if (bad) throw new UserFacingError(bad);
  const parties = checkParties(f);
  if (!parties.ok) throw new UserFacingError(parties.message);
  const texts = cleanTexts(f.texts);
  const textBad = textsProblem(texts);
  if (textBad) throw new UserFacingError(textBad);
  const po = purchaseOrderProblem({ number: f.po.number, date: f.po.date, amount: f.po.amount });
  if (po.problem) throw new UserFacingError(po.problem);
  const fileId = f.po.fileId || null;
  if (fileId) await checkInvoiceFiles(tx, [fileId], "The PO file could not be found. Please upload it again.");
  const lines = normalizeLines(f.lines, { withDueOn: true, defaultDueOn: f.soDate });
  if (!lines.ok) throw new UserFacingError(lines.message);
  return {
    soDate: f.soDate,
    billTo: parties.billTo,
    shipTo: parties.shipTo,
    placeOfSupplyCode: parties.placeOfSupplyCode,
    texts,
    po: { number: f.po.number.trim(), date: f.po.date || null, amountPaise: po.amountPaise, fileId, complete: po.complete },
    lines: lines.lines,
  };
}

function lineRows(salesOrderId: string, lines: DocLine[], calc: ReturnType<typeof priceLines>["totals"]["lines"]) {
  return lines.map((l, i) => ({
    salesOrderId,
    lineNo: i + 1,
    description: l.description,
    hsnSac: l.hsnSac,
    dueOn: l.dueOn ?? "",
    qty: l.qty,
    uom: l.uom,
    unitPrice: toRupeeString(l.unitPricePaise),
    discountPct: String(l.discountPct),
    gstPct: String(l.gstPct),
    taxable: toRupeeString(calc[i].taxablePaise),
    tax: toRupeeString(calc[i].taxPaise),
    total: toRupeeString(calc[i].totalPaise),
  }));
}

function headerColumns(c: Checked, priced: ReturnType<typeof priceLines>) {
  return {
    soDate: c.soDate,
    billTo: c.billTo,
    shipTo: c.shipTo,
    placeOfSupplyCode: c.placeOfSupplyCode,
    taxMode: priced.mode,
    kindAttention: c.texts.kindAttention,
    paymentTerms: c.texts.paymentTerms,
    deliveryTerms: c.texts.deliveryTerms,
    otherReference: c.texts.otherReference,
    dispatchThrough: c.texts.dispatchThrough,
    destination: c.texts.destination,
    narration: c.texts.narration,
    poNumber: c.po.number,
    poDate: c.po.date,
    poAmount: c.po.amountPaise != null ? toRupeeString(c.po.amountPaise) : null,
    poFileId: c.po.fileId,
    ...totalsColumns(priced.totals),
    updatedAt: new Date(),
  };
}

// ---- Starting from a quotation ----------------------------------------------------------------------------------------------------------

/** The lines and header a new sales order starts with: what the accepted quotation says (rates are without tax; the tax is added on top). */
export async function formFromQuotation(db: DB | Tx, quotationId: string, today: string = todayInIndia()): Promise<{ form: SalesOrderForm; companyId: string; deptCode: string; revisionId: string | null; projectId: string | null }> {
  const [q] = await db.select().from(quotations).where(eq(quotations.id, quotationId));
  if (!q || q.deletedAt || q.layout !== "ACDRI") throw new UserFacingError("This quotation could not be found.");
  if (q.cancelledAt) throw new UserFacingError("This quotation was cancelled. A sales order cannot be made from it.");
  if (q.status !== "ACCEPTED") throw new UserFacingError("A sales order is made from an accepted quotation. Please mark the quotation as accepted first.");
  if (!q.companyId || !q.deptCode) throw new UserFacingError("This quotation has no company or department. Please check the quotation first.");
  const [company] = await db.select().from(crmCompanies).where(eq(crmCompanies.id, q.companyId));
  if (!company) throw new UserFacingError("The company of this quotation could not be found.");
  const items = await db.execute<{ description: string; facility: string | null; hours: string | null; billable_qty: string; final_rate: string; unit_code: string | null; hsn_sac: string | null }>(
    sql`select description, facility, hours, billable_qty, final_rate, unit_code, hsn_sac from quotation_items where quotation_id = ${quotationId} order by sort_order`,
  );
  if (!items.rows.length) throw new UserFacingError("This quotation has no lines.");
  const home = await loadHome(db);
  const inv = await getInvoiceSettings(db);
  const tickedAndSpecial = Math.min(100, Number(q.memberDiscountPct) + Number(q.specialDiscountPct ?? 0));
  const sac = (q.sacCode ?? "").trim() || home.quoteSacCode; // a quotation saved before the usual code was set takes the one in Settings > Quotations
  // A line takes the code it was quoted with, else its facility's (Settings > Invoicing). A listed facility with no code never takes the usual one: the line
  // stays empty and the order cannot be confirmed until its code is typed (Issue #164). Other lines (outsourced work, a name not on the list) take the quotation's.
  const listed = await facilityNamesOf(db, q.deptCode);
  const facilityCodes = await facilityCodesOf(db, q.deptCode);
  const gstFor = async (code: string, ofFacility: boolean) => q.taxRate ?? (ofFacility ? ((await rateForCode(db, code)) ?? home.quoteTaxRate) : (home.quoteTaxRate ?? (await rateForCode(db, code)))) ?? home.defaultGstPct;
  const billTo = partyFromCompany(company);
  const [rev] = await db
    .select({ id: quoteRevisions.id, poFileId: quoteRevisions.poFileId })
    .from(quoteRevisions)
    .where(and(eq(quoteRevisions.quotationId, quotationId), eq(quoteRevisions.status, "APPLIED")))
    .orderBy(desc(quoteRevisions.no))
    .limit(1);
  const [withPo] = await db
    .select({ poFileId: quoteRevisions.poFileId })
    .from(quoteRevisions)
    .where(and(eq(quoteRevisions.quotationId, quotationId), eq(quoteRevisions.status, "APPLIED"), sql`${quoteRevisions.poFileId} is not null`))
    .orderBy(desc(quoteRevisions.no))
    .limit(1);
  const [proj] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.quotationId, quotationId), ne(projects.status, "CANCELLED"))).limit(1);
  // The PO typed once, on the enquiry at Receipt of PO, starts the sales order; the file of a revised PO is newer than the enquiry's.
  const [lead] = q.leadId ? await db.select({ number: leads.poNumber, date: leads.poDate, amount: leads.poAmount, fileId: leads.poFileId }).from(leads).where(eq(leads.id, q.leadId)) : [];
  const lines: RawLine[] = [];
  for (const it of items.rows) {
    const key = facilityKey(it.facility);
    const own = it.hsn_sac?.trim() || facilityCodes.get(key) || (it.hsn_sac === "" || listed.has(key) ? "" : null);
    const code = own ?? sac;
    lines.push({
      description: [it.description, it.facility?.trim()].filter(Boolean).join(" — "),
      hsnSac: code,
      uom: unitOf(it.unit_code).uom, // the line's own unit (Issue #114); a line saved before units was per hour
      qty: String(it.hours ?? it.billable_qty),
      unitPrice: it.final_rate,
      discountPct: String(tickedAndSpecial),
      gstPct: String(await gstFor(code, own !== null)),
      dueOn: today,
    });
  }
  // The witness charge (Issue #112) is part of the quotation's taxable value, so it must be part of the order: its own line, the sheet's one SAC and the
  // same tax as the quotation, and no discount (the charge is already worked out on the amount the quotation says). Without it an order made from
  // a quotation of 12,980 came to 11,800.
  const witnessPaise = toPaise(q.witnessCharge ?? "0");
  if (witnessPaise > 0) {
    lines.push({ description: WITNESS_LINE, hsnSac: sac, uom: "Nos", qty: "1", unitPrice: toRupeeString(witnessPaise), discountPct: "0", gstPct: String(await gstFor(sac, false)), dueOn: today });
  }
  return {
    form: {
      soDate: today,
      billTo,
      shipTo: billTo,
      placeOfSupplyCode: defaultPlace(billTo.stateCode, billTo.stateCode),
      texts: {
        kindAttention: q.kindAttention ?? "",
        paymentTerms: (q.paymentTermsText ?? "").trim() || inv.defaultPaymentTerms,
        deliveryTerms: inv.defaultDeliveryTerms,
        narration: `Quotation ${q.quoteNo}${q.revLabel ? ` ${q.revLabel}` : ""}`,
      },
      po: { number: lead?.number ?? "", date: lead?.date ?? null, amount: lead?.number && lead.amount ? lead.amount : "", fileId: withPo?.poFileId ?? lead?.fileId ?? null },
      lines,
    },
    companyId: q.companyId,
    deptCode: q.deptCode,
    revisionId: rev?.id ?? null,
    projectId: proj?.id ?? null,
  };
}

/** Makes a draft sales order from an accepted quotation. One open sales order for each quotation. */
export async function startSalesOrder(db: DB, quotationId: string, userId: string, today: string = todayInIndia()): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    await tx.select({ id: quotations.id }).from(quotations).where(eq(quotations.id, quotationId)).for("update");
    const [open] = await tx.select({ id: salesOrders.id, number: salesOrders.number }).from(salesOrders).where(and(eq(salesOrders.quotationId, quotationId), ne(salesOrders.status, "CANCELLED"))).limit(1);
    if (open) throw new UserFacingError(`This quotation already has ${open.number ? `sales order ${open.number}` : "a sales order that is still a draft"}. Please open that one.`);
    const made = await formFromQuotation(tx, quotationId, today);
    const c = await checkForm(tx, made.form, today);
    const home = await loadHome(tx);
    const inv = await getInvoiceSettings(tx);
    const priced = priceLines(c.lines, { homeStateCode: home.homeStateCode, placeOfSupplyCode: c.placeOfSupplyCode, rounding: inv.rounding as Rounding });
    const [row] = await tx
      .insert(salesOrders)
      .values({ ...headerColumns(c, priced), status: "DRAFT", quotationId, revisionId: made.revisionId, projectId: made.projectId, companyId: made.companyId, deptCode: made.deptCode, createdBy: userId })
      .returning({ id: salesOrders.id });
    await tx.insert(salesOrderLines).values(lineRows(row.id, c.lines, priced.totals.lines));
    await invLog(tx, { type: SO_ENTITY, id: row.id }, "created", `${await personName(tx, userId)} started a sales order from ${c.texts.narration.toLowerCase()}.`);
    return { id: row.id };
  });
}

// ---- Changing a draft -----------------------------------------------------------------------------------------------------------------

export async function saveSalesOrderDraft(db: DB, id: string, form: SalesOrderForm, userId: string, today: string = todayInIndia()): Promise<void> {
  await db.transaction(async (tx) => {
    const so = await lockSo(tx, id);
    if (so.status !== "DRAFT") throw new UserFacingError("A confirmed sales order is locked. A revised PO can be recorded; any other change is a cancel and a new sales order.");
    const c = await checkForm(tx, form, today);
    const home = await loadHome(tx);
    const inv = await getInvoiceSettings(tx);
    const priced = priceLines(c.lines, { homeStateCode: home.homeStateCode, placeOfSupplyCode: c.placeOfSupplyCode, rounding: inv.rounding as Rounding });
    await tx.update(salesOrders).set(headerColumns(c, priced)).where(eq(salesOrders.id, id));
    await tx.delete(salesOrderLines).where(eq(salesOrderLines.salesOrderId, id));
    await tx.insert(salesOrderLines).values(lineRows(id, c.lines, priced.totals.lines));
    await invLog(tx, { type: SO_ENTITY, id }, "edited", `${await personName(tx, userId)} saved the draft sales order.`);
  });
}

export async function discardSalesOrderDraft(db: DB, id: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const so = await lockSo(tx, id);
    if (so.status !== "DRAFT") throw new UserFacingError("Only a draft can be discarded. A confirmed sales order is cancelled with a reason instead.");
    const [doc] = await tx.select({ id: invoiceDocs.id }).from(invoiceDocs).where(and(eq(invoiceDocs.salesOrderId, id), ne(invoiceDocs.status, "CANCELLED"))).limit(1);
    if (doc) throw new UserFacingError("An invoice has been started on this sales order. Please discard that first.");
    await tx.delete(salesOrders).where(eq(salesOrders.id, id));
    await invLog(tx, { type: SO_ENTITY, id }, "discarded", `${await personName(tx, userId)} discarded a draft sales order.`);
  });
}

// ---- The PO ---------------------------------------------------------------------------------------------------------------------------

/** The row in purchase_orders for a PO: made when number, date and amount are all known; shared when another order of the customer names the same PO. */
async function linkPurchaseOrder(tx: Tx, customerId: string, so: Pick<SalesOrder, "number">, po: { number: string; date: string; amountPaise: number; fileId: string | null }): Promise<string> {
  const [existing] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.customerId, customerId), eq(purchaseOrders.poNumber, po.number)));
  if (existing) {
    if (existing.poDate !== po.date || toPaise(existing.poAmount) !== po.amountPaise) {
      throw new UserFacingError(`A purchase order with the number ${po.number} is already on record for this customer with a different date or amount. Please check the PO number, date and amount.`);
    }
    return existing.id;
  }
  const [row] = await tx
    .insert(purchaseOrders)
    .values({ customerId, poNumber: po.number, poDate: po.date, poAmount: toRupeeString(po.amountPaise), fileId: po.fileId, notes: so.number ? `Sales order ${so.number}` : "Sales order" })
    .returning({ id: purchaseOrders.id });
  return row.id;
}

/**
 * A revised PO (or a PO that arrives after the order was made): the old number, date, amount and file are kept in the order's PO
 * history, with who changed it and why. Allowed until the order is cancelled.
 */
export async function reviseSalesOrderPo(db: DB, id: string, po: { number: string; date: string | null; amount: string; fileId: string | null }, reason: string, userId: string): Promise<void> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  await db.transaction(async (tx) => {
    const so = await lockSo(tx, id);
    if (so.status === "CANCELLED") throw new UserFacingError("This sales order was cancelled. Its PO cannot be changed.");
    const checked = purchaseOrderProblem({ number: po.number, date: po.date, amount: po.amount });
    if (checked.problem) throw new UserFacingError(checked.problem);
    if (!po.number.trim()) throw new UserFacingError("Please enter the PO number.");
    const fileId = po.fileId || null;
    if (fileId) await checkInvoiceFiles(tx, [fileId], "The PO file could not be found. Please upload it again.");
    const by = await personName(tx, userId);
    const history: PoHistoryEntry[] = [...so.poHistory];
    if (so.poNumber || so.poDate || so.poAmount || so.poFileId) history.push({ number: so.poNumber, date: so.poDate, amount: so.poAmount, fileId: so.poFileId, changedAt: new Date().toISOString(), changedBy: by, reason: why.reason });
    let purchaseOrderId: string | null = so.purchaseOrderId;
    if (so.status === "CONFIRMED") {
      if (!checked.complete) throw new UserFacingError("Please enter the PO number, date and amount: a confirmed order needs all three.");
      const [company] = await tx.select({ id: crmCompanies.id }).from(crmCompanies).where(eq(crmCompanies.id, so.companyId));
      const customerId = await ensureCustomerForCompany(tx, company.id);
      if (so.purchaseOrderId) {
        const [others] = await tx.select({ n: sql<number>`count(*)::int` }).from(salesOrders).where(and(eq(salesOrders.purchaseOrderId, so.purchaseOrderId), ne(salesOrders.id, id), ne(salesOrders.status, "CANCELLED")));
        if (others.n > 0) throw new UserFacingError("This PO is shared with other sales orders, so it cannot be changed from here. Please cancel and make a new order, or ask your admin.");
        const [clash] = await tx.select({ id: purchaseOrders.id }).from(purchaseOrders).where(and(eq(purchaseOrders.customerId, customerId), eq(purchaseOrders.poNumber, po.number.trim()), ne(purchaseOrders.id, so.purchaseOrderId)));
        if (clash) throw new UserFacingError(`A purchase order with the number ${po.number.trim()} is already on record for this customer.`);
        await tx.update(purchaseOrders).set({ poNumber: po.number.trim(), poDate: po.date!, poAmount: toRupeeString(checked.amountPaise!), fileId }).where(eq(purchaseOrders.id, so.purchaseOrderId));
      } else {
        purchaseOrderId = await linkPurchaseOrder(tx, customerId, so, { number: po.number.trim(), date: po.date!, amountPaise: checked.amountPaise!, fileId });
      }
    }
    await tx
      .update(salesOrders)
      .set({ poNumber: po.number.trim(), poDate: po.date || null, poAmount: checked.amountPaise != null ? toRupeeString(checked.amountPaise) : null, poFileId: fileId, purchaseOrderId, poHistory: history, updatedAt: new Date() })
      .where(eq(salesOrders.id, id));
    await invLog(tx, { type: SO_ENTITY, id }, "po", withReason(`${by} recorded ${so.poNumber ? "a revised PO" : "the PO"} ${po.number.trim()} on ${label(so).toLowerCase()}.`, why.reason));
  });
}

// ---- Confirming -----------------------------------------------------------------------------------------------------------------------

/** Gives the order its number and locks it. If the PO number, date and amount are all known, the PO is recorded for the customer too. */
export async function confirmSalesOrder(db: DB, id: string, userId: string, override: Override | null = null): Promise<{ number: string }> {
  return db.transaction(async (tx) => {
    const so = await lockSo(tx, id);
    if (so.status !== "DRAFT") throw new UserFacingError(so.status === "CONFIRMED" ? "This sales order is already confirmed." : "This sales order was cancelled.");
    const lines = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.salesOrderId, id)).orderBy(asc(salesOrderLines.lineNo));
    if (!lines.length) throw new UserFacingError("Please add at least one line.");
    const noCode = missingCodeProblem(lines, "A sales order");
    if (noCode) throw new UserFacingError(noCode);
    const parties = checkParties({ billTo: so.billTo, shipTo: so.shipTo, placeOfSupplyCode: so.placeOfSupplyCode });
    if (!parties.ok) throw new UserFacingError(parties.message);
    const po = purchaseOrderProblem({ number: so.poNumber, date: so.poDate, amount: so.poAmount ?? "" });
    if (po.problem) throw new UserFacingError(po.problem);
    const taken = await takeDocNumber(tx, "SALES_ORDER", so.deptCode, so.soDate);
    let purchaseOrderId: string | null = null;
    if (po.complete) {
      const customerId = await ensureCustomerForCompany(tx, so.companyId);
      purchaseOrderId = await linkPurchaseOrder(tx, customerId, { number: taken.number }, { number: so.poNumber, date: so.poDate!, amountPaise: po.amountPaise!, fileId: so.poFileId });
    }
    // The orders on one PO cannot come to more than the PO amount, unless someone with invoicing.override says why.
    let overridden: Override | null = null;
    let poNote: string | null = null;
    if (purchaseOrderId) {
      const locked = await lockPurchaseOrder(tx, purchaseOrderId);
      const figures = { poNumber: locked.poNumber, poAmountPaise: locked.poAmountPaise, othersPaise: await otherOrdersOnPoPaise(tx, locked.id, id), thisPaise: toPaise(so.grandTotal) };
      poNote = poOrdersNote(figures);
      const problem = poOrdersProblem(figures);
      if (problem) {
        if (!override) throw new UserFacingError(`${problem} ${OVERRIDE_HINT}`);
        overridden = override;
      }
    }
    await tx.update(salesOrders).set({ number: taken.number, status: "CONFIRMED", confirmedAt: new Date(), confirmedBy: userId, purchaseOrderId, updatedAt: new Date(), ...(overridden ? overrideColumns(overridden, userId) : {}) }).where(eq(salesOrders.id, id));
    await invLog(tx, { type: SO_ENTITY, id }, "confirmed", `${await personName(tx, userId)} confirmed sales order ${taken.number}.`);
    if (poNote) await invLog(tx, { type: SO_ENTITY, id }, "PO balance", poNote);
    if (overridden) await invLog(tx, { type: SO_ENTITY, id }, "past the PO amount", withReason(`${await personName(tx, userId)} confirmed sales order ${taken.number} although the orders on the PO come to more than the PO amount (override).`, overridden.reason));
    await syncStepsOfSalesOrder(tx, id);
    return { number: taken.number };
  });
}

// ---- Cancelling (approval table row 5) ------------------------------------------------------------------------------------------------

/** Raised documents on the order: started from it, or holding some of its lines (an invoice can take lines from other orders of the same PO). */
async function raisedDocsOf(tx: Tx | DB, soId: string) {
  return tx.select({ id: invoiceDocs.id, number: invoiceDocs.number, kind: invoiceDocs.kind }).from(invoiceDocs).where(and(docOnOrder(soId), eq(invoiceDocs.status, "RAISED")));
}

/** Drafts of ANOTHER order's invoice that already hold some of this order's lines: they must let go of them before the order is cancelled. */
async function draftsHoldingLinesOf(tx: Tx | DB, soId: string) {
  return tx.select({ id: invoiceDocs.id, kind: invoiceDocs.kind }).from(invoiceDocs).where(and(docOnOrder(soId), ne(invoiceDocs.salesOrderId, soId), eq(invoiceDocs.status, "DRAFT")));
}

async function heldProblem(tx: Tx | DB, soId: string): Promise<string | null> {
  const held = await draftsHoldingLinesOf(tx, soId);
  return held.length ? "A draft invoice made on another sales order of the same PO has lines from this order. Please take those lines out of that draft first." : null;
}

const docsMessage = (docs: { number: string | null; kind: string }[]) => `These documents have been raised on this sales order: ${docs.map((d) => d.number ?? d.kind).join(", ")}. Please cancel them first.`;

/** Asks to cancel a confirmed sales order. Level 3, Level 4 and Level 11 may ask; the first approver and the AGM and MD decide. Nothing changes until it is approved. */
export async function askCancelSalesOrder(db: DB, id: string, userId: string, reason: string): Promise<{ requestId: string }> {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const so = await lockSo(tx, id);
    if (so.status === "CANCELLED") throw new UserFacingError("This sales order is already cancelled.");
    if (so.status === "DRAFT") throw new UserFacingError("A draft is discarded, not cancelled.");
    const docs = await raisedDocsOf(tx, id);
    if (docs.length) throw new UserFacingError(docsMessage(docs));
    const held = await heldProblem(tx, id);
    if (held) throw new UserFacingError(held);
    const [c] = await tx.select({ n: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, so.companyId));
    const req = await raiseCancelRequest(tx, {
      subjectKind: SO_CANCEL_SUBJECT,
      subjectId: so.id,
      subjectLabel: `Sales order ${so.number}`,
      link: `/invoicing/sales-orders/${so.id}`,
      deptCode: so.deptCode,
      summary: `Cancel sales order ${so.number}${c ? ` (${c.n})` : ""}`,
      reason: why.reason,
      requestedBy: userId,
    });
    await tx.update(salesOrders).set({ cancelRequestId: req.id, updatedAt: new Date() }).where(eq(salesOrders.id, id));
    await invLog(tx, { type: SO_ENTITY, id }, "cancel asked", withReason(`${await personName(tx, userId)} asked to cancel sales order ${so.number}. It waits for approval.`, why.reason));
    return { requestId: req.id };
  });
}

/** Just before the last approval: nothing may have been raised on the order since it was asked. */
export async function soCancelBeforeFinal(tx: Tx, subjectId: string | null): Promise<void> {
  if (!subjectId) return;
  const docs = await raisedDocsOf(tx, subjectId);
  if (docs.length) throw new UserFacingError(docsMessage(docs));
  const held = await heldProblem(tx, subjectId);
  if (held) throw new UserFacingError(held);
}

/** The approval was given: the order is cancelled, with the reason it was asked for; any draft invoice made on it is dropped. */
export async function applySalesOrderCancel(tx: Tx, id: string, reason: string, requestedBy: string): Promise<void> {
  const so = await lockSo(tx, id);
  if (so.status === "CANCELLED") return;
  await tx.delete(invoiceDocs).where(and(eq(invoiceDocs.salesOrderId, id), eq(invoiceDocs.status, "DRAFT")));
  await tx.update(salesOrders).set({ status: "CANCELLED", cancelReason: reason, cancelledAt: new Date(), cancelRequestId: null, updatedAt: new Date() }).where(eq(salesOrders.id, id));
  await invLog(tx, { type: SO_ENTITY, id }, "cancelled", withReason(`Sales order ${so.number} was cancelled (approved; asked by ${await personName(tx, requestedBy)}). The number stays on record.`, reason));
  await syncStepsOfSalesOrder(tx, id);
}

export async function salesOrderCancelRefused(tx: Tx, id: string, why: "rejected" | "withdrawn"): Promise<void> {
  const [so] = await tx.select().from(salesOrders).where(eq(salesOrders.id, id));
  if (!so) return;
  await tx.update(salesOrders).set({ cancelRequestId: null, updatedAt: new Date() }).where(eq(salesOrders.id, id));
  await reportActivity(tx, { area: "Invoicing", action: "cancel refused", summary: why === "rejected" ? `The request to cancel sales order ${so.number} was not approved. The order carries on.` : `The request to cancel sales order ${so.number} was withdrawn.`, entityType: SO_ENTITY, entityId: id });
}
