/**
 * The two state changes that take a request OUT of the normal chain, shared by the Recommending
 * Authority, the approval levels and Finance: "send back to the submitter" and "reject for good".
 * Port of the original `performSendBack` (lib/advice/send-back.ts) and `performFinalReject`
 * (lib/advice/reject.ts), so every actor changes the request in exactly one way.
 *
 * Both functions take the caller's TRANSACTION (`Tx`): the row is locked FOR UPDATE, the change and its
 * audit row are written inside it, and the caller commits. The caller sends the e-mail AFTER the
 * commit (an e-mail is a notification, never a gate). Every query filters on the organisation, so a
 * request id of another organisation is "not found".
 *
 * The original's rules, kept:
 *  - send back: an APPROVED request cannot be sent back, a REJECTED one is permanently closed, and once
 *    a payment is recorded against it it can't be sent back (real money has moved). A request that is
 *    already SENT_BACK may be sent back again (Finance does that to give new remarks and a fresh link).
 *  - reject: only while no payment is recorded and the request is not paid (SUBMITTED or SENT_BACK);
 *    the reference number stays assigned for ever; the edit link is switched off.
 * Who may call them (the authority's own request, a Finance permission, an approval level's person) is
 * decided by the caller; this file only guards the state of the request.
 */
import { randomBytes } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import type { Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { paPaymentEntries, paRequestTypes, paRequests, type PaRequest } from "../schema-payadv";
import { documentLabelFor, type PaymentMode, type RequestTypeLabels } from "../../lib/payadv/document-identity";
import type { OrgSettings } from "../../lib/payadv/org-settings";
import { writeAudit } from "./audit-writer";

/** Who is acting: their name as it is written in the audit log and e-mails, and who they are in the system. */
export interface PaActor {
  name: string;
  memberId: string | null;
  userId: string | null;
}

/**
 * A refusal with the HTTP code the original returned for it (404 not found, 409 not in the right state,
 * 403 not allowed, 401 wrong identity, 400 bad input, 429 too many attempts, 503 not available). Pages and actions show
 * `message`; token and API routes also answer `status`.
 */
export class RequestActionError extends UserFacingError {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503 = 409,
  ) {
    super(message);
    this.name = "RequestActionError";
  }
}

export const REQUEST_NOT_FOUND = "This request could not be found. Please refresh the page.";
export const CANNOT_REJECT_MESSAGE = "This submission cannot be rejected because it is already closed or has a payment recorded.";
export const PAYMENT_RECORDED_SEND_BACK_MESSAGE = "This advice already has a payment recorded against it and can no longer be sent back.";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Same as `newAccessToken()` in lib/payadv/server-links.ts (256 bits, URL-safe); kept here so writers never import Next.js. */
const newToken = () => randomBytes(32).toString("base64url");

/** The organisation's own names for its request types (pa_request_types.label), for wording. */
export async function loadRequestTypeLabels(db: Pick<Tx, "select">, orgId: string): Promise<RequestTypeLabels> {
  const rows = await db.select({ type: paRequestTypes.type, label: paRequestTypes.label }).from(paRequestTypes).where(eq(paRequestTypes.orgId, orgId));
  const out: RequestTypeLabels = {};
  for (const r of rows) {
    if (r.type === "PAYMENT_ADVICE" || r.type === "CASH_VOUCHER" || r.type === "REIMBURSEMENT" || r.type === "REFUND") out[r.type] = r.label;
  }
  return out;
}

/** Locks one request of this organisation FOR UPDATE; "not found" (404) when it is not in the organisation. */
export async function lockRequest(tx: Tx, orgId: string, requestId: string): Promise<PaRequest> {
  const [row] = await tx
    .select()
    .from(paRequests)
    .where(and(eq(paRequests.id, requestId), eq(paRequests.orgId, orgId)))
    .for("update");
  if (!row) throw new RequestActionError(REQUEST_NOT_FOUND, 404);
  return row;
}

async function paymentEntryCount(tx: Tx, orgId: string, requestId: string): Promise<number> {
  const [r] = await tx
    .select({ n: count() })
    .from(paPaymentEntries)
    .where(and(eq(paPaymentEntries.orgId, orgId), eq(paPaymentEntries.requestId, requestId)));
  return r?.n ?? 0;
}

export interface SendBackInput {
  orgId: string;
  requestId: string;
  actor: PaActor;
  /** What the submitter should correct (required; the schemas trim it). */
  remarks: string;
  settings: Pick<OrgSettings, "editLinkDays">;
  now?: Date;
  /**
   * True when the Recommending Authority is the one sending it back: authority_rejected_at and
   * authority_remarks are set too (the authority's History tab and "You already sent this back" read them).
   */
  byAuthority?: boolean;
  /** Extra facts for the audit row (e.g. which approval level sent it back). */
  details?: Record<string, unknown>;
  /** The caller's network address, for the audit row. */
  ip?: string | null;
}

export interface SentBack {
  request: PaRequest;
  /** The submitter's one-time edit link token (valid until `editTokenExpiresAt`). */
  editToken: string;
  editTokenExpiresAt: Date;
}

/**
 * Puts the request back in the submitter's hands: status SENT_BACK, sent_back_at, the remarks (shown on
 * the edit link), a fresh edit token valid for `settings.editLinkDays`, and the audit row SENT_BACK.
 * The caller e-mails the submitter AFTER commit with `editLinkPath(editToken)`.
 */
export async function sendBackRequest(tx: Tx, input: SendBackInput): Promise<SentBack> {
  const remarks = input.remarks.trim();
  if (!remarks) throw new RequestActionError("Remarks are required to send an entry back", 400);
  const now = input.now ?? new Date();
  const current = await lockRequest(tx, input.orgId, input.requestId);
  const label = documentLabelFor(current.paymentMode as PaymentMode, await loadRequestTypeLabels(tx, input.orgId));
  if (current.status === "APPROVED") throw new RequestActionError(`An approved ${label} cannot be sent back.`, 409);
  if (current.status === "REJECTED") throw new RequestActionError("A rejected submission is permanently closed.", 409);
  // NEFT's multi-part payments can leave money already paid while the status is still SUBMITTED: sending that
  // back would let the submitter change bill details a real payment was made against.
  if ((await paymentEntryCount(tx, input.orgId, current.id)) > 0) throw new RequestActionError(PAYMENT_RECORDED_SEND_BACK_MESSAGE, 409);

  const editToken = newToken();
  const editTokenExpiresAt = new Date(now.getTime() + input.settings.editLinkDays * DAY_MS);
  const [request] = await tx
    .update(paRequests)
    .set({
      status: "SENT_BACK",
      sentBackAt: now,
      adminRemarks: remarks,
      editToken,
      editTokenExpiresAt,
      ...(input.byAuthority ? { authorityRejectedAt: now, authorityRemarks: remarks } : {}),
      updatedAt: now,
    })
    .where(and(eq(paRequests.id, current.id), eq(paRequests.orgId, input.orgId)))
    .returning();
  await writeAudit(tx, {
    orgId: input.orgId,
    requestId: current.id,
    action: "SENT_BACK",
    actor: input.actor.name,
    actorUserId: input.actor.userId,
    ip: input.ip,
    details: { adminRemarks: remarks, ...input.details },
  });
  return { request, editToken, editTokenExpiresAt };
}

export interface RejectInput {
  orgId: string;
  requestId: string;
  actor: PaActor;
  remarks: string;
  now?: Date;
  details?: Record<string, unknown>;
  /** The caller's network address, for the audit row. */
  ip?: string | null;
}

/**
 * Closes the request for good: status REJECTED, rejected_at / rejected_by / rejection_remarks, the edit
 * link switched off, audit row REJECTED. Refused (409) when the request is already closed (APPROVED /
 * REJECTED) or has a payment recorded, like the original's atomic update. The reference number stays
 * assigned: it is never reused. The caller e-mails the submitter AFTER commit.
 */
export async function rejectRequest(tx: Tx, input: RejectInput): Promise<PaRequest> {
  const remarks = input.remarks.trim();
  if (!remarks) throw new RequestActionError("Remarks are required", 400);
  const now = input.now ?? new Date();
  const current = await lockRequest(tx, input.orgId, input.requestId);
  const open = current.status === "SUBMITTED" || current.status === "SENT_BACK";
  if (!open || current.paymentDoneAt || Number(current.totalPaid) !== 0 || (await paymentEntryCount(tx, input.orgId, current.id)) > 0) {
    throw new RequestActionError(CANNOT_REJECT_MESSAGE, 409);
  }
  const [request] = await tx
    .update(paRequests)
    .set({ status: "REJECTED", rejectedAt: now, rejectedBy: input.actor.name, rejectionRemarks: remarks, editToken: null, editTokenExpiresAt: null, updatedAt: now })
    .where(and(eq(paRequests.id, current.id), eq(paRequests.orgId, input.orgId)))
    .returning();
  await writeAudit(tx, {
    orgId: input.orgId,
    requestId: current.id,
    action: "REJECTED",
    actor: input.actor.name,
    actorUserId: input.actor.userId,
    ip: input.ip,
    details: { remarks, ...input.details },
  });
  return request;
}
