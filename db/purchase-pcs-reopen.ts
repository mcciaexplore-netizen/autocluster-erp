/**
 * Negotiating with the vendor again after the PCS is approved (Pratik, 30 Dec 2026). The approved statement is kept as a version, the statement
 * becomes a draft whose quotations can change, and any change of price is approved again (row 13). A customer's quotation keeps the old price until
 * then. When the vendor does not move and nothing was changed, the approved statement is simply put back. Free of Next.js imports.
 */
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { formatINR } from "@/lib/pricing";
import { beforeGst } from "@/lib/purchase/pcs";
import type { DB, Tx } from "./client";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { nameOf, needReason, PCS_ENTITY, purLog } from "./purchase-common";
import { lockRequest } from "./purchase-request-writer";
import { UserFacingError } from "./quote-writer";
import { quotationItems, quotations, quoteRevisions, vendors } from "./schema";
import { purPcs, purPcsVersions, purQuotes, type PcsSnapshot, type PurPcs } from "./schema-purchase";

/** What an approval covers: the statement's own figures and every quotation on it. Two equal snapshots are the same statement. */
async function snapshotOf(tx: Tx, pcs: PurPcs): Promise<PcsSnapshot> {
  const quotes = await tx.select().from(purQuotes).where(eq(purQuotes.requestId, pcs.requestId)).orderBy(asc(purQuotes.id));
  return {
    chosenQuoteId: pcs.chosenQuoteId, fewerReason: pcs.fewerReason, notLowestReason: pcs.notLowestReason, customerName: pcs.customerName, projectCostPaise: pcs.projectCostPaise,
    vendorCostPaise: pcs.vendorCostPaise, acdriCostPaise: pcs.acdriCostPaise, remark: pcs.remark,
    quotes: quotes.map((q) => ({
      id: q.id, vendorId: q.vendorId, basePaise: q.basePaise, freightPaise: q.freightPaise, taxPaise: q.taxPaise, packingPaise: q.packingPaise, paymentDays: q.paymentDays,
      warrantyMonths: q.warrantyMonths, leadWeeks: q.leadWeeks, remark: q.remark, fileId: q.fileId,
    })),
  };
}

async function lockPcs(tx: Tx, requestId: string) {
  const r = await lockRequest(tx, requestId);
  if (r.status !== "APPROVED") throw new UserFacingError(r.status === "CONVERTED" ? "An order was made from this request, so its price comparison is closed. Change the order instead." : "This request is not approved.");
  const [pcs] = await tx.select().from(purPcs).where(eq(purPcs.requestId, requestId)).for("update");
  if (!pcs) throw new UserFacingError("This request has no PCS yet.");
  return { r, pcs };
}

/** The version kept when the statement was last opened again, while that negotiation is still going on. */
export async function openVersion(db: DB | Tx, pcs: Pick<PurPcs, "id" | "status">) {
  if (pcs.status === "APPROVED") return null;
  const [v] = await db.select().from(purPcsVersions).where(eq(purPcsVersions.pcsId, pcs.id)).orderBy(desc(purPcsVersions.versionNo)).limit(1);
  return v ?? null;
}

/** Opens an approved statement again: the approved one is kept as a version, and the quotations can be negotiated and changed. */
export async function reopenPcs(db: DB, requestId: string, reason: string, userId: string): Promise<{ versionNo: number }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const { pcs } = await lockPcs(tx, requestId);
    if (pcs.status !== "APPROVED") throw new UserFacingError("Only an approved PCS is opened again. This one can already be changed, or is waiting for approval.");
    const snapshot = await snapshotOf(tx, pcs);
    const chosen = snapshot.quotes.find((q) => q.id === pcs.chosenQuoteId);
    if (!chosen) throw new UserFacingError("The chosen quotation of this PCS could not be found.");
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, chosen.vendorId));
    const [last] = await tx.select({ n: sql<number>`coalesce(max(${purPcsVersions.versionNo}), 0)::int` }).from(purPcsVersions).where(eq(purPcsVersions.pcsId, pcs.id));
    const versionNo = (last?.n ?? 0) + 1;
    const by = await nameOf(tx, userId);
    const vendorPaise = pcs.vendorCostPaise ?? beforeGst(chosen);
    await tx.insert(purPcsVersions).values({ pcsId: pcs.id, versionNo, vendorName: vendor?.name ?? "", vendorPaise, snapshot, approvedAt: pcs.decidedAt, flowRequestId: pcs.flowRequestId, reason: why, byUser: userId, byName: by });
    await tx.update(purPcs).set({ status: "DRAFT", decidedAt: null, updatedAt: new Date() }).where(eq(purPcs.id, pcs.id));
    await purLog(tx, { type: PCS_ENTITY, id: pcs.id }, "opened again", `${by} opened PCS ${pcs.pcsNo} to negotiate with the vendor again. The approved version is kept (${vendor?.name ?? "the vendor"}, ${formatINR(vendorPaise)}).`, why);
    return { versionNo };
  });
}

/** The vendor did not move: puts the approved statement back without a new approval. Only when nothing on it was changed. */
export async function keepApprovedPcs(db: DB, requestId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { pcs } = await lockPcs(tx, requestId);
    const version = await openVersion(tx, pcs);
    if (!version || version.status !== "REPLACED" || pcs.status === "ASKED") throw new UserFacingError(pcs.status === "ASKED" ? "This PCS is waiting for approval. Withdraw it first (My approvals)." : "This PCS is not being negotiated again.");
    if (canonical(await snapshotOf(tx, pcs)) !== canonical(version.snapshot)) throw new UserFacingError("The quotations or the PCS were changed since the approval, so it must be approved again. Send it for approval, or put the earlier figures back first.");
    await tx.update(purPcs).set({ status: "APPROVED", decidedAt: version.approvedAt, flowRequestId: version.flowRequestId, updatedAt: new Date() }).where(eq(purPcs.id, pcs.id));
    await tx.update(purPcsVersions).set({ status: "KEPT" }).where(eq(purPcsVersions.id, version.id));
    await purLog(tx, { type: PCS_ENTITY, id: pcs.id }, "approved price kept", `${await nameOf(tx, userId)} kept the approved price of PCS ${pcs.pcsNo}: nothing was changed, so it stays approved.`);
  });
}

/** The same text for the same figures, whatever order the database gives the keys back in. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

/** The vendor cost written on a statement must follow the new price: the customer's quotation is priced from it. A plain sentence, or null. */
export async function staleVendorCost(tx: Tx, pcs: PurPcs, pricePaise: number): Promise<string | null> {
  if (pcs.vendorCostPaise == null) return null;
  const v = await openVersion(tx, pcs);
  if (!v || v.snapshot.vendorCostPaise !== pcs.vendorCostPaise) return null;
  const before = v.snapshot.quotes.find((q) => q.id === v.snapshot.chosenQuoteId);
  if (before && beforeGst(before) === pricePaise) return null;
  return `The vendor's cost on this PCS is still ${formatINR(pcs.vendorCostPaise)}, but the chosen quotation changed to ${formatINR(pricePaise)} before GST. Please correct "Vendor cost" first.`;
}

/** After a new approval: whoever made a quotation that still holds the old vendor price is told to revise it. The notice names no price and no vendor. */
export async function tellQuotersOfNewPrice(tx: Tx, pcs: PurPcs, vendorPaise: number): Promise<void> {
  const rows = await tx
    .select({ id: quotations.id, quoteNo: quotations.quoteNo, by: quoteRevisions.createdBy })
    .from(quotationItems)
    .innerJoin(quotations, eq(quotations.id, quotationItems.quotationId))
    .innerJoin(quoteRevisions, and(eq(quoteRevisions.quotationId, quotations.id), eq(quoteRevisions.kind, "ORIGINAL")))
    .where(and(eq(quotationItems.pcsId, pcs.id), ne(quotationItems.vendorPrice, (vendorPaise / 100).toFixed(2)), inArray(quotations.status, ["DRAFT", "SENT", "ACCEPTED"]), isNull(quotations.cancelledAt), isNull(quotations.deletedAt)));
  const notices: NoticeInput[] = rows.flatMap((q) => (q.by ? [{ userId: q.by, title: `The approved price behind quotation ${q.quoteNo} changed`, body: "The outsourced work on it has a new approved price. Open the quotation and revise it.", link: `/quotations/${q.id}`, key: `${q.id}:${pcs.flowRequestId ?? pcs.id}` }] : []));
  await sendNotices(tx, "quote_vendor_price", notices);
}
