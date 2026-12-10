/**
 * Vendor Addition Requests: what the page shows (the original's app/admin/vendor-requests/page.tsx).
 * Two tabs: "New Requests" (every vendor request of the organisation, newest first, with the possible
 * duplicate warning for the pending ones) and "Historical Review" (regular Payment Advices whose payee has
 * no vendor link). Every loader checks `vendors.manage` and reads only the person's own organisation.
 * The MSME document's storage address never leaves the server: the page only learns that one exists.
 */
import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { pendingVendorRequestCount, vendorReviewCount, vendorReviewQueueWhere } from "@/db/payadv/vendor-review-writer";
import { paRequests, paVendorRequests, paVendors } from "@/db/schema-payadv";
import { requestScopeWhere } from "@/lib/payadv/access/request-scope";
import { needPa } from "@/lib/payadv/context";
import { findPossibleDuplicateVendors, isDetachedRequest, needsMsmeFollowUp, vendorRequestState, type VendorRequestState } from "@/lib/payadv/vendor-review/vendor-requests";

export type VendorRequestsTab = "requests" | "review";

export interface VendorRequestRow {
  id: string;
  requestedName: string;
  requestedAddress: string;
  requestedGstin: string | null;
  requestedVendorEmail: string;
  msmeStatus: string | null;
  hasMsmeDocument: boolean;
  msmeEmailSentAt: Date | null;
  requestedByName: string;
  requestedByEmail: string;
  state: VendorRequestState;
  sentBackRemarks: string | null;
  createdAt: Date;
  /** The Payment Advice the request belongs to, and its number (null when it cannot be read). */
  requestId: string;
  adviceNo: string | null;
  /** True when the Payment Advice no longer points at this request (pending only). */
  detached: boolean;
  /** True when it is pending and has no MSME document on file. */
  msmeFollowUp: boolean;
  /** Possible existing vendors for a pending request, best match first. */
  duplicates: { companyName: string; score: number }[];
}

export interface ReviewRow {
  id: string;
  serialNo: string;
  payeeName: string;
  payeeAddress: string;
  amount: string;
  formDate: string;
  submittedAt: Date;
}

export async function getVendorRequestsPage(sp: Record<string, string | string[] | undefined>) {
  await connection();
  const ctx = await needPa("vendors.manage");
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: VendorRequestsTab = rawTab === "review" ? "review" : "requests";
  const orgId = ctx.org.id;

  const [requests, activeVendors, reviewRows] = await Promise.all([
    db
      .select({
        id: paVendorRequests.id,
        requestedName: paVendorRequests.requestedName,
        requestedAddress: paVendorRequests.requestedAddress,
        requestedGstin: paVendorRequests.requestedGstin,
        requestedVendorEmail: paVendorRequests.requestedVendorEmail,
        msmeStatus: paVendorRequests.msmeStatus,
        msmeDocumentUrl: paVendorRequests.msmeDocumentUrl,
        msmeEmailSentAt: paVendorRequests.msmeEmailSentAt,
        requestedByName: paVendorRequests.requestedByName,
        requestedByEmail: paVendorRequests.requestedByEmail,
        approvedAt: paVendorRequests.approvedAt,
        sentBackAt: paVendorRequests.sentBackAt,
        sentBackRemarks: paVendorRequests.sentBackRemarks,
        createdAt: paVendorRequests.createdAt,
        requestId: paVendorRequests.requestId,
        adviceNo: paRequests.serialNo,
        advicePendingRequestId: paRequests.pendingVendorRequestId,
      })
      .from(paVendorRequests)
      .leftJoin(paRequests, and(eq(paRequests.id, paVendorRequests.requestId), eq(paRequests.orgId, orgId)))
      .where(eq(paVendorRequests.orgId, orgId))
      .orderBy(desc(paVendorRequests.createdAt), desc(paVendorRequests.id)),
    db.select({ id: paVendors.id, companyName: paVendors.companyName }).from(paVendors).where(and(eq(paVendors.orgId, orgId), eq(paVendors.isActive, true))),
    db
      .select({
        id: paRequests.id,
        serialNo: paRequests.serialNo,
        payeeName: paRequests.payeeName,
        payeeAddress: paRequests.payeeAddress,
        amount: paRequests.amount,
        formDate: paRequests.formDate,
        submittedAt: paRequests.submittedAt,
      })
      .from(paRequests)
      .where(vendorReviewQueueWhere(orgId, requestScopeWhere(ctx)))
      .orderBy(asc(paRequests.submittedAt), asc(paRequests.serialNo)),
  ]);

  const rows: VendorRequestRow[] = requests.map((r) => {
    const state = vendorRequestState(r);
    const hasMsmeDocument = !!r.msmeDocumentUrl;
    return {
      id: r.id,
      requestedName: r.requestedName,
      requestedAddress: r.requestedAddress,
      requestedGstin: r.requestedGstin,
      requestedVendorEmail: r.requestedVendorEmail,
      msmeStatus: r.msmeStatus,
      hasMsmeDocument,
      msmeEmailSentAt: r.msmeEmailSentAt,
      requestedByName: r.requestedByName,
      requestedByEmail: r.requestedByEmail,
      state,
      sentBackRemarks: r.sentBackRemarks,
      createdAt: r.createdAt,
      requestId: r.requestId,
      adviceNo: r.adviceNo,
      detached: isDetachedRequest(r, r.advicePendingRequestId),
      msmeFollowUp: needsMsmeFollowUp(r, hasMsmeDocument),
      duplicates: state === "Pending" ? findPossibleDuplicateVendors(r.requestedName, activeVendors).map((d) => ({ companyName: d.vendor.companyName, score: d.score })) : [],
    };
  });

  return {
    tab,
    rows,
    reviewRows: reviewRows as ReviewRow[],
    pendingCount: rows.filter((r) => r.state === "Pending").length,
    msmeFollowUpCount: rows.filter((r) => r.msmeFollowUp).length,
  };
}

/** The numbers behind the Vendors tab badge and the Finance dashboard's review card, for a person who may manage vendors. */
export async function getVendorWorkCounts() {
  await connection();
  const ctx = await needPa("vendors.manage");
  const [reviewCount, pendingRequests] = await Promise.all([vendorReviewCount(db, ctx.org.id, requestScopeWhere(ctx)), pendingVendorRequestCount(db, ctx.org.id)]);
  return { pendingRequests, reviewCount };
}
