/**
 * The vendor request a submitter files together with a request ("Can't find your vendor? Request to add
 * them"): written in the SAME transaction as the request, so a failure saves neither. Finance's review of
 * it (approve / send back) is the vendor-review worker's; this file only creates and corrects the
 * submitter's own side (ported from the submit and edit routes of the original).
 *
 * Every function takes the organisation id and filters on it; the request id must already be checked as
 * belonging to it by the caller (the request writer locks and loads the request first).
 */
import { and, eq } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { paRequests, paVendorRequests } from "../schema-payadv";
import { writeAudit } from "./audit-writer";

export interface VendorRequestInput {
  requestedName: string;
  requestedAddress: string;
  requestedGstin: string | null;
  requestedVendorEmail: string;
  msmeStatus: string;
  /** The stored address of the optional MSME document (already verified against storage by the caller). */
  msmeDocumentUrl: string | null;
  msmeDocumentType: string | null;
  /** When the MSME request email was sent from the form ("Send Email"), as an ISO string; invalid text is ignored. */
  msmeEmailSentAt: string | null;
  msmeEmailMessageId: string | null;
}

export interface VendorRequestActor {
  name: string;
  email: string;
  userId: string | null;
  ip: string | null;
}

const asDate = (value: string | null): Date | null => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Creates the vendor request for a request, links it as the request's pending vendor request and writes the
 * VENDOR_REQUEST_SUBMITTED audit row. The request row must exist (vendor_requests.request_id is NOT NULL),
 * which is why this runs after the request insert, in the same transaction.
 */
export async function createVendorRequest(tx: DB | Tx, orgId: string, requestId: string, input: VendorRequestInput, actor: VendorRequestActor, details: Record<string, unknown> = {}): Promise<string> {
  const [row] = await tx
    .insert(paVendorRequests)
    .values({
      orgId,
      requestId,
      requestedName: input.requestedName,
      requestedAddress: input.requestedAddress,
      requestedGstin: input.requestedGstin,
      requestedVendorEmail: input.requestedVendorEmail,
      msmeStatus: input.msmeStatus,
      msmeDocumentUrl: input.msmeDocumentUrl,
      msmeDocumentType: input.msmeDocumentType,
      requestedByName: actor.name,
      requestedByEmail: actor.email,
      msmeEmailSentAt: asDate(input.msmeEmailSentAt),
      msmeEmailMessageId: input.msmeEmailMessageId,
    })
    .returning({ id: paVendorRequests.id });
  await tx.update(paRequests).set({ pendingVendorRequestId: row.id }).where(and(eq(paRequests.id, requestId), eq(paRequests.orgId, orgId)));
  await writeAudit(tx, { orgId, requestId, vendorRequestId: row.id, action: "VENDOR_REQUEST_SUBMITTED", actor: actor.name, actorUserId: actor.userId, ip: actor.ip, details: { requestedName: input.requestedName, ...details } });
  return row.id;
}

/**
 * A correction of the vendor request Finance sent back: the same row is updated in place (never a second
 * one) and its sent-back markers are cleared, because it is live for review again.
 */
export async function correctVendorRequest(tx: DB | Tx, orgId: string, requestId: string, vendorRequestId: string, input: VendorRequestInput, actor: VendorRequestActor): Promise<void> {
  const updated = await tx
    .update(paVendorRequests)
    .set({
      requestedName: input.requestedName,
      requestedAddress: input.requestedAddress,
      requestedGstin: input.requestedGstin,
      requestedVendorEmail: input.requestedVendorEmail,
      msmeStatus: input.msmeStatus,
      msmeDocumentUrl: input.msmeDocumentUrl,
      msmeDocumentType: input.msmeDocumentType,
      msmeEmailSentAt: asDate(input.msmeEmailSentAt),
      msmeEmailMessageId: input.msmeEmailMessageId,
      sentBackAt: null,
      sentBackBy: null,
      sentBackRemarks: null,
    })
    .where(and(eq(paVendorRequests.id, vendorRequestId), eq(paVendorRequests.orgId, orgId), eq(paVendorRequests.requestId, requestId)))
    .returning({ id: paVendorRequests.id });
  if (!updated.length) throw new Error("The vendor request does not belong to this request.");
  await writeAudit(tx, { orgId, requestId, vendorRequestId, action: "VENDOR_REQUEST_SUBMITTED", actor: actor.name, actorUserId: actor.userId, ip: actor.ip, details: { requestedName: input.requestedName, resubmission: true } });
}

/**
 * The submitter switched away from the pending vendor request on resubmission (picked a real vendor instead):
 * it is detached from the request so a later approval cannot overwrite the vendor the request now uses. The
 * vendor request row itself stays for the audit trail.
 */
export async function detachVendorRequest(tx: DB | Tx, orgId: string, requestId: string): Promise<void> {
  await tx.update(paRequests).set({ pendingVendorRequestId: null }).where(and(eq(paRequests.id, requestId), eq(paRequests.orgId, orgId)));
}
