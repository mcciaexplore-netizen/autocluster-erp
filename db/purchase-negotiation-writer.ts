/**
 * Negotiating a vendor's quotation (Pratik's answer 6 for Module 9). Each round keeps the price the vendor offered and a note; the
 * offer can also become the quotation's price, so the PCS compares what was agreed. Only while the PCS is still being written.
 * Free of Next.js imports.
 */
import { desc, eq, sql } from "drizzle-orm";
import { cleanNegotiationInput, MAX_ROUNDS, type NegotiationInput } from "@/lib/purchase/negotiation";
import { formatINR } from "@/lib/pricing";
import type { DB } from "./client";
import { nameOf, plain, purLog, REQUEST_ENTITY } from "./purchase-common";
import { pcsOfRequest } from "./purchase-pcs-writer";
import { lockRequest } from "./purchase-request-writer";
import { UserFacingError } from "./quote-writer";
import { vendors } from "./schema";
import { purNegotiations, purPcs, purQuotes } from "./schema-purchase";

const LOCKED = "This PCS is waiting for approval or already approved, so the quotations cannot be changed now. If it is waiting, withdraw it first (My approvals). If it is approved, use \"Negotiate again\".";

/** Records one round of negotiating a quotation. Gives the round number. */
export async function addNegotiationRound(db: DB, quoteId: string, raw: Partial<NegotiationInput>, userId: string): Promise<{ roundNo: number }> {
  const v = plain(() => cleanNegotiationInput(raw));
  return db.transaction(async (tx) => {
    const [q] = await tx.select().from(purQuotes).where(eq(purQuotes.id, quoteId)).for("update");
    if (!q) throw new UserFacingError("This quotation could not be found.");
    const r = await lockRequest(tx, q.requestId);
    if (r.status !== "APPROVED") throw new UserFacingError(r.status === "CONVERTED" ? "An order was made from this request, so its quotations are closed." : "Quotations are negotiated only for an approved request.");
    const pcs = await pcsOfRequest(tx, q.requestId);
    if (pcs && (pcs.status === "ASKED" || pcs.status === "APPROVED")) throw new UserFacingError(LOCKED);
    const [last] = await tx.select({ n: purNegotiations.roundNo }).from(purNegotiations).where(eq(purNegotiations.quoteId, quoteId)).orderBy(desc(purNegotiations.roundNo)).limit(1);
    const roundNo = (last?.n ?? 0) + 1;
    if (roundNo > MAX_ROUNDS) throw new UserFacingError(`Up to ${MAX_ROUNDS} rounds can be kept for one quotation.`);
    const by = await nameOf(tx, userId);
    await tx.insert(purNegotiations).values({ quoteId, roundNo, wasPaise: q.basePaise, offeredPaise: v.offeredPaise, note: v.note, byUser: userId, byName: by });
    if (v.applyToQuote && v.offeredPaise !== q.basePaise) {
      await tx.update(purQuotes).set({ basePaise: v.offeredPaise, updatedAt: new Date() }).where(eq(purQuotes.id, quoteId));
      if (pcs?.status === "REJECTED") await tx.update(purPcs).set({ status: "DRAFT", updatedAt: new Date() }).where(eq(purPcs.id, pcs.id));
    }
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, q.vendorId));
    await purLog(
      tx,
      { type: REQUEST_ENTITY, id: q.requestId },
      "negotiated",
      `${by} recorded round ${roundNo} of negotiating with ${vendor?.name ?? "a vendor"} on ${r.requestNo}: they offer ${formatINR(v.offeredPaise)} (the quotation was ${formatINR(q.basePaise)})${v.applyToQuote ? ", now the quotation's price" : ""}.`,
      v.note || null,
    );
    return { roundNo };
  });
}

/** The number of rounds of a quotation (for tests and screens). */
export async function roundCount(db: DB, quoteId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(purNegotiations).where(eq(purNegotiations.quoteId, quoteId));
  return r?.n ?? 0;
}
