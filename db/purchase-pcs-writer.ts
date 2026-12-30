/**
 * Vendor quotations and the Price Comparison Statement, PCS (Module 8, part D). For an approved request, Purchase records what each vendor
 * quoted; the PCS puts them side by side, compares them without GST and shows the lowest. The chosen supplier is sent for approval through
 * the approval table's row 13 (the head of department, then the AGM). A supplier that is not the lowest, or fewer suppliers than the
 * minimum, needs a written reason. Free of Next.js imports.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { beforeGst, cleanPcsInput, cleanQuoteInput, landedCost, MAX_QUOTES, pcsProblem, type PcsInput, type QuoteInput } from "@/lib/purchase/pcs";
import { todayInIndia } from "@/lib/tickets";
import { formatINR } from "@/lib/pricing";
import type { DB, Tx } from "./client";
import { raiseFlow } from "./flow-writer";
import { checkPurchaseFiles, getPurSettings, nameOf, needReason, PCS_ENTITY, PCS_SUBJECT, plain, purLog, REQUEST_ENTITY } from "./purchase-common";
import { staleVendorCost, tellQuotersOfNewPrice } from "./purchase-pcs-reopen";
import { takeNumber } from "./purchase-numbers";
import { lockRequest } from "./purchase-request-writer";
import { vendorOrderProblem } from "./purchase-vendor-writer";
import { UserFacingError } from "./quote-writer";
import { flowRequests, flowSteps, vendors, type FlowRequest } from "./schema";
import { purPcs, purQuotes, type PurPcs } from "./schema-purchase";

const link = (requestId: string) => `/purchase/quotations/${requestId}`;
const LOCKED = "This PCS is waiting for approval or already approved, so the quotations cannot be changed now. If it is waiting, withdraw it first (My approvals). If it is approved, use \"Negotiate again\".";

export async function pcsOfRequest(db: DB | Tx, requestId: string): Promise<PurPcs | null> {
  const [p] = await db.select().from(purPcs).where(eq(purPcs.requestId, requestId));
  return p ?? null;
}

/** The request must be approved (Purchase asks vendors only then) and no order made from it. */
function needApproved(status: string) {
  if (status === "APPROVED") return;
  throw new UserFacingError(status === "CONVERTED" ? "An order was made from this request, so its quotations are closed." : "Quotations are recorded only for an approved request. This one is not approved yet.");
}

/** A rejected statement goes back to a draft when its quotations change (it has to be sent again). */
async function reopenIfRejected(tx: Tx, pcs: PurPcs | null) {
  if (pcs?.status === "REJECTED") await tx.update(purPcs).set({ status: "DRAFT", updatedAt: new Date() }).where(eq(purPcs.id, pcs.id));
}

export async function saveQuote(db: DB, requestId: string, quoteId: string | null, raw: Partial<QuoteInput>, userId: string): Promise<{ id: string }> {
  const v = plain(() => cleanQuoteInput(raw));
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, requestId);
    needApproved(r.status);
    const pcs = await pcsOfRequest(tx, requestId);
    if (pcs && (pcs.status === "ASKED" || pcs.status === "APPROVED")) throw new UserFacingError(LOCKED);
    const [vendor] = await tx.select({ id: vendors.id, name: vendors.name, isActive: vendors.isActive }).from(vendors).where(eq(vendors.id, v.vendorId));
    if (!vendor) throw new UserFacingError("This vendor could not be found.");
    if (!vendor.isActive) throw new UserFacingError(`${vendor.name} is inactive, so a quotation from them cannot be recorded.`);
    if (v.fileId) await checkPurchaseFiles(tx, [v.fileId], "The quotation file could not be found. Please upload it again.");
    const quotes = await tx.select().from(purQuotes).where(eq(purQuotes.requestId, requestId));
    const mine = quoteId ? quotes.find((q) => q.id === quoteId) : null;
    if (quoteId && !mine) throw new UserFacingError("This quotation could not be found.");
    if (!mine && quotes.length >= MAX_QUOTES) throw new UserFacingError(`A PCS compares up to ${MAX_QUOTES} suppliers. Remove one quotation first, or change an existing one.`);
    if (quotes.some((q) => q.vendorId === v.vendorId && q.id !== quoteId)) throw new UserFacingError(`There is already a quotation from ${vendor.name} for this request. Change that one instead.`);
    const row = {
      vendorId: v.vendorId, basePaise: v.basePaise, paymentDays: v.paymentDays, warrantyMonths: v.warrantyMonths, freightPaise: v.freightPaise, taxPaise: v.taxPaise,
      packingPaise: v.packingPaise, leadWeeks: v.leadWeeks, remark: v.remark, fileId: v.fileId,
    };
    const by = await nameOf(tx, userId);
    let id: string;
    if (mine) {
      await tx.update(purQuotes).set({ ...row, updatedAt: new Date() }).where(eq(purQuotes.id, mine.id));
      id = mine.id;
      await purLog(tx, { type: REQUEST_ENTITY, id: requestId }, "quotation changed", `${by} changed the quotation from ${vendor.name} on ${r.requestNo}: ${formatINR(beforeGst(v))} before GST, ${formatINR(landedCost(v))} with GST.`);
    } else {
      const [made] = await tx.insert(purQuotes).values({ ...row, requestId, createdBy: userId }).returning({ id: purQuotes.id });
      id = made.id;
      await purLog(tx, { type: REQUEST_ENTITY, id: requestId }, "quotation recorded", `${by} recorded a quotation from ${vendor.name} on ${r.requestNo}: ${formatINR(beforeGst(v))} before GST, ${formatINR(landedCost(v))} with GST.`);
    }
    await reopenIfRejected(tx, pcs);
    return { id };
  });
}

/** Removes a quotation recorded by mistake (a reason is kept in History). Only before the PCS is sent for approval. */
export async function removeQuote(db: DB, quoteId: string, reason: string, userId: string): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const [q] = await tx.select().from(purQuotes).where(eq(purQuotes.id, quoteId));
    if (!q) throw new UserFacingError("This quotation could not be found.");
    const r = await lockRequest(tx, q.requestId);
    needApproved(r.status);
    const pcs = await pcsOfRequest(tx, q.requestId);
    if (pcs && (pcs.status === "ASKED" || pcs.status === "APPROVED")) throw new UserFacingError(LOCKED);
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, q.vendorId));
    if (pcs?.chosenQuoteId === quoteId) await tx.update(purPcs).set({ chosenQuoteId: null, updatedAt: new Date() }).where(eq(purPcs.id, pcs.id));
    await tx.delete(purQuotes).where(eq(purQuotes.id, quoteId));
    await purLog(tx, { type: REQUEST_ENTITY, id: q.requestId }, "quotation removed", `${await nameOf(tx, userId)} removed the quotation from ${vendor?.name ?? "a vendor"} on ${r.requestNo}.`, why);
    await reopenIfRejected(tx, pcs);
  });
}

/** Writes the statement: the chosen supplier, the reasons and the outsourced-work figures. The PCS number is taken the first time. */
export async function savePcs(db: DB, requestId: string, raw: Partial<PcsInput>, userId: string): Promise<{ id: string; pcsNo: string }> {
  const v = plain(() => cleanPcsInput(raw));
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, requestId);
    needApproved(r.status);
    const pcs = await pcsOfRequest(tx, requestId);
    if (pcs && (pcs.status === "ASKED" || pcs.status === "APPROVED")) throw new UserFacingError("This PCS is waiting for approval or already approved, so it cannot be changed now. If it is waiting, withdraw it first (My approvals).");
    if (v.chosenQuoteId) {
      const [q] = await tx.select({ id: purQuotes.id }).from(purQuotes).where(and(eq(purQuotes.id, v.chosenQuoteId), eq(purQuotes.requestId, requestId)));
      if (!q) throw new UserFacingError("The chosen quotation could not be found on this request. Please choose again.");
    }
    const row = {
      chosenQuoteId: v.chosenQuoteId, fewerReason: v.fewerReason, notLowestReason: v.notLowestReason, customerName: v.customerName, projectCostPaise: v.projectCostPaise,
      vendorCostPaise: v.vendorCostPaise, acdriCostPaise: v.acdriCostPaise, remark: v.remark,
    };
    const by = await nameOf(tx, userId);
    if (pcs) {
      await tx.update(purPcs).set({ ...row, status: "DRAFT", updatedAt: new Date() }).where(eq(purPcs.id, pcs.id));
      await purLog(tx, { type: PCS_ENTITY, id: pcs.id }, "changed", `${by} changed PCS ${pcs.pcsNo}${pcs.status === "REJECTED" ? " (it is a draft again)" : ""}.`);
      return { id: pcs.id, pcsNo: pcs.pcsNo };
    }
    const pcsNo = await takeNumber(tx, "PCS", r.deptCode, todayInIndia());
    const [made] = await tx.insert(purPcs).values({ ...row, pcsNo, requestId, status: "DRAFT", createdBy: userId, createdByName: by }).returning({ id: purPcs.id });
    await purLog(tx, { type: PCS_ENTITY, id: made.id }, "created", `${by} started PCS ${pcsNo} for ${r.requestNo}: ${r.title}.`);
    return { id: made.id, pcsNo };
  });
}

/** Sends the statement for approval (row 13: the head of the department, then the AGM). */
export async function askPcs(db: DB, requestId: string, userId: string, reason: string): Promise<{ requestId: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, requestId);
    needApproved(r.status);
    const pcs = await pcsOfRequest(tx, requestId);
    if (!pcs) throw new UserFacingError("Please save the PCS first.");
    const [locked] = await tx.select().from(purPcs).where(eq(purPcs.id, pcs.id)).for("update");
    if (locked.status !== "DRAFT") throw new UserFacingError(locked.status === "ASKED" ? "This PCS is already waiting for approval." : "Only a draft PCS is sent for approval.");
    const quotes = await tx.select().from(purQuotes).where(eq(purQuotes.requestId, requestId));
    const settings = await getPurSettings(tx);
    const problem = pcsProblem({ quotes, chosenQuoteId: locked.chosenQuoteId, minSuppliers: settings.minSuppliers, fewerReason: locked.fewerReason, notLowestReason: locked.notLowestReason });
    if (problem) throw new UserFacingError(problem);
    const chosen = quotes.find((q) => q.id === locked.chosenQuoteId)!;
    const vendorProblem = await vendorOrderProblem(tx, chosen.vendorId);
    if (vendorProblem) throw new UserFacingError(vendorProblem);
    const stale = await staleVendorCost(tx, locked, beforeGst(chosen));
    if (stale) throw new UserFacingError(stale);
    const req = await raiseFlow(tx, {
      ruleKey: "pcs",
      subjectKind: PCS_SUBJECT,
      subjectId: locked.id,
      subjectLabel: `PCS ${locked.pcsNo}`,
      link: link(requestId),
      deptCode: r.deptCode,
      summary: `PCS ${locked.pcsNo}: ${r.title}`,
      reason: why,
      payload: { kind: "PCS", pcsNo: locked.pcsNo, requestNo: r.requestNo, chosenVendorId: chosen.vendorId, landedPaise: landedCost(chosen) },
      requestedBy: userId,
    });
    await tx.update(purPcs).set({ status: "ASKED", flowRequestId: req.id, updatedAt: new Date() }).where(eq(purPcs.id, locked.id));
    await purLog(tx, { type: PCS_ENTITY, id: locked.id }, "asked", `${await nameOf(tx, userId)} sent PCS ${locked.pcsNo} for approval.`, why);
    return { requestId: req.id };
  });
}

// ---- The answer from the approval table -----------------------------------------------------------------------------------------------

async function lastDecision(tx: Tx, requestId: string) {
  const [s] = await tx.select().from(flowSteps).where(and(eq(flowSteps.requestId, requestId), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"]))).orderBy(desc(flowSteps.id)).limit(1);
  return s ?? null;
}

export async function applyPcsApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const [p] = await tx.select().from(purPcs).where(eq(purPcs.id, req.subjectId));
  if (!p) return;
  await tx.update(purPcs).set({ status: "APPROVED", decidedAt: new Date(), updatedAt: new Date() }).where(eq(purPcs.id, p.id));
  const last = await lastDecision(tx, req.id);
  await purLog(tx, { type: PCS_ENTITY, id: p.id }, "approved", `PCS ${p.pcsNo} was approved.`, last?.reason);
  // Quotations to customers that still hold an earlier vendor price: their makers are told.
  const [q] = p.chosenQuoteId ? await tx.select().from(purQuotes).where(eq(purQuotes.id, p.chosenQuoteId)) : [];
  if (q) await tellQuotersOfNewPrice(tx, p, p.vendorCostPaise ?? beforeGst(q));
}

export async function pcsEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [p] = await tx.select().from(purPcs).where(eq(purPcs.id, req.subjectId));
  if (!p) return;
  const last = await lastDecision(tx, req.id);
  if (p.status === "ASKED") await tx.update(purPcs).set({ status: why === "rejected" ? "REJECTED" : "DRAFT", decidedAt: why === "rejected" ? new Date() : null, updatedAt: new Date() }).where(eq(purPcs.id, p.id));
  await purLog(tx, { type: PCS_ENTITY, id: p.id }, why === "rejected" ? "rejected" : "withdrawn", `PCS ${p.pcsNo} was ${why}. ${why === "rejected" ? "It can be changed and sent again." : "It is a draft again."}`, last?.reason);
}

/** The waiting approval request of a PCS (if any). */
export async function openPcsFlow(db: DB | Tx, pcsId: string) {
  const [r] = await db
    .select({ id: flowRequests.id })
    .from(flowRequests)
    .where(and(eq(flowRequests.subjectKind, PCS_SUBJECT), eq(flowRequests.subjectId, pcsId), eq(flowRequests.status, "WAITING")))
    .orderBy(desc(flowRequests.requestedAt))
    .limit(1);
  return r ?? null;
}

export const quotesOf = (db: DB | Tx, requestId: string) => db.select().from(purQuotes).where(eq(purQuotes.requestId, requestId)).orderBy(asc(purQuotes.createdAt));
