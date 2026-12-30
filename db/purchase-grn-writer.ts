/**
 * Goods receipt (Module 8, part F). Store records what arrived against an approved purchase order: the quantities received, accepted and
 * rejected, the vendor's challan or invoice, and the inspection. Accepting a receipt puts the accepted goods into Inventory with the
 * existing "stock received" mechanism, once. A short or partial delivery leaves the order open until everything is accepted or the order is
 * closed with a reason. An emergency receipt (no order) is allowed up to the limit in Settings and is accepted when approved (row 11).
 * A receipt is never deleted: an accepted one is reversed only through a stock adjustment that is approved first (row 10). Free of
 * Next.js imports.
 */
import Decimal from "decimal.js";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { formatINR } from "@/lib/pricing";
import { cleanGrnInput, emergencyRule, FULLY_RECEIVED, fullyReceived, grnEditable, grnValuePaise, readyToAccept, remainingQty, type GrnInput, type GrnLineValues, type GrnValues } from "@/lib/purchase/grn";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { raiseFlow } from "./flow-writer";
import { syncStepsOfPurchaseOrder } from "./project-auto-steps";
import { checkPurchaseFiles, GRN_ENTITY, GRN_REVERSAL_SUBJECT, GRN_SUBJECT, nameOf, needReason, ORDER_ENTITY, plain, purLog } from "./purchase-common";
import { noticeFailedInspection, noticeGrnAccepted } from "./purchase-event-notices";
import { takeNumber } from "./purchase-numbers";
import { acceptedByLine, lockOrder, openAmendment } from "./purchase-order-writer";
import { linkSuppliersByName, vendorReceiptProblem } from "./purchase-vendor-writer";
import { UserFacingError } from "./quote-writer";
import { departments, flowSteps, invAdjustReasons, invDocuments, invItems, invMovements, invSuppliers, invUnits, settings, vendors, type FlowRequest } from "./schema";
import { purGrnLines, purGrns, purOrderLines, purOrders, purVendorProfiles, type PurGrn, type PurOrder } from "./schema-purchase";
import { adjustStock, receiveStock } from "./stock-writer";

const link = (id: string) => `/purchase/grn/${id}`;
const NOT_FOUND = "This goods receipt could not be found.";
const money = (p: number) => formatINR(p);
const FILE_NOT_FOUND = "A file could not be found. Please upload it again.";
/** The reason Inventory shows for the stock adjustment that takes a reversed receipt's goods out. */
export const REVERSAL_REASON_NAME = "Goods receipt reversed";

export async function lockGrn(tx: Tx, id: string): Promise<PurGrn> {
  const [g] = await tx.select().from(purGrns).where(eq(purGrns.id, id)).for("update");
  if (!g) throw new UserFacingError(NOT_FOUND);
  return g;
}

/** The department and kind of a receipt, so an action can check the person's right first; undefined when there is no such receipt. */
export async function grnInfo(db: DB | Tx, id: string): Promise<{ deptCode: string; emergency: boolean } | undefined> {
  const [g] = await db.select({ deptCode: purGrns.deptCode, emergency: purGrns.emergency }).from(purGrns).where(eq(purGrns.id, id));
  return g;
}

/** The emergency limit in whole paise (Settings > Purchase shows it in rupees). */
export async function emergencyLimitPaise(db: DB | Tx): Promise<number> {
  const [s] = await db.select({ r: settings.emergencyReceiptLimit }).from(settings).where(eq(settings.id, 1));
  return (s?.r ?? 5000) * 100;
}

/** Inventory's supplier of the same company as the vendor: the linked one, one of the same name, or a new one (so stock has a supplier). */
async function supplierFor(tx: Tx, vendorId: string): Promise<string> {
  const find = async () => (await tx.select({ id: invSuppliers.id }).from(invSuppliers).where(eq(invSuppliers.vendorId, vendorId)).orderBy(asc(invSuppliers.createdAt)).limit(1))[0];
  const linked = await find();
  if (linked) return linked.id;
  const [v] = await tx.select().from(vendors).where(eq(vendors.id, vendorId));
  if (!v) throw new UserFacingError("The vendor could not be found.");
  if ((await linkSuppliersByName(tx, vendorId, v.name)) > 0) {
    const again = await find();
    if (again) return again.id;
  }
  const [prof] = await tx.select().from(purVendorProfiles).where(eq(purVendorProfiles.vendorId, vendorId));
  const [made] = await tx
    .insert(invSuppliers)
    .values({ name: v.name, contactName: prof?.contactPerson ?? null, phone: v.phone, email: v.email, gstin: prof?.gstin ?? null, address: v.address, vendorId })
    .returning({ id: invSuppliers.id });
  return made.id;
}

interface ItemInfo {
  id: string;
  name: string;
  unit: string;
  trackBatches: boolean;
}
async function itemsOf(tx: DB | Tx, ids: (string | null)[]): Promise<Map<string, ItemInfo>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  const rows = await tx.select({ id: invItems.id, name: invItems.name, unit: invUnits.name, trackBatches: invItems.trackBatches }).from(invItems).innerJoin(invUnits, eq(invUnits.id, invItems.unitId)).where(inArray(invItems.id, want));
  if (rows.length !== want.length) throw new UserFacingError("An item could not be found in the item list. Please choose it again.");
  return new Map(rows.map((r) => [r.id, r]));
}

/** The lines of a receipt against an order: each one is an order line (once), what it is and its rate come from the order, and what is accepted cannot pass what is still to come. */
async function orderLinesFor(tx: Tx, o: PurOrder, v: GrnValues): Promise<GrnLineValues[]> {
  const ol = await tx.select().from(purOrderLines).where(eq(purOrderLines.orderId, o.id));
  const byId = new Map(ol.map((l) => [l.id, l]));
  const got = await acceptedByLine(tx, o.id);
  const seen = new Map<string, number>();
  return v.lines.map((l, i) => {
    const n = i + 1;
    const line = l.orderLineId ? byId.get(l.orderLineId) : undefined;
    if (!line) throw new UserFacingError(`Line ${n} is not a line of this order.`);
    if (seen.has(line.id)) throw new UserFacingError(`Line ${seen.get(line.id)} and line ${n} are against the same line of the order. Put them together on one line.`);
    seen.set(line.id, n);
    const left = remainingQty(String(line.quantity), (got.get(line.id) ?? new Decimal(0)).toFixed());
    if (new Decimal(l.acceptedQty).gt(left)) {
      throw new UserFacingError(`Line ${n} (${line.description}): ${Number(l.acceptedQty)} is more than is still to come (${Number(left)} of ${Number(line.quantity)} ordered). Write the extra as rejected, or ask Purchase to change the order.`);
    }
    return { ...l, itemId: line.itemId, description: line.description, unit: line.unit, rate: String(line.rate) };
  });
}

/** The lines of an emergency receipt: each is an item from the item list with a rate (it goes into stock). */
async function emergencyLinesFor(tx: Tx, v: GrnValues): Promise<GrnLineValues[]> {
  const items = await itemsOf(tx, v.lines.map((l) => l.itemId));
  return v.lines.map((l, i) => {
    const n = i + 1;
    const item = l.itemId ? items.get(l.itemId) : undefined;
    if (!item) throw new UserFacingError(`Please choose the item on line ${n} from the item list. An emergency receipt goes into stock.`);
    if (!(Number(l.rate) > 0)) throw new UserFacingError(`Please write the rate on line ${n}, so the value can be checked against the limit.`);
    return { ...l, orderLineId: null, description: l.description || item.name, unit: l.unit || item.unit };
  });
}

/** Everything a receipt needs that depends on the database: the order or the vendor and department, the lines, the files, the emergency limit. */
async function resolve(tx: Tx, v0: GrnValues, kind: { orderId: string | null }): Promise<{ v: GrnValues; lines: GrnLineValues[]; order: PurOrder | null }> {
  if (!v0.lines.length) throw new UserFacingError("Please write the quantity received on at least one line.");
  await checkPurchaseFiles(tx, [v0.challanFileId, v0.inspectionFileId].filter((x): x is string => !!x), FILE_NOT_FOUND);
  if (kind.orderId) {
    const o = await lockOrder(tx, kind.orderId);
    if (o.status !== "APPROVED") throw new UserFacingError(o.status === "CLOSED" ? "This order is closed, so goods cannot be received against it." : "Goods are received against an approved order. This one is not approved.");
    const v = { ...v0, orderId: o.id, vendorId: o.vendorId, deptCode: o.deptCode };
    return { v, lines: await orderLinesFor(tx, o, v), order: o };
  }
  // An emergency receipt is made out to a vendor that is active and registered (approved), the same standard as an order.
  const vendorProblem = await vendorReceiptProblem(tx, v0.vendorId);
  if (vendorProblem) throw new UserFacingError(vendorProblem);
  const [dept] = await tx.select({ code: departments.code }).from(departments).where(eq(departments.code, v0.deptCode));
  if (!dept) throw new UserFacingError("The department could not be found.");
  const lines = await emergencyLinesFor(tx, v0);
  const rule = emergencyRule(grnValuePaise(lines), await emergencyLimitPaise(tx), money);
  if (rule) throw new UserFacingError(rule);
  return { v: { ...v0, orderId: null }, lines, order: null };
}

const lineRows = (grnId: string, lines: GrnLineValues[]) =>
  lines.map((l, i) => ({
    grnId, lineNo: i + 1, orderLineId: l.orderLineId, itemId: l.itemId, description: l.description, unit: l.unit, receivedQty: l.receivedQty, acceptedQty: l.acceptedQty, rejectedQty: l.rejectedQty,
    rate: l.rate, batchNo: l.batchNo, expiryDate: l.expiryDate,
  }));

const headerOf = (v: GrnValues, lines: GrnLineValues[]) => ({
  vendorId: v.vendorId, deptCode: v.deptCode, receivedOn: v.receivedOn, challanNo: v.challanNo, challanDate: v.challanDate, billNo: v.billNo, billDate: v.billDate, challanFileId: v.challanFileId,
  inspectionResult: v.inspectionResult, inspectionRemark: v.inspectionRemark, inspectionFileId: v.inspectionFileId, note: v.note, totalPaise: grnValuePaise(lines),
});

/** A failed or partly failed inspection is told to the Purchase desk and the head of the department (once for each result of a receipt). */
async function tellInspection(tx: Tx, grnId: string, grnNo: string, v: GrnValues) {
  if (v.inspectionResult !== "FAILED" && v.inspectionResult !== "PARTLY") return;
  await noticeFailedInspection(tx, { grnId, grnNo, deptCode: v.deptCode, vendorId: v.vendorId, result: v.inspectionResult, remark: v.inspectionRemark });
}

/** Starts a receipt (a draft): against an approved order, or an emergency receipt when no order is given. */
export async function createGrn(db: DB, raw: Partial<GrnInput>, userId: string): Promise<{ id: string; grnNo: string }> {
  const today = todayInIndia();
  const v0 = plain(() => cleanGrnInput(raw, today));
  return db.transaction(async (tx) => {
    const { v, lines, order } = await resolve(tx, v0, { orderId: v0.orderId });
    const grnNo = await takeNumber(tx, "GRN", v.deptCode, today);
    const by = await nameOf(tx, userId);
    const [made] = await tx
      .insert(purGrns)
      .values({ ...headerOf(v, lines), grnNo, orderId: order?.id ?? null, emergency: !order, status: "DRAFT", receivedBy: userId, receivedByName: by })
      .returning({ id: purGrns.id });
    if (lines.length) await tx.insert(purGrnLines).values(lineRows(made.id, lines));
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, v.vendorId));
    await tellInspection(tx, made.id, grnNo, v);
    await purLog(tx, { type: GRN_ENTITY, id: made.id }, "created", order ? `${by} started goods receipt ${grnNo} against purchase order ${order.poNo} (${vendor?.name ?? "the vendor"}).` : `${by} started emergency goods receipt ${grnNo} from ${vendor?.name ?? "the vendor"}.`);
    return { id: made.id, grnNo };
  });
}

/** Changes a draft receipt, or one that was not approved (it becomes a draft again). */
export async function saveGrn(db: DB, id: string, raw: Partial<GrnInput>, userId: string): Promise<{ id: string; grnNo: string }> {
  const today = todayInIndia();
  const v0 = plain(() => cleanGrnInput(raw, today));
  return db.transaction(async (tx) => {
    const g = await lockGrn(tx, id);
    if (!grnEditable(g.status)) throw new UserFacingError(g.status === "ASKED" ? "This receipt is waiting for approval, so it cannot be changed now. Withdraw it first (My approvals)." : g.status === "ACCEPTED" || g.status === "REVERSAL_ASKED" ? "This receipt is accepted. Goods that were accepted are taken out only by a reversal." : "This receipt is closed, so it cannot be changed.");
    const { v, lines } = await resolve(tx, { ...v0, orderId: g.orderId }, { orderId: g.orderId });
    await tx.update(purGrns).set({ ...headerOf(v, lines), status: "DRAFT", updatedAt: new Date() }).where(eq(purGrns.id, id));
    await tx.delete(purGrnLines).where(eq(purGrnLines.grnId, id));
    if (lines.length) await tx.insert(purGrnLines).values(lineRows(id, lines));
    await tellInspection(tx, id, g.grnNo, v);
    await purLog(tx, { type: GRN_ENTITY, id }, "changed", `${await nameOf(tx, userId)} changed goods receipt ${g.grnNo}${g.status === "REJECTED" ? " (it is a draft again)" : ""}.`);
    return { id, grnNo: g.grnNo };
  });
}

/** A draft receipt nobody needs is cancelled with a reason (kept, never deleted). */
export async function cancelGrn(db: DB, id: string, reason: string, userId: string): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const g = await lockGrn(tx, id);
    if (!grnEditable(g.status)) throw new UserFacingError(g.status === "ASKED" ? "This receipt is waiting for approval. Withdraw it first (My approvals)." : g.status === "ACCEPTED" || g.status === "REVERSAL_ASKED" ? "An accepted receipt is not cancelled: ask to reverse it, with a reason." : "This receipt is already closed.");
    await tx.update(purGrns).set({ status: "CANCELLED", updatedAt: new Date() }).where(eq(purGrns.id, id));
    await purLog(tx, { type: GRN_ENTITY, id }, "cancelled", `${await nameOf(tx, userId)} cancelled goods receipt ${g.grnNo}.`, why);
  });
}

// ---- Accepting into stock ---------------------------------------------------------------------------------------------------------------

/** The receipt as it is saved, in the shape the checks use. */
async function valuesOf(tx: DB | Tx, g: PurGrn) {
  const lines = await tx.select().from(purGrnLines).where(eq(purGrnLines.grnId, g.id)).orderBy(asc(purGrnLines.lineNo));
  const v: GrnValues = {
    orderId: g.orderId, vendorId: g.vendorId, deptCode: g.deptCode, receivedOn: g.receivedOn, challanNo: g.challanNo, challanDate: g.challanDate, billNo: g.billNo, billDate: g.billDate, challanFileId: g.challanFileId,
    inspectionResult: g.inspectionResult as GrnValues["inspectionResult"], inspectionRemark: g.inspectionRemark, inspectionFileId: g.inspectionFileId, note: g.note,
    lines: lines.map((l) => ({ orderLineId: l.orderLineId, itemId: l.itemId, description: l.description, unit: l.unit, receivedQty: String(l.receivedQty), acceptedQty: String(l.acceptedQty), rejectedQty: String(l.rejectedQty), rate: String(l.rate), batchNo: l.batchNo, expiryDate: l.expiryDate })),
  };
  return { v, rows: lines };
}

/** Checks a receipt is complete and (for an emergency one) within the limit, with the vendor still active and approved. Gives its value in paise. */
async function checkComplete(tx: Tx, g: PurGrn, v: GrnValues): Promise<number> {
  const problem = readyToAccept(v);
  if (problem) throw new UserFacingError(problem);
  const items = await itemsOf(tx, v.lines.map((l) => l.itemId));
  v.lines.forEach((l, i) => {
    const item = l.itemId ? items.get(l.itemId) : undefined;
    if (item?.trackBatches && Number(l.acceptedQty) > 0 && (!l.batchNo || !l.expiryDate)) throw new UserFacingError(`Line ${i + 1} (${l.description}): this item is kept by batch, so please write the batch number and the expiry date.`);
  });
  const value = grnValuePaise(v.lines);
  if (g.emergency) {
    const vendorProblem = await vendorReceiptProblem(tx, g.vendorId);
    if (vendorProblem) throw new UserFacingError(vendorProblem);
    const rule = emergencyRule(value, await emergencyLimitPaise(tx), money);
    if (rule) throw new UserFacingError(rule);
  }
  return value;
}

/** Closes the order when everything ordered has been accepted (a change that waits for approval keeps it open). */
async function closeWhenFull(tx: Tx, orderId: string) {
  const [o] = await tx.select().from(purOrders).where(eq(purOrders.id, orderId));
  if (!o || o.status !== "APPROVED" || (await openAmendment(tx, orderId))) return;
  const lines = await tx.select().from(purOrderLines).where(eq(purOrderLines.orderId, orderId));
  const got = await acceptedByLine(tx, orderId);
  if (!fullyReceived(lines.map((l) => ({ ordered: String(l.quantity), accepted: (got.get(l.id) ?? new Decimal(0)).toFixed() })))) return;
  await tx.update(purOrders).set({ status: "CLOSED", closedReason: FULLY_RECEIVED, closedAt: new Date(), updatedAt: new Date() }).where(eq(purOrders.id, orderId));
  await purLog(tx, { type: ORDER_ENTITY, id: orderId }, "closed", `Purchase order ${o.poNo} has been received in full, so it is closed.`);
}

/** An order that was closed only because it was received in full opens again when a receipt is reversed. */
async function reopenWhenShort(tx: Tx, orderId: string | null) {
  if (!orderId) return;
  const [o] = await tx.select().from(purOrders).where(eq(purOrders.id, orderId));
  if (!o || o.status !== "CLOSED" || o.closedReason !== FULLY_RECEIVED) return;
  await tx.update(purOrders).set({ status: "APPROVED", closedReason: null, closedAt: null, updatedAt: new Date() }).where(eq(purOrders.id, orderId));
  await purLog(tx, { type: ORDER_ENTITY, id: orderId }, "reopened", `Purchase order ${o.poNo} is open again, because a goods receipt was reversed.`);
}

/**
 * Puts the accepted goods into Inventory (one "stock received" record with the vendor's challan or invoice), marks the receipt Accepted and
 * closes the order when it is received in full. Used when Store accepts a receipt against an order and when an emergency receipt is approved.
 */
async function acceptInto(tx: Tx, g: PurGrn, by: string | null) {
  const { v } = await valuesOf(tx, g);
  let order: PurOrder | null = null;
  if (g.orderId) {
    order = await lockOrder(tx, g.orderId);
    if (order.status !== "APPROVED") throw new UserFacingError(order.status === "CLOSED" ? "The order is closed, so these goods cannot be accepted against it." : "The order is not approved, so these goods cannot be accepted against it.");
    await orderLinesFor(tx, order, v); // what is still to come may have changed since the draft was written
  }
  const value = await checkComplete(tx, g, v);
  const stocked = v.lines.filter((l) => l.itemId && Number(l.acceptedQty) > 0);
  let docId: string | null = null;
  let docNo: string | null = null;
  if (stocked.length) {
    const made = await receiveStock(tx, {
      supplierId: await supplierFor(tx, g.vendorId),
      supplierBillNo: g.billNo ?? g.challanNo,
      supplierBillDate: g.billDate ?? g.challanDate,
      note: `Goods receipt ${g.grnNo}${order ? ` against purchase order ${order.poNo}` : " (emergency)"}`,
      docDate: g.receivedOn,
      lines: stocked.map((l) => ({ itemId: l.itemId!, qty: l.acceptedQty, rate: l.rate, batchNo: l.batchNo, expiryDate: l.expiryDate })),
    });
    docId = made.id;
    docNo = made.docNo;
  }
  await tx.update(purGrns).set({ status: "ACCEPTED", acceptedAt: new Date(), invDocumentId: docId, totalPaise: value, updatedAt: new Date() }).where(eq(purGrns.id, g.id));
  const who = by ? await nameOf(tx, by) : "Approvers";
  const skipped = v.lines.filter((l) => !l.itemId && Number(l.acceptedQty) > 0).length;
  await purLog(
    tx,
    { type: GRN_ENTITY, id: g.id },
    "accepted",
    `${who} accepted goods receipt ${g.grnNo}${docNo ? ` into stock (Inventory record ${docNo}, ${money(value)} before tax)` : ": nothing was accepted into stock"}.${skipped ? ` ${skipped} line${skipped === 1 ? " has" : "s have"} no item in the item list, so ${skipped === 1 ? "it was" : "they were"} recorded but not added to stock.` : ""}`,
  );
  // Accounts hear that the goods are in, so the vendor's bill can be checked for payment.
  await noticeGrnAccepted(tx, { grnId: g.id, grnNo: g.grnNo, vendorId: g.vendorId, valuePaise: value, poNo: order?.poNo ?? null });
  if (g.orderId) await closeWhenFull(tx, g.orderId);
  await syncStepsOfPurchaseOrder(tx, g.orderId);
}

/** Store accepts a receipt against an order: the goods go into stock now. */
export async function acceptGrn(db: DB, id: string, userId: string): Promise<{ id: string; docNo: string | null }> {
  return db.transaction(async (tx) => {
    const g = await lockGrn(tx, id);
    if (g.emergency) throw new UserFacingError("An emergency receipt is sent for approval first. It goes into stock when it is approved.");
    if (g.status !== "DRAFT") throw new UserFacingError(g.status === "ACCEPTED" || g.status === "REVERSAL_ASKED" || g.status === "REVERSED" ? "This receipt is already accepted." : "Only a draft receipt is accepted.");
    await acceptInto(tx, g, userId);
    const [after] = await tx.select({ docId: purGrns.invDocumentId }).from(purGrns).where(eq(purGrns.id, id));
    return { id, docNo: after?.docId ? await docNoOf(tx, after.docId) : null };
  });
}

async function docNoOf(tx: DB | Tx, docId: string): Promise<string | null> {
  const [d] = await tx.select({ n: invDocuments.docNo }).from(invDocuments).where(eq(invDocuments.id, docId));
  return d?.n ?? null;
}

// ---- Emergency receipt (row 11) ---------------------------------------------------------------------------------------------------------

/** Sends an emergency receipt for approval (row 11: the head of the department, then Accounts or the AGM). It is accepted into stock when approved. */
export async function askEmergencyGrn(db: DB, id: string, userId: string, reason: string): Promise<{ requestId: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const g = await lockGrn(tx, id);
    if (!g.emergency) throw new UserFacingError("Only an emergency receipt is sent for approval. A receipt against an order is accepted by Store.");
    if (g.status !== "DRAFT") throw new UserFacingError(g.status === "ASKED" ? "This receipt is already waiting for approval." : "Only a draft receipt is sent for approval.");
    const { v } = await valuesOf(tx, g);
    const value = await checkComplete(tx, g, v);
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, g.vendorId));
    const req = await raiseFlow(tx, {
      ruleKey: "emergency_goods_receipt",
      subjectKind: GRN_SUBJECT,
      subjectId: id,
      subjectLabel: `Emergency goods receipt ${g.grnNo}`,
      link: link(id),
      deptCode: g.deptCode,
      summary: `Emergency goods receipt ${g.grnNo} from ${vendor?.name ?? "a vendor"}: ${money(value)} before tax`,
      reason: why,
      payload: { kind: "EMERGENCY_GRN", grnNo: g.grnNo, vendorId: g.vendorId, valuePaise: value },
      requestedBy: userId,
    });
    await tx.update(purGrns).set({ status: "ASKED", flowRequestId: req.id, totalPaise: value, updatedAt: new Date() }).where(eq(purGrns.id, id));
    await purLog(tx, { type: GRN_ENTITY, id }, "asked", `${await nameOf(tx, userId)} sent emergency goods receipt ${g.grnNo} (${money(value)} before tax) for approval.`, why);
    return { requestId: req.id };
  });
}

/** Called just before the last approval of an emergency receipt: it must still be complete and within the limit. */
export async function beforeGrnApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const [g] = await tx.select().from(purGrns).where(eq(purGrns.id, req.subjectId));
  if (!g || g.status !== "ASKED") return;
  const { v } = await valuesOf(tx, g);
  await checkComplete(tx, g, v);
}

export async function applyGrnApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const g = await lockGrn(tx, req.subjectId);
  if (g.status !== "ASKED") return;
  await acceptInto(tx, g, g.receivedBy);
}

export async function grnEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [g] = await tx.select().from(purGrns).where(eq(purGrns.id, req.subjectId));
  if (!g) return;
  const last = await lastDecision(tx, req.id);
  if (g.status === "ASKED") await tx.update(purGrns).set({ status: why === "rejected" ? "REJECTED" : "DRAFT", updatedAt: new Date() }).where(eq(purGrns.id, g.id));
  await purLog(tx, { type: GRN_ENTITY, id: g.id }, why === "rejected" ? "rejected" : "withdrawn", `Emergency goods receipt ${g.grnNo} was ${why}. ${why === "rejected" ? "Nothing went into stock. It can be changed and sent again." : "It is a draft again."}`, last?.reason);
}

async function lastDecision(tx: Tx, requestId: string) {
  const [s] = await tx.select().from(flowSteps).where(and(eq(flowSteps.requestId, requestId), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"]))).orderBy(desc(flowSteps.id)).limit(1);
  return s ?? null;
}

// ---- Reversal (row 10: a stock adjustment) -----------------------------------------------------------------------------------------------

/**
 * Asks to reverse an accepted receipt (row 10, stock adjustment: Store asks, the head of the department then the AGM approve). A receipt is
 * never deleted: when approved, a stock adjustment takes the goods out again and the receipt is marked Reversed.
 */
export async function askReversal(db: DB, id: string, reason: string, userId: string): Promise<{ requestId: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const g = await lockGrn(tx, id);
    if (g.status === "REVERSAL_ASKED") throw new UserFacingError("A reversal of this receipt is already waiting for approval.");
    if (g.status === "REVERSED") throw new UserFacingError("This receipt has already been reversed.");
    if (g.status !== "ACCEPTED") throw new UserFacingError("Only an accepted receipt is reversed. A draft is cancelled instead.");
    if (!g.invDocumentId) throw new UserFacingError("Nothing from this receipt went into stock, so there is nothing to reverse.");
    const req = await raiseFlow(tx, {
      ruleKey: "stock_adjustment",
      subjectKind: GRN_REVERSAL_SUBJECT,
      subjectId: id,
      subjectLabel: `Reversal of goods receipt ${g.grnNo}`,
      link: link(id),
      deptCode: g.deptCode,
      summary: `Reverse goods receipt ${g.grnNo} (${money(g.totalPaise)} before tax): the goods are taken out of stock again`,
      reason: why,
      payload: { kind: "GRN_REVERSAL", grnNo: g.grnNo, valuePaise: g.totalPaise },
      requestedBy: userId,
    });
    await tx.update(purGrns).set({ status: "REVERSAL_ASKED", reversalFlowRequestId: req.id, reversalReason: why, updatedAt: new Date() }).where(eq(purGrns.id, id));
    await purLog(tx, { type: GRN_ENTITY, id }, "reversal asked", `${await nameOf(tx, userId)} asked to reverse goods receipt ${g.grnNo}.`, why);
    return { requestId: req.id };
  });
}

/** The reason Inventory shows on the adjustment (made the first time it is needed, so no seeded row is touched). */
async function reversalReasonId(tx: Tx): Promise<string> {
  const [found] = await tx.select({ id: invAdjustReasons.id }).from(invAdjustReasons).where(eq(invAdjustReasons.name, REVERSAL_REASON_NAME));
  if (found) return found.id;
  const [made] = await tx.insert(invAdjustReasons).values({ name: REVERSAL_REASON_NAME, sortOrder: 900 }).returning({ id: invAdjustReasons.id });
  return made.id;
}

export async function applyReversalApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const g = await lockGrn(tx, req.subjectId);
  if (g.status !== "REVERSAL_ASKED" || !g.invDocumentId) return;
  const moves = await tx.select().from(invMovements).where(and(eq(invMovements.documentId, g.invDocumentId)));
  const reasonId = await reversalReasonId(tx);
  const last = await lastDecision(tx, req.id);
  let doc: { id: string; docNo: string };
  try {
    doc = await adjustStock(tx, {
      note: `Reversal of goods receipt ${g.grnNo}: ${g.reversalReason ?? last?.reason ?? "reversed"}`,
      lines: moves.filter((m) => Number(m.qtyIn) > 0).map((m) => ({ itemId: m.itemId, direction: "REMOVE" as const, qty: String(m.qtyIn), reasonId, batchId: m.batchId })),
    });
  } catch (e) {
    if (e instanceof UserFacingError) throw new UserFacingError(`${e.message} The receipt cannot be reversed while the goods are not in stock any more.`);
    throw e;
  }
  await tx.update(purGrns).set({ status: "REVERSED", reversalDocumentId: doc.id, updatedAt: new Date() }).where(eq(purGrns.id, g.id));
  await purLog(tx, { type: GRN_ENTITY, id: g.id }, "reversed", `Goods receipt ${g.grnNo} was reversed: the goods were taken out of stock again (Inventory record ${doc.docNo}).`, g.reversalReason ?? last?.reason);
  await reopenWhenShort(tx, g.orderId);
  await syncStepsOfPurchaseOrder(tx, g.orderId);
}

export async function reversalEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [g] = await tx.select().from(purGrns).where(eq(purGrns.id, req.subjectId));
  if (!g) return;
  const last = await lastDecision(tx, req.id);
  if (g.status === "REVERSAL_ASKED") await tx.update(purGrns).set({ status: "ACCEPTED", reversalFlowRequestId: null, reversalReason: null, updatedAt: new Date() }).where(eq(purGrns.id, g.id));
  await purLog(tx, { type: GRN_ENTITY, id: g.id }, why === "rejected" ? "reversal rejected" : "reversal withdrawn", `The reversal of goods receipt ${g.grnNo} was ${why}. The receipt stands and the goods stay in stock.`, last?.reason);
}
