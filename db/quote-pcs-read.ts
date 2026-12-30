/**
 * Outsourced work on a quotation: the approved Price Comparison Statements (PCS, Module 8) of an enquiry, and the vendor's price each one
 * approved. Purchase owns the figures; a quotation only reads them, and only once the statement is approved (approval table row 13).
 * Kept free of Next.js imports.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { beforeGst } from "@/lib/purchase/pcs";
import type { DB, Tx } from "./client";
import { vendors } from "./schema";
import { purDeptMargins, purPcs, purQuotes, purRequests } from "./schema-purchase";

export interface ApprovedPcs {
  pcsId: string;
  pcsNo: string;
  requestNo: string;
  title: string;
  vendorName: string;
  /** What the vendor charges, as approved and WITHOUT the vendor's GST: the vendor cost written on the statement, else the chosen quotation before GST. */
  vendorPaise: number;
  /** What ACDRI adds: the figure written on the statement, when there is one. */
  acdriPaise: number | null;
  /** The department's margin in percent (Settings > Purchase), when one is set. */
  marginPct: number | null;
}

/** The approved statements of the purchase requests made for this enquiry, oldest first. */
export async function approvedPcsOfLead(db: DB | Tx, leadId: string): Promise<ApprovedPcs[]> {
  const rows = await db
    .select({ pcs: purPcs, q: purQuotes, vendorName: vendors.name, requestNo: purRequests.requestNo, title: purRequests.title, marginPct: purDeptMargins.marginPct })
    .from(purPcs)
    .innerJoin(purRequests, eq(purRequests.id, purPcs.requestId))
    .innerJoin(purQuotes, eq(purQuotes.id, purPcs.chosenQuoteId))
    .innerJoin(vendors, eq(vendors.id, purQuotes.vendorId))
    .leftJoin(purDeptMargins, eq(purDeptMargins.deptCode, purRequests.deptCode))
    .where(and(eq(purRequests.leadId, leadId), eq(purPcs.status, "APPROVED"), inArray(purRequests.status, ["APPROVED", "CONVERTED"])))
    .orderBy(asc(purPcs.createdAt), asc(purPcs.pcsNo));
  return rows.map((r) => ({
    pcsId: r.pcs.id,
    pcsNo: r.pcs.pcsNo,
    requestNo: r.requestNo,
    title: r.title,
    vendorName: r.vendorName,
    vendorPaise: r.pcs.vendorCostPaise ?? beforeGst(r.q),
    acdriPaise: r.pcs.acdriCostPaise,
    marginPct: r.marginPct != null ? Number(r.marginPct) : null,
  }));
}
