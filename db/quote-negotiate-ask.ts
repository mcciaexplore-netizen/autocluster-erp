/**
 * "Ask Purchase to negotiate again" on a quotation with outsourced work: the customer wants a better price, so the person quoting asks Purchase to go
 * back to the vendor. Purchase gets a bell notice with what the customer said; it opens the price comparison (PCS) itself, so nothing changes here.
 * Free of Next.js imports.
 */
import { eq, inArray } from "drizzle-orm";
import { cleanReason } from "@/lib/reason";
import type { DB } from "./client";
import { reportActivity } from "@/lib/auth/actor";
import { logLeadEvent } from "./lead-writer";
import { sendNotices } from "./notice-writer";
import { nameOf } from "./purchase-common";
import { purchaseDesk } from "./purchase-notices";
import { UserFacingError } from "./quote-writer";
import { quotationItems, quotations } from "./schema";
import { purPcs, purRequests } from "./schema-purchase";

export async function askPurchaseToNegotiate(db: DB, quotationId: string, said: string, userId: string): Promise<{ told: number }> {
  const why = cleanReason(said);
  if (!why.ok) throw new UserFacingError("Please write what the customer asked for, in at least 5 letters.");
  return db.transaction(async (tx) => {
    const [q] = await tx.select().from(quotations).where(eq(quotations.id, quotationId)).for("update");
    if (!q || q.deletedAt) throw new UserFacingError("This quotation could not be found.");
    if (q.cancelledAt) throw new UserFacingError("This quotation is cancelled.");
    const items = await tx.select({ pcsId: quotationItems.pcsId }).from(quotationItems).where(eq(quotationItems.quotationId, quotationId));
    const ids = [...new Set(items.flatMap((i) => (i.pcsId ? [i.pcsId] : [])))];
    if (!ids.length) throw new UserFacingError("This quotation has no work done by a vendor, so there is nothing for Purchase to negotiate.");
    const rows = await tx.select({ pcsNo: purPcs.pcsNo, status: purPcs.status, requestId: purPcs.requestId, request: purRequests.status }).from(purPcs).innerJoin(purRequests, eq(purRequests.id, purPcs.requestId)).where(inArray(purPcs.id, ids));
    const open = rows.filter((r) => r.request === "APPROVED");
    if (!open.length) throw new UserFacingError("The order to the vendor is already made, so its price is not negotiated again here. Talk to Purchase about changing the order.");
    const again = open.filter((r) => r.status === "APPROVED");
    if (!again.length) throw new UserFacingError("Purchase is already negotiating with the vendor. You get a notice when the new price is approved.");
    const desk = await purchaseDesk(tx);
    if (!desk.length) throw new UserFacingError("Nobody makes purchase orders in the ERP yet, so there is no one to tell. Please ask your admin.");
    const by = await nameOf(tx, userId);
    const at = Date.now();
    await sendNotices(
      tx,
      "quote_negotiate",
      again.flatMap((r) => desk.map((id) => ({ userId: id, title: `Please negotiate again: PCS ${r.pcsNo}`, body: `${by} asks for a better price from the vendor for quotation ${q.quoteNo}. The customer said: ${why.reason}`, link: `/purchase/quotations/${r.requestId}`, key: `${r.requestId}:${at}` }))),
    );
    const summary = `Asked Purchase to negotiate again with the vendor (PCS ${again.map((r) => r.pcsNo).join(", ")}): ${why.reason}`;
    await reportActivity(tx, { area: "Quotations", action: "asked to negotiate", summary: `${q.quoteNo}: ${summary}`, entityType: "quotation", entityId: q.id });
    if (q.leadId) await logLeadEvent(tx, q.leadId, "NEGOTIATION", summary, { quotationId: q.id });
    return { told: desk.length };
  });
}
