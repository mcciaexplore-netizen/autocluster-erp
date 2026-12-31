/**
 * What the Purchase answers screens read (Module 8, Pratik's answers): the payment advices linked to an order or a receipt, a vendor's
 * history with flags, the fixed-rate contracts, and the margin of each department. Each loader checks the signed-in person first.
 */
import "server-only";
import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { flowLineFor, mayAsk } from "@/db/flow-writer";
import { departments, files, vendors } from "@/db/schema";
import { paOrganizations, paRequests } from "@/db/schema-payadv";
import { purDeptMargins, purGrnLines, purGrns, purOrders, purPaymentLinks, purVendorContracts, purVendorProfiles } from "@/db/schema-purchase";
import { can, canAny } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { projectOfGrn, vendorReportsOf } from "@/db/vendor-report-writer";
import { moduleOn } from "@/lib/module-switches";
import { isUuid } from "@/lib/purchase-data";
import { TEAM_PERMISSIONS } from "@/lib/purchase/access";
import { paymentState } from "@/lib/purchase/payments";
import { vendorFlags, type VendorStats } from "@/lib/purchase/vendor-history";
import { isContractStatus } from "@/lib/purchase/contracts";
import type { ContractRow, ContractsPageView, MarginRow, OrderContractView, PaymentLinkRow, PaymentLinksView, VendorHistoryView } from "@/lib/purchase/extras-views";
import { todayInIndia } from "@/lib/tickets";

const toPaise = (v: string | null | undefined) => Math.round(Number(v ?? 0) * 100);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ---- Payment Desk links ---------------------------------------------------------------------------------------------------------------

const ADVICE = {
  id: paRequests.id,
  serialNo: paRequests.serialNo,
  orgName: paOrganizations.name,
  requestType: paRequests.requestType,
  status: paRequests.status,
  paymentDoneAt: paRequests.paymentDoneAt,
  payee: paRequests.payeeName,
  amount: paRequests.amount,
  totalPaid: paRequests.totalPaid,
  billNo: paRequests.billNo,
};

/**
 * The payment advices linked to an order or a receipt, and the ones that only quote its PO number, bill number or challan number (shown
 * so a person can link them). Null when the person may not see payments here or there is no such order or receipt.
 */
export async function getPaymentLinks(kind: "order" | "grn", id: string): Promise<PaymentLinksView | null> {
  await connection();
  const me = await need("purchase.view");
  if (!can(me, "purchase.po") && !can(me, "purchase.grn")) return null;
  if (!isUuid(id)) return null;
  let linkOpen = false;
  let matchCond: SQL | undefined;
  if (kind === "order") {
    const [o] = await db.select({ poNo: purOrders.poNo, status: purOrders.status }).from(purOrders).where(eq(purOrders.id, id));
    if (!o) return null;
    linkOpen = o.status === "APPROVED" || o.status === "CLOSED";
    matchCond = sql`lower(${paRequests.poNumber}) = lower(${o.poNo})`;
  } else {
    const [g] = await db.select({ status: purGrns.status, billNo: purGrns.billNo, challanNo: purGrns.challanNo }).from(purGrns).where(eq(purGrns.id, id));
    if (!g) return null;
    linkOpen = g.status === "ACCEPTED" || g.status === "REVERSAL_ASKED";
    const conds = [];
    if (g.billNo) conds.push(sql`lower(${paRequests.billNo}) = lower(${g.billNo})`);
    if (g.challanNo) conds.push(sql`lower(${paRequests.deliveryChallanNo}) = lower(${g.challanNo})`);
    matchCond = conds.length ? or(...conds) : sql`false`;
  }
  const linked = await db
    .select({ ...ADVICE, linkId: purPaymentLinks.id, by: purPaymentLinks.linkedByName, at: purPaymentLinks.createdAt })
    .from(purPaymentLinks)
    .innerJoin(paRequests, eq(paRequests.id, purPaymentLinks.paymentRequestId))
    .innerJoin(paOrganizations, eq(paOrganizations.id, paRequests.orgId))
    .where(kind === "order" ? eq(purPaymentLinks.orderId, id) : eq(purPaymentLinks.grnId, id))
    .orderBy(asc(purPaymentLinks.createdAt));
  const have = new Set(linked.map((l) => l.id));
  const matched = (
    await db
      .select(ADVICE)
      .from(paRequests)
      .innerJoin(paOrganizations, eq(paOrganizations.id, paRequests.orgId))
      .where(and(matchCond, ne(paRequests.requestType, "REIMBURSEMENT")))
      .limit(20)
  ).filter((m) => !have.has(m.id));
  const row = (a: (typeof linked)[number] | (typeof matched)[number], via: "linked" | "matched"): PaymentLinkRow => ({
    linkId: "linkId" in a ? a.linkId : null,
    serialNo: a.serialNo,
    orgName: a.orgName,
    requestType: a.requestType,
    state: paymentState({ status: a.status, paymentDoneAt: a.paymentDoneAt }),
    payee: a.payee,
    amountPaise: toPaise(a.amount),
    paidPaise: toPaise(a.totalPaid),
    billNo: a.billNo,
    via,
    linkedByName: "by" in a ? a.by : "",
    linkedAt: "at" in a ? iso(a.at) : null,
    href: null,
  });
  return { kind, id, canLink: can(me, kind === "order" ? "purchase.po" : "purchase.grn"), linkOpen, rows: [...linked.map((l) => row(l, "linked")), ...matched.map((m) => row(m, "matched"))] };
}

/** The fixed-rate contract an order is placed under, if any. */
export async function getOrderContract(orderId: string): Promise<OrderContractView | null> {
  await connection();
  await need("purchase.view");
  if (!isUuid(orderId)) return null;
  const [r] = await db
    .select({ title: purVendorContracts.title, validTo: purVendorContracts.validTo, rate: purVendorContracts.rate, unit: purVendorContracts.unit, scope: purVendorContracts.scope, vendorName: vendors.name })
    .from(purOrders)
    .innerJoin(purVendorContracts, eq(purVendorContracts.id, purOrders.contractId))
    .innerJoin(vendors, eq(vendors.id, purVendorContracts.vendorId))
    .where(eq(purOrders.id, orderId));
  return r ? { title: r.title, vendorName: r.vendorName, validTo: r.validTo, rate: r.rate == null ? null : String(Number(r.rate)), unit: r.unit, scope: r.scope } : null;
}

// ---- A vendor's history ----------------------------------------------------------------------------------------------------------------

/** Orders and receipts of one vendor, counted into flags (late deliveries, rejected goods, failed inspections, reversals). Null for an unknown vendor. */
export async function getVendorHistory(vendorId: string): Promise<VendorHistoryView | null> {
  await connection();
  const me = await need("purchase.view");
  if (!isUuid(vendorId)) return null;
  const [v] = await db.select({ isActive: vendors.isActive, inactiveReason: purVendorProfiles.inactiveReason, score: purVendorProfiles.postAuditScore }).from(vendors).leftJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(eq(vendors.id, vendorId));
  if (!v) return null;
  const [orders, receipts, qty] = await Promise.all([
    db.select({ id: purOrders.id, poNo: purOrders.poNo, status: purOrders.status, deliveryDate: purOrders.deliveryDate, closedReason: purOrders.closedReason, total: purOrders.totalPaise, at: purOrders.createdAt }).from(purOrders).where(eq(purOrders.vendorId, vendorId)).orderBy(desc(purOrders.createdAt)).limit(500),
    db
      .select({ id: purGrns.id, grnNo: purGrns.grnNo, status: purGrns.status, receivedOn: purGrns.receivedOn, inspection: purGrns.inspectionResult, orderDelivery: purOrders.deliveryDate })
      .from(purGrns)
      .leftJoin(purOrders, eq(purOrders.id, purGrns.orderId))
      .where(eq(purGrns.vendorId, vendorId))
      .orderBy(desc(purGrns.receivedOn))
      .limit(500),
    db
      .select({ received: sql<string>`coalesce(sum(${purGrnLines.receivedQty}), 0)`, rejected: sql<string>`coalesce(sum(${purGrnLines.rejectedQty}), 0)` })
      .from(purGrnLines)
      .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
      .where(and(eq(purGrns.vendorId, vendorId), inArray(purGrns.status, ["ACCEPTED", "REJECTED", "REVERSAL_ASKED", "REVERSED"]))),
  ]);
  const standing = receipts.filter((r) => r.status === "ACCEPTED" || r.status === "REVERSAL_ASKED" || r.status === "REVERSED");
  const stats: VendorStats = {
    orders: orders.length,
    ordersNotCompleted: orders.filter((o) => o.status === "CANCELLED" || (o.status === "CLOSED" && !!o.closedReason)).length,
    receipts: standing.length,
    lateReceipts: standing.filter((r) => r.orderDelivery && r.receivedOn > r.orderDelivery).length,
    failedInspections: receipts.filter((r) => r.inspection === "FAILED" || r.inspection === "PARTLY").length,
    receivedQty: Number(qty[0]?.received ?? 0),
    rejectedQty: Number(qty[0]?.rejected ?? 0),
    reversed: receipts.filter((r) => r.status === "REVERSED").length,
    isActive: v.isActive,
    inactiveReason: v.inactiveReason ?? null,
    postAuditScore: v.score == null ? null : Number(v.score),
  };
  // The amounts are for the Purchase team, and Store is part of it: Purchase and Store are one department at ACDRI (Pratik, 2026-12-22).
  const money = canAny(me, TEAM_PERMISSIONS);
  const recent = [
    ...orders.slice(0, 5).map((o) => ({ kind: "order" as const, no: o.poNo, href: `/purchase/orders/${o.id}`, status: o.status, on: o.at.toISOString(), note: o.closedReason })),
    ...receipts.slice(0, 5).map((r) => ({ kind: "receipt" as const, no: r.grnNo, href: `/purchase/grn/${r.id}`, status: r.status, on: `${r.receivedOn}T00:00:00.000Z`, note: r.inspection === "NOT_DONE" || r.inspection === "PASSED" ? null : `Inspection: ${r.inspection.toLowerCase()}` })),
  ].sort((a, b) => (a.on < b.on ? 1 : -1)).slice(0, 8);
  return {
    orders: orders.length,
    receipts: standing.length,
    openOrders: orders.filter((o) => o.status === "DRAFT" || o.status === "ASKED" || o.status === "APPROVED").length,
    orderedPaise: money ? orders.filter((o) => o.status === "APPROVED" || o.status === "CLOSED").reduce((s, o) => s + o.total, 0) : null,
    flags: vendorFlags(stats),
    recent,
  };
}

// ---- Rate contracts ---------------------------------------------------------------------------------------------------------------------

export async function getContractsPage(): Promise<ContractsPageView> {
  await connection();
  const me = await need("purchase.view");
  const today = todayInIndia();
  const [rows, vendorRows, deptRows] = await Promise.all([
    db
      .select({ c: purVendorContracts, vendorName: vendors.name, deptName: departments.name, fileName: files.fileName })
      .from(purVendorContracts)
      .innerJoin(vendors, eq(vendors.id, purVendorContracts.vendorId))
      .leftJoin(departments, eq(departments.code, purVendorContracts.deptCode))
      .leftJoin(files, eq(files.id, purVendorContracts.fileId))
      .orderBy(desc(purVendorContracts.createdAt)),
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).innerJoin(purVendorProfiles, eq(purVendorProfiles.vendorId, vendors.id)).where(and(eq(vendors.isActive, true), eq(purVendorProfiles.status, "APPROVED"))).orderBy(asc(vendors.name)),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name)),
  ]);
  const canVendors = can(me, "purchase.vendors");
  const askRight = canVendors && (await mayAsk(db, "rate_contract", me.id));
  const waiting = new Map<string, string>();
  for (const r of rows) {
    if (r.c.status === "WAITING" && r.c.flowRequestId) {
      const line = await flowLineFor(db, r.c.flowRequestId, me.id);
      if (line) waiting.set(r.c.id, line.waitingFor);
    }
  }
  const out: ContractRow[] = rows.map(({ c, vendorName, deptName, fileName }) => ({
    id: c.id,
    vendorId: c.vendorId,
    vendorName,
    deptCode: c.deptCode,
    deptName: deptName ?? null,
    title: c.title,
    scope: c.scope,
    rate: c.rate == null ? null : String(Number(c.rate)),
    unit: c.unit,
    validFrom: c.validFrom,
    validTo: c.validTo,
    status: isContractStatus(c.status) ? c.status : "CANCELLED",
    inForce: c.status === "ACTIVE" && c.validFrom <= today && today <= c.validTo,
    endedReason: c.endedReason,
    file: c.fileId && fileName ? { id: c.fileId, name: fileName } : null,
    createdByName: c.createdByName,
    waitingFor: waiting.get(c.id) ?? null,
  }));
  return {
    rows: out,
    vendors: vendorRows,
    departments: deptRows,
    can: { add: askRight, end: canVendors, askNote: canVendors && !askRight ? "The approval table lets Purchase and the head of a department ask for a rate contract." : null },
  };
}

// ---- Margins -----------------------------------------------------------------------------------------------------------------------------

/** The margin of every department, for Settings > Purchase. Null when the person may not set Purchase up. */
export async function getMarginRows(): Promise<MarginRow[] | null> {
  await connection();
  const me = await need(["purchase.settings", "purchase.import"]);
  if (!can(me, "purchase.settings")) return null;
  const [depts, margins] = await Promise.all([
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name)),
    db.select().from(purDeptMargins),
  ]);
  const by = new Map(margins.map((m) => [m.deptCode, String(Number(m.marginPct))]));
  return depts.map((d) => ({ deptCode: d.code, deptName: d.name, margin: by.get(d.code) ?? "" }));
}

/** The margin of one department in percent as text, or null: for the PCS of a request of that department. */
export async function marginFor(deptCode: string): Promise<string | null> {
  const [m] = await db.select({ pct: purDeptMargins.marginPct }).from(purDeptMargins).where(eq(purDeptMargins.deptCode, deptCode));
  return m ? String(Number(m.pct)) : null;
}

/** The vendor's report on a goods receipt: null unless its order was made for an outsourced project. Call it only after getGrnPage has let the person in. */
export async function getGrnVendorReport(grnId: string) {
  const me = await need("purchase.view");
  if (!(await moduleOn("projects"))) return null;
  const project = await projectOfGrn(db, grnId);
  if (!project) return null;
  return { project, files: await vendorReportsOf(db, project.id), canAdd: can(me, "purchase.grn"), seesProject: can(me, "projects.view") };
}

/** The files kept with a vendor's order. Call it only after getOrderPage has let the person in. */
export async function getOrderFiles(orderId: string) {
  const me = await need("purchase.view");
  const [o] = await db.select({ ids: purOrders.fileIds, status: purOrders.status }).from(purOrders).where(eq(purOrders.id, orderId));
  const rows = o?.ids.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, o.ids)).orderBy(asc(files.uploadedAt), asc(files.fileName)) : [];
  return { files: rows, canEdit: !!o && o.status !== "CANCELLED" && can(me, "purchase.po") };
}
