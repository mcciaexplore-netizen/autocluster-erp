/**
 * Purchase orders (Module 8, part E). Purchase makes an order from an approved request (and its approved PCS) to an approved, active
 * vendor; it is sent for approval through the approval table's row 14 (the head of department or Accounts, then the AGM). An approved order
 * changes only through an amendment (row 15) with a reason, and the earlier version is kept. An order is never deleted: it ends Closed
 * (fully received, or closed with a reason) or Cancelled (a draft that is no longer needed). Email to the vendor waits in an outbox until
 * email is connected. Free of Next.js imports.
 */
import Decimal from "decimal.js";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { formatINR } from "@/lib/pricing";
import { cleanOrderInput, describeChanges, orderEditable, orderTotals, pcsRule, readyToAsk, type OrderInput, type OrderSnapshot, type OrderValues } from "@/lib/purchase/orders";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { raiseFlow } from "./flow-writer";
import { syncStepsOfPurchaseOrder } from "./project-auto-steps";
import { getPurSettings, nameOf, needReason, ORDER_ENTITY, ORDER_SUBJECT, plain, purLog, REQUEST_ENTITY } from "./purchase-common";
import { takeNumber } from "./purchase-numbers";
import { lockRequest } from "./purchase-request-writer";
import { applicableContract } from "./purchase-contract-writer";
import { vendorOrderProblem } from "./purchase-vendor-writer";
import { UserFacingError } from "./quote-writer";
import { flowRequests, flowSteps, invItems, invUnits, vendors, type FlowRequest } from "./schema";
import { purGrnLines, purGrns, purOrderAmendments, purOrderLines, purOrderVersions, purOrders, purOutbox, purPcs, purQuotes, purRequests, type PurOrder } from "./schema-purchase";

export const AMENDMENT_SUBJECT = "purchase_order_amendment";
const link = (id: string) => `/purchase/orders/${id}`;
const NOT_FOUND = "This purchase order could not be found.";
const money = (p: number) => formatINR(p);

export async function lockOrder(tx: Tx, id: string): Promise<PurOrder> {
  const [o] = await tx.select().from(purOrders).where(eq(purOrders.id, id)).for("update");
  if (!o) throw new UserFacingError(NOT_FOUND);
  return o;
}

/** The department of an order, so an action can check the person's scope first; undefined when there is no such order. */
export async function orderDept(db: DB | Tx, id: string): Promise<string | undefined> {
  const [o] = await db.select({ d: purOrders.deptCode }).from(purOrders).where(eq(purOrders.id, id));
  return o?.d;
}

/** What has been accepted into stock against each order line (receipts that stand), for the rules about changing quantities. */
export async function acceptedByLine(db: DB | Tx, orderId: string): Promise<Map<string, Decimal>> {
  const rows = await db
    .select({ lineId: purGrnLines.orderLineId, qty: sql<string>`sum(${purGrnLines.acceptedQty})` })
    .from(purGrnLines)
    .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
    .where(and(eq(purGrns.orderId, orderId), inArray(purGrns.status, ["ACCEPTED", "REVERSAL_ASKED"])))
    .groupBy(purGrnLines.orderLineId);
  return new Map(rows.filter((r) => r.lineId).map((r) => [r.lineId as string, new Decimal(r.qty ?? 0)]));
}

/** Items on the lines must exist; the item's name and unit fill what was left empty. */
async function fillItems(tx: DB | Tx, lines: OrderValues["lines"]): Promise<OrderValues["lines"]> {
  const ids = [...new Set(lines.map((l) => l.itemId).filter((x): x is string => !!x))];
  const found = ids.length ? await tx.select({ id: invItems.id, name: invItems.name, unit: invUnits.name }).from(invItems).innerJoin(invUnits, eq(invUnits.id, invItems.unitId)).where(inArray(invItems.id, ids)) : [];
  if (found.length !== ids.length) throw new UserFacingError("An item could not be found in the item list. Please choose it again, or type what is ordered.");
  const byId = new Map(found.map((f) => [f.id, f]));
  return lines.map((l) => {
    const item = l.itemId ? byId.get(l.itemId) : undefined;
    return { ...l, description: l.description || item?.name || "", unit: l.unit || (item?.unit ?? "") };
  });
}

/** An approved PCS fixes the vendor (the chosen supplier). Null when the order may go to this vendor. */
async function pcsVendorProblem(tx: DB | Tx, requestId: string, vendorId: string): Promise<{ problem: string | null; approvedPcsId: string | null }> {
  const [pcs] = await tx.select().from(purPcs).where(eq(purPcs.requestId, requestId));
  if (!pcs) return { problem: null, approvedPcsId: null };
  if (pcs.status !== "APPROVED") return { problem: "This request has a PCS that is not approved yet. Finish and approve the PCS first (Quotations and PCS).", approvedPcsId: null };
  const [chosen] = pcs.chosenQuoteId ? await tx.select({ vendorId: purQuotes.vendorId }).from(purQuotes).where(eq(purQuotes.id, pcs.chosenQuoteId)) : [];
  if (chosen && chosen.vendorId !== vendorId) {
    const [v] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, chosen.vendorId));
    return { problem: `The approved PCS ${pcs.pcsNo} chose ${v?.name ?? "another supplier"}, so the order goes to them.`, approvedPcsId: pcs.id };
  }
  return { problem: null, approvedPcsId: pcs.id };
}

function checkDates(v: OrderValues, before: { deliveryDate: string | null; lines: Map<string, string | null> } | null) {
  const today = todayInIndia();
  if (v.deliveryDate && v.deliveryDate < today && v.deliveryDate !== before?.deliveryDate) throw new UserFacingError("The delivery date is in the past. Please choose today or a later day.");
  v.lines.forEach((l, i) => {
    if (l.deliveryDate && l.deliveryDate < today && !(l.id && before?.lines.get(l.id) === l.deliveryDate) && l.deliveryDate !== before?.deliveryDate) {
      throw new UserFacingError(`The delivery date on line ${i + 1} is in the past. Please choose today or a later day.`);
    }
  });
}

const lineRows = (orderId: string, lines: OrderValues["lines"]) =>
  lines.map((l, i) => ({ orderId, lineNo: i + 1, itemId: l.itemId, description: l.description, quantity: l.quantity, unit: l.unit, rate: l.rate, taxPct: l.taxPct, deliveryDate: l.deliveryDate }));

/** Makes an order (a draft) from an approved request. The vendor must be approved and active; an approved PCS fixes the vendor. */
export async function createOrder(db: DB, requestId: string, raw: Partial<OrderInput>, userId: string): Promise<{ id: string; poNo: string }> {
  const v0 = plain(() => cleanOrderInput(raw));
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, requestId);
    if (r.status !== "APPROVED" && r.status !== "CONVERTED") throw new UserFacingError("An order is made only from an approved request. This one is not approved yet.");
    const problem = await vendorOrderProblem(tx, v0.vendorId);
    if (problem) throw new UserFacingError(problem);
    const pcs = await pcsVendorProblem(tx, requestId, v0.vendorId);
    if (pcs.problem) throw new UserFacingError(pcs.problem);
    const lines = await fillItems(tx, v0.lines);
    const v = { ...v0, lines };
    checkDates(v, null);
    const poNo = await takeNumber(tx, "PO", r.deptCode, todayInIndia());
    const by = await nameOf(tx, userId);
    // A fixed-rate contract with this vendor that covers today: the order is placed under it and needs no new quotation or PCS.
    const contract = await applicableContract(tx, v.vendorId, r.deptCode, todayInIndia());
    const [made] = await tx
      .insert(purOrders)
      .values({
        poNo, requestId, pcsId: pcs.approvedPcsId, vendorId: v.vendorId, deptCode: r.deptCode, status: "DRAFT", deliveryDate: v.deliveryDate, paymentTerms: v.paymentTerms,
        deliveryTerms: v.deliveryTerms, notes: v.notes, totalPaise: orderTotals(lines).totalPaise, contractId: contract?.id ?? null, createdBy: userId, createdByName: by,
      })
      .returning({ id: purOrders.id });
    if (lines.length) await tx.insert(purOrderLines).values(lineRows(made.id, lines));
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, v.vendorId));
    await purLog(tx, { type: ORDER_ENTITY, id: made.id }, "created", `${by} made purchase order ${poNo} to ${vendor?.name ?? "the vendor"} for ${r.requestNo}: ${r.title}${contract ? `, under the fixed-rate contract "${contract.title}"` : ""}.`);
    return { id: made.id, poNo };
  });
}

/** Changes a draft or a rejected order (it becomes a draft again). An approved order changes only through an amendment. */
export async function saveOrder(db: DB, id: string, raw: Partial<OrderInput>, userId: string): Promise<{ id: string; poNo: string }> {
  const v0 = plain(() => cleanOrderInput(raw));
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, id);
    if (!orderEditable(o.status)) {
      throw new UserFacingError(o.status === "ASKED" ? "This order is waiting for approval, so it cannot be changed now. Withdraw it first (My approvals)." : o.status === "APPROVED" ? "This order is approved. To change it, ask for an amendment." : "This order is closed, so it cannot be changed.");
    }
    const problem = await vendorOrderProblem(tx, v0.vendorId);
    if (problem) throw new UserFacingError(problem);
    if (o.requestId) {
      const pcs = await pcsVendorProblem(tx, o.requestId, v0.vendorId);
      if (pcs.problem) throw new UserFacingError(pcs.problem);
    }
    const lines = await fillItems(tx, v0.lines);
    const v = { ...v0, lines };
    const old = await tx.select().from(purOrderLines).where(eq(purOrderLines.orderId, id));
    checkDates(v, { deliveryDate: o.deliveryDate, lines: new Map(old.map((l) => [l.id, l.deliveryDate])) });
    const contract = await applicableContract(tx, v.vendorId, o.deptCode, todayInIndia());
    await tx.update(purOrders).set({ vendorId: v.vendorId, deliveryDate: v.deliveryDate, paymentTerms: v.paymentTerms, deliveryTerms: v.deliveryTerms, notes: v.notes, totalPaise: orderTotals(lines).totalPaise, contractId: contract?.id ?? null, status: "DRAFT", updatedAt: new Date() }).where(eq(purOrders.id, id));
    await tx.delete(purOrderLines).where(eq(purOrderLines.orderId, id));
    if (lines.length) await tx.insert(purOrderLines).values(lineRows(id, lines));
    await purLog(tx, { type: ORDER_ENTITY, id }, "changed", `${await nameOf(tx, userId)} changed purchase order ${o.poNo}${o.status === "REJECTED" ? " (it is a draft again)" : ""}.`);
    return { id, poNo: o.poNo };
  });
}

/** Sends the order for approval (row 14: the head of the department or Accounts, then the AGM). */
export async function askOrder(db: DB, id: string, userId: string, reason: string): Promise<{ requestId: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, id);
    if (o.status !== "DRAFT") throw new UserFacingError(o.status === "ASKED" ? "This order is already waiting for approval." : "Only a draft order is sent for approval.");
    const lines = await tx.select().from(purOrderLines).where(eq(purOrderLines.orderId, id)).orderBy(asc(purOrderLines.lineNo));
    const values = { lines: lines.map((l) => ({ ...l, deliveryDate: l.deliveryDate })) };
    const problem = readyToAsk(values);
    if (problem) throw new UserFacingError(problem);
    const vendorProblem = await vendorOrderProblem(tx, o.vendorId);
    if (vendorProblem) throw new UserFacingError(vendorProblem);
    let approvedPcs = false;
    if (o.requestId) {
      const pcs = await pcsVendorProblem(tx, o.requestId, o.vendorId);
      if (pcs.problem) throw new UserFacingError(pcs.problem);
      approvedPcs = !!pcs.approvedPcsId;
    }
    // A fixed-rate contract that still covers this vendor, department and day stands in for a new quotation and an approved PCS.
    const contract = await applicableContract(tx, o.vendorId, o.deptCode, todayInIndia());
    if (contract) approvedPcs = true;
    if ((contract?.id ?? null) !== o.contractId) await tx.update(purOrders).set({ contractId: contract?.id ?? null }).where(eq(purOrders.id, id));
    const settings = await getPurSettings(tx);
    const totals = orderTotals(lines);
    const rule = pcsRule(totals.totalPaise, settings.pcsRequiredAbovePaise, approvedPcs, money);
    if (rule) throw new UserFacingError(rule);
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, o.vendorId));
    const req = await raiseFlow(tx, {
      ruleKey: "po_and_spend_plan",
      subjectKind: ORDER_SUBJECT,
      subjectId: id,
      subjectLabel: `Purchase order ${o.poNo}`,
      link: link(id),
      deptCode: o.deptCode,
      summary: `Purchase order ${o.poNo} to ${vendor?.name ?? "the vendor"}: ${money(totals.totalPaise)}`,
      reason: why,
      payload: { kind: "ORDER", poNo: o.poNo, vendorId: o.vendorId, totalPaise: totals.totalPaise },
      requestedBy: userId,
    });
    await tx.update(purOrders).set({ status: "ASKED", flowRequestId: req.id, totalPaise: totals.totalPaise, updatedAt: new Date() }).where(eq(purOrders.id, id));
    await purLog(tx, { type: ORDER_ENTITY, id }, "asked", `${await nameOf(tx, userId)} sent purchase order ${o.poNo} (${money(totals.totalPaise)}) for approval.`, why);
    return { requestId: req.id };
  });
}

/** A draft or rejected order that is no longer needed is cancelled with a reason (kept, never deleted). */
export async function cancelOrder(db: DB, id: string, reason: string, userId: string): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const o = await lockOrder(tx, id);
    if (!orderEditable(o.status)) throw new UserFacingError(o.status === "ASKED" ? "This order is waiting for approval. Withdraw it first (My approvals)." : o.status === "APPROVED" ? "An approved order is closed with a reason, not cancelled." : "This order is already closed.");
    await tx.update(purOrders).set({ status: "CANCELLED", closedReason: why, closedAt: new Date(), updatedAt: new Date() }).where(eq(purOrders.id, id));
    await purLog(tx, { type: ORDER_ENTITY, id }, "cancelled", `${await nameOf(tx, userId)} cancelled purchase order ${o.poNo}.`, why);
    await syncStepsOfPurchaseOrder(tx, id);
  });
}

/** An approved order that will not be received in full (or at all) is closed with a reason. Nothing is deleted. */
export async function closeOrder(db: DB, id: string, reason: string, userId: string): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const o = await lockOrder(tx, id);
    if (o.status !== "APPROVED") throw new UserFacingError(o.status === "CLOSED" || o.status === "CANCELLED" ? "This order is already closed." : "Only an approved order is closed with a reason. A draft is cancelled instead.");
    const [open] = await tx.select({ id: purOrderAmendments.id }).from(purOrderAmendments).where(and(eq(purOrderAmendments.orderId, id), eq(purOrderAmendments.status, "ASKED")));
    if (open) throw new UserFacingError("A change to this order is waiting for approval. Withdraw it first (My approvals).");
    const [receipt] = await tx.select({ id: purGrns.id }).from(purGrns).where(and(eq(purGrns.orderId, id), inArray(purGrns.status, ["DRAFT", "ASKED", "REVERSAL_ASKED"]))).limit(1);
    if (receipt) throw new UserFacingError("A goods receipt of this order is not finished yet. Finish or remove it first.");
    await tx.update(purOrders).set({ status: "CLOSED", closedReason: why, closedAt: new Date(), updatedAt: new Date() }).where(eq(purOrders.id, id));
    await purLog(tx, { type: ORDER_ENTITY, id }, "closed", `${await nameOf(tx, userId)} closed purchase order ${o.poNo}.`, why);
    await syncStepsOfPurchaseOrder(tx, id);
  });
}

// ---- The answer to the approval (row 14) -------------------------------------------------------------------------------------------------

async function lastDecision(tx: Tx, requestId: string) {
  const [s] = await tx.select().from(flowSteps).where(and(eq(flowSteps.requestId, requestId), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"]))).orderBy(desc(flowSteps.id)).limit(1);
  return s ?? null;
}

/** Called just before the last approval: the vendor must still be approved and active. Throws a plain message to stop the approval. */
export async function beforeOrderApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const [o] = await tx.select().from(purOrders).where(eq(purOrders.id, req.subjectId));
  if (!o) return;
  const problem = await vendorOrderProblem(tx, o.vendorId);
  if (problem) throw new UserFacingError(`${problem} The order cannot be approved until that is put right.`);
}

export async function applyOrderApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const o = await lockOrder(tx, req.subjectId);
  await tx.update(purOrders).set({ status: "APPROVED", approvedAt: new Date(), updatedAt: new Date() }).where(eq(purOrders.id, o.id));
  const last = await lastDecision(tx, req.id);
  await purLog(tx, { type: ORDER_ENTITY, id: o.id }, "approved", `Purchase order ${o.poNo} was approved.`, last?.reason);
  if (o.requestId) {
    const [r] = await tx.update(purRequests).set({ status: "CONVERTED", updatedAt: new Date() }).where(and(eq(purRequests.id, o.requestId), eq(purRequests.status, "APPROVED"))).returning({ no: purRequests.requestNo });
    if (r) await purLog(tx, { type: REQUEST_ENTITY, id: o.requestId }, "converted", `An order was made from ${r.no}: purchase order ${o.poNo}.`);
  }
  await syncStepsOfPurchaseOrder(tx, o.id);
}

export async function orderEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [o] = await tx.select().from(purOrders).where(eq(purOrders.id, req.subjectId));
  if (!o) return;
  const last = await lastDecision(tx, req.id);
  if (o.status === "ASKED") await tx.update(purOrders).set({ status: why === "rejected" ? "REJECTED" : "DRAFT", updatedAt: new Date() }).where(eq(purOrders.id, o.id));
  await purLog(tx, { type: ORDER_ENTITY, id: o.id }, why === "rejected" ? "rejected" : "withdrawn", `Purchase order ${o.poNo} was ${why}. ${why === "rejected" ? "It can be changed and sent again." : "It is a draft again."}`, last?.reason);
}

export async function openOrderFlow(db: DB | Tx, orderId: string) {
  const [r] = await db
    .select({ id: flowRequests.id })
    .from(flowRequests)
    .where(and(eq(flowRequests.subjectKind, ORDER_SUBJECT), eq(flowRequests.subjectId, orderId), eq(flowRequests.status, "WAITING")))
    .orderBy(desc(flowRequests.requestedAt))
    .limit(1);
  return r ?? null;
}

// ---- Amendments (row 15) ----------------------------------------------------------------------------------------------------------------

/** The order as it stands: the header and the lines, in the shape a version keeps. */
export async function snapshotOf(db: DB | Tx, orderId: string): Promise<OrderSnapshot> {
  const [o] = await db.select().from(purOrders).where(eq(purOrders.id, orderId));
  if (!o) throw new UserFacingError(NOT_FOUND);
  const lines = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, orderId)).orderBy(asc(purOrderLines.lineNo));
  return {
    vendorId: o.vendorId, deliveryDate: o.deliveryDate, paymentTerms: o.paymentTerms, deliveryTerms: o.deliveryTerms, notes: o.notes, totalPaise: o.totalPaise,
    lines: lines.map((l) => ({ id: l.id, lineNo: l.lineNo, itemId: l.itemId, description: l.description, quantity: String(l.quantity), unit: l.unit, rate: String(l.rate), taxPct: String(l.taxPct), deliveryDate: l.deliveryDate })),
  };
}

export const openAmendment = async (db: DB | Tx, orderId: string) => (await db.select().from(purOrderAmendments).where(and(eq(purOrderAmendments.orderId, orderId), eq(purOrderAmendments.status, "ASKED"))))[0] ?? null;

/** What the proposed lines must respect: nothing already received may be removed, and no quantity may go below what was accepted. */
async function checkAgainstReceipts(tx: DB | Tx, orderId: string, proposed: OrderValues["lines"], current: OrderSnapshot["lines"]) {
  const accepted = await acceptedByLine(tx, orderId);
  const keep = new Set(proposed.map((l) => l.id).filter((x): x is string => !!x));
  for (const l of current) {
    const got = l.id ? (accepted.get(l.id) ?? new Decimal(0)) : new Decimal(0);
    if (got.gt(0) && l.id && !keep.has(l.id)) throw new UserFacingError(`"${l.description}" has goods received against it, so the line cannot be removed.`);
  }
  for (const l of proposed) {
    const got = l.id ? accepted.get(l.id) : undefined;
    if (got && new Decimal(l.quantity).lt(got)) throw new UserFacingError(`"${l.description}": ${got.toFixed()} are already received, so the quantity cannot go below that.`);
  }
}

/**
 * Asks to change an approved order (row 15): the first approval is Accounts, the last the AGM. The change is applied only when approved,
 * and the order as it was stays as the earlier version. Only one change waits at a time.
 */
export async function askAmendment(db: DB, orderId: string, raw: Partial<OrderInput>, reason: string, userId: string): Promise<{ id: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "APPROVED") throw new UserFacingError(o.status === "CLOSED" || o.status === "CANCELLED" ? "This order is closed, so it cannot be changed." : "Only an approved order is changed through an amendment. This one can be edited directly.");
    if (await openAmendment(tx, orderId)) throw new UserFacingError("A change to this order is already waiting for approval. Withdraw it first (My approvals) to ask for another.");
    const v0 = plain(() => cleanOrderInput({ ...raw, vendorId: o.vendorId }));
    const lines = await fillItems(tx, v0.lines);
    const v = { ...v0, lines };
    const before = await snapshotOf(tx, orderId);
    checkDates(v, { deliveryDate: o.deliveryDate, lines: new Map(before.lines.map((l) => [l.id as string, l.deliveryDate])) });
    const problem = readyToAsk(v);
    if (problem) throw new UserFacingError(problem);
    const ids = new Set(before.lines.map((l) => l.id));
    if (v.lines.some((l) => l.id && !ids.has(l.id))) throw new UserFacingError("A line of this order could not be found. Please reload the page and try again.");
    await checkAgainstReceipts(tx, orderId, v.lines, before.lines);
    const after: OrderSnapshot = {
      vendorId: o.vendorId, deliveryDate: v.deliveryDate, paymentTerms: v.paymentTerms, deliveryTerms: v.deliveryTerms, notes: v.notes, totalPaise: orderTotals(lines).totalPaise,
      lines: lines.map((l, i) => ({ id: l.id, lineNo: i + 1, itemId: l.itemId, description: l.description, quantity: l.quantity, unit: l.unit, rate: l.rate, taxPct: l.taxPct, deliveryDate: l.deliveryDate })),
    };
    const changes = describeChanges(before, after, money);
    if (!changes.length) throw new UserFacingError("Nothing was changed. Change something first, then ask.");
    const by = await nameOf(tx, userId);
    const [am] = await tx.insert(purOrderAmendments).values({ orderId, baseVersion: o.version, proposal: after, reason: why, askedBy: userId, askedByName: by }).returning({ id: purOrderAmendments.id });
    const req = await raiseFlow(tx, {
      ruleKey: "po_amendment",
      subjectKind: AMENDMENT_SUBJECT,
      subjectId: am.id,
      subjectLabel: `Change to purchase order ${o.poNo}`,
      link: link(orderId),
      deptCode: o.deptCode,
      summary: `Change to purchase order ${o.poNo}: ${changes.slice(0, 3).join("; ")}${changes.length > 3 ? ` and ${changes.length - 3} more` : ""}`,
      reason: why,
      payload: { kind: "AMENDMENT", poNo: o.poNo, changes },
      requestedBy: userId,
    });
    await tx.update(purOrderAmendments).set({ flowRequestId: req.id }).where(eq(purOrderAmendments.id, am.id));
    await purLog(tx, { type: ORDER_ENTITY, id: orderId }, "amendment asked", `${by} asked to change purchase order ${o.poNo}: ${changes.join("; ")}.`, why);
    return { id: am.id };
  });
}

/** Applies an approved amendment: the order as it was is kept as a version, then the lines and the header change and the version goes up. */
export async function applyAmendmentApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const [am] = await tx.select().from(purOrderAmendments).where(eq(purOrderAmendments.id, req.subjectId)).for("update");
  if (!am || am.status !== "ASKED") return;
  const o = await lockOrder(tx, am.orderId);
  if (o.status !== "APPROVED") throw new UserFacingError("This order is closed now, so the change cannot be applied.");
  if (o.version !== am.baseVersion) throw new UserFacingError("The order changed after this was asked, so the change cannot be applied. Withdraw it and ask again.");
  const proposal = am.proposal as OrderSnapshot;
  const before = await snapshotOf(tx, o.id);
  const proposed = proposal.lines.map((l) => ({ ...l, deliveryDate: l.deliveryDate }));
  await checkAgainstReceipts(tx, o.id, proposed, before.lines);
  await tx.insert(purOrderVersions).values({ orderId: o.id, version: o.version, snapshot: before, reason: am.reason, changedBy: am.askedBy, changedByName: am.askedByName });
  const keep = new Set(proposal.lines.map((l) => l.id).filter((x): x is string => !!x));
  for (const l of before.lines) if (l.id && !keep.has(l.id)) await tx.delete(purOrderLines).where(eq(purOrderLines.id, l.id));
  // Existing lines keep their numbers (receipts refer to them); new lines take the next numbers.
  let next = Math.max(0, ...before.lines.map((l) => l.lineNo));
  for (const l of proposal.lines) {
    const fields = { itemId: l.itemId, description: l.description, quantity: l.quantity, unit: l.unit, rate: l.rate, taxPct: l.taxPct, deliveryDate: l.deliveryDate };
    if (l.id) await tx.update(purOrderLines).set(fields).where(eq(purOrderLines.id, l.id));
    else await tx.insert(purOrderLines).values({ ...fields, orderId: o.id, lineNo: ++next });
  }
  await tx
    .update(purOrders)
    .set({ deliveryDate: proposal.deliveryDate, paymentTerms: proposal.paymentTerms, deliveryTerms: proposal.deliveryTerms, notes: proposal.notes, totalPaise: proposal.totalPaise, version: o.version + 1, updatedAt: new Date() })
    .where(eq(purOrders.id, o.id));
  await tx.update(purOrderAmendments).set({ status: "APPROVED", decidedAt: new Date() }).where(eq(purOrderAmendments.id, am.id));
  const last = await lastDecision(tx, req.id);
  const changes = describeChanges(before, proposal, money);
  await purLog(tx, { type: ORDER_ENTITY, id: o.id }, "amended", `Purchase order ${o.poNo} was changed (now version ${o.version + 1}): ${changes.join("; ")}.`, last?.reason ?? am.reason);
}

export async function amendmentEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [am] = await tx.select().from(purOrderAmendments).where(eq(purOrderAmendments.id, req.subjectId));
  if (!am) return;
  const [o] = await tx.select({ poNo: purOrders.poNo }).from(purOrders).where(eq(purOrders.id, am.orderId));
  const last = await lastDecision(tx, req.id);
  if (am.status === "ASKED") await tx.update(purOrderAmendments).set({ status: why === "rejected" ? "REJECTED" : "CANCELLED", decidedAt: new Date() }).where(eq(purOrderAmendments.id, am.id));
  await purLog(tx, { type: ORDER_ENTITY, id: am.orderId }, why === "rejected" ? "amendment rejected" : "amendment withdrawn", `The change asked for purchase order ${o?.poNo ?? ""} was ${why}. The order stays as it was.`, last?.reason);
}

// ---- The outbox (email is not connected yet) ---------------------------------------------------------------------------------------------

export interface MailInput {
  toEmail: string;
  subject: string;
  body: string;
}

/** Puts the email with an approved order in the outbox. It waits there: email is not connected, so the person previews it and downloads the PDF. */
export async function queueOrderEmail(db: DB, id: string, userId: string, m: MailInput) {
  const to = String(m.toEmail ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 200) throw new UserFacingError("Please write a correct email address.");
  const subject = String(m.subject ?? "").trim();
  const body = String(m.body ?? "").trim();
  if (!subject || subject.length > 200) throw new UserFacingError("Please write a subject (under 200 characters).");
  if (!body || body.length > 2000) throw new UserFacingError("Please write the message (under 2,000 characters).");
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, id);
    if (o.status !== "APPROVED" && o.status !== "CLOSED") throw new UserFacingError("Only an approved order is sent to the vendor.");
    const [row] = await tx.insert(purOutbox).values({ orderId: id, toEmail: to, subject, body, createdBy: userId }).returning({ id: purOutbox.id });
    await purLog(tx, { type: ORDER_ENTITY, id }, "email queued", `${await nameOf(tx, userId)} put the email with purchase order ${o.poNo} in the outbox (to ${to}).`);
    return { id: row.id };
  });
}
