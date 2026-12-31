/**
 * Who may open a file that a purchase form keeps (uploaded with the same drag-and-drop box as the CRM files, so its kind alone says
 * nothing about it): the agreement of a vendor follows Purchase > Vendors (purchase.vendors). Returns null when no purchase form uses
 * the file (the caller then goes on with its own rules), otherwise whether this person may open it. A fixed-rate contract's file opens for anyone who sees Purchase. A file a vendor sent back with its answer to a vendor enquiry, and the design files that go with one, open for anyone who sees Purchase. A request's files follow the request:
 * whoever may see the request may open them. Called from lib/file-access.ts.
 */
import { eq, or, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { purEnquiryFiles, purEnquiryVendors, purGrns, purOrders, purQuotes, purRequestFiles, purRequests, purVendorContracts, purVendorProfiles } from "@/db/schema-purchase";
import { can, type Grants } from "@/lib/auth/can";
import { mayViewRequest, requestScopeOf } from "./access";

type Me = { id: string; grants: Grants; teamMemberId: string };

export async function mayOpenPurchaseFile(db: DB, me: Me, fileId: string): Promise<boolean | null> {
  const [agreement] = await db.select({ id: purVendorProfiles.vendorId }).from(purVendorProfiles).where(eq(purVendorProfiles.agreementFileId, fileId)).limit(1);
  let used = false;
  if (agreement) {
    used = true;
    if (can(me, "purchase.vendors")) return true;
  }
  const [contract] = await db.select({ id: purVendorContracts.id }).from(purVendorContracts).where(eq(purVendorContracts.fileId, fileId)).limit(1);
  if (contract) {
    used = true;
    if (can(me, "purchase.view")) return true;
  }
  const [answer] = await db.select({ id: purEnquiryVendors.id }).from(purEnquiryVendors).where(eq(purEnquiryVendors.replyFileId, fileId)).limit(1);
  if (answer) {
    used = true;
    if (can(me, "purchase.view")) return true;
  }
  const [design] = await db.select({ id: purEnquiryFiles.enquiryId }).from(purEnquiryFiles).where(eq(purEnquiryFiles.fileId, fileId)).limit(1);
  if (design) {
    used = true;
    if (can(me, "purchase.view")) return true;
  }
  const asked = [
    // A vendor's order: its files follow the order's department, as the order page does.
    ...(await db.select({ deptCode: purOrders.deptCode, requestedBy: purOrders.createdBy }).from(purOrders).where(sql`${fileId}::uuid = any(${purOrders.fileIds})`)),
    ...(await db
      .select({ deptCode: purRequests.deptCode, requestedBy: purRequests.requestedBy })
      .from(purRequestFiles)
      .innerJoin(purRequests, eq(purRequests.id, purRequestFiles.requestId))
      .where(eq(purRequestFiles.fileId, fileId))),
    // A vendor's quotation file follows its request (the head of department who approves the PCS needs to open it).
    ...(await db
      .select({ deptCode: purRequests.deptCode, requestedBy: purRequests.requestedBy })
      .from(purQuotes)
      .innerJoin(purRequests, eq(purRequests.id, purQuotes.requestId))
      .where(eq(purQuotes.fileId, fileId))),
    // A goods receipt's challan and inspection files follow the receipt's department (the person who received the goods sees their own).
    ...(await db
      .select({ deptCode: purGrns.deptCode, requestedBy: purGrns.receivedBy })
      .from(purGrns)
      .where(or(eq(purGrns.challanFileId, fileId), eq(purGrns.inspectionFileId, fileId)))),
  ];
  if (asked.length) {
    used = true;
    const scope = requestScopeOf(me);
    if (asked.some((r) => mayViewRequest(scope, r))) return true;
  }
  return used ? false : null;
}
