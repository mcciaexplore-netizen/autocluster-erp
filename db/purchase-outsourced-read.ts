/**
 * Outsourced work on a project, read from Purchase for the Invoicing panel of the project page (MOM: "outsourced work on this project").
 * Read only: Purchase owns every figure here. A purchase request belongs to a project when it names the project, or the enquiry the
 * project came from (Purchase > Requests > "Project or enquiry"). Kept free of Next.js imports.
 */
import { asc, eq, inArray, or } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { vendors } from "./schema";
import { purOrders, purPcs, purQuotes, purRequests } from "./schema-purchase";

export interface OutsourcedOrder {
  id: string;
  poNo: string;
  status: string;
  vendorName: string;
  totalPaise: number;
}

export interface OutsourcedRequest {
  id: string;
  requestNo: string;
  title: string;
  status: string;
  deptCode: string;
  requestedBy: string | null;
  pcs: {
    id: string;
    pcsNo: string;
    status: string;
    /** The supplier chosen on the statement, when one is chosen. */
    vendorName: string | null;
    customerName: string | null;
    projectCostPaise: number | null;
    vendorCostPaise: number | null;
    acdriCostPaise: number | null;
  } | null;
  orders: OutsourcedOrder[];
}

/** The purchase requests linked to this project (or its enquiry), oldest first, with the statement and the orders made from each. */
export async function outsourcedOnProject(db: DB | Tx, link: { projectId: string | null; leadId: string | null }): Promise<OutsourcedRequest[]> {
  const mine = [...(link.projectId ? [eq(purRequests.projectId, link.projectId)] : []), ...(link.leadId ? [eq(purRequests.leadId, link.leadId)] : [])];
  if (!mine.length) return [];
  const requests = await db
    .select({ id: purRequests.id, requestNo: purRequests.requestNo, title: purRequests.title, status: purRequests.status, deptCode: purRequests.deptCode, requestedBy: purRequests.requestedBy })
    .from(purRequests)
    .where(or(...mine))
    .orderBy(asc(purRequests.createdAt), asc(purRequests.requestNo));
  if (!requests.length) return [];
  const ids = requests.map((r) => r.id);
  const [pcsRows, orderRows] = await Promise.all([
    db
      .select({
        requestId: purPcs.requestId, id: purPcs.id, pcsNo: purPcs.pcsNo, status: purPcs.status, customerName: purPcs.customerName,
        projectCostPaise: purPcs.projectCostPaise, vendorCostPaise: purPcs.vendorCostPaise, acdriCostPaise: purPcs.acdriCostPaise, vendorName: vendors.name,
      })
      .from(purPcs)
      .leftJoin(purQuotes, eq(purQuotes.id, purPcs.chosenQuoteId))
      .leftJoin(vendors, eq(vendors.id, purQuotes.vendorId))
      .where(inArray(purPcs.requestId, ids)),
    db
      .select({ requestId: purOrders.requestId, id: purOrders.id, poNo: purOrders.poNo, status: purOrders.status, totalPaise: purOrders.totalPaise, vendorName: vendors.name })
      .from(purOrders)
      .innerJoin(vendors, eq(vendors.id, purOrders.vendorId))
      .where(inArray(purOrders.requestId, ids))
      .orderBy(asc(purOrders.createdAt), asc(purOrders.poNo)),
  ]);
  return requests.map((r) => {
    const p = pcsRows.find((x) => x.requestId === r.id);
    return {
      ...r,
      pcs: p
        ? { id: p.id, pcsNo: p.pcsNo, status: p.status, vendorName: p.vendorName, customerName: p.customerName, projectCostPaise: p.projectCostPaise, vendorCostPaise: p.vendorCostPaise, acdriCostPaise: p.acdriCostPaise }
        : null,
      orders: orderRows.filter((o) => o.requestId === r.id).map(({ requestId: _ignored, ...o }) => o),
    };
  });
}
