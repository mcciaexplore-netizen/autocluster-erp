/**
 * The Recommending Authority's actions and the approval levels' actions on a request (port of the original
 * lib/advice/authority-actions.ts, authority-token.ts and the confirm-identity route), for one organisation.
 *
 * Two ways in, one set of rules:
 *  - "LINK": the emailed link (the secret token finds the request; the organisation is the request's own).
 *    The visitor must also have confirmed their e-mail address (the original's identity gate); this file
 *    REFUSES (403) without it, so the gate is enforced on the server, not only on the page.
 *  - "LOGIN": a signed-in authority acting on a request addressed to the authority they are linked to.
 *
 * Every action locks the request row FOR UPDATE inside one transaction, then checks the original's rules after
 * the lock: the request is SUBMITTED, the authority has not already recommended it or sent it back, the link has
 * not expired (LINK only) and, when the caller says which submission round it was looking at, that it is still
 * that round (a resubmission in between must be reviewed again). Two simultaneous clicks: exactly one wins, the
 * other gets "already recommended". The audit row is written in the same transaction; e-mails are sent by the
 * caller AFTER the commit.
 *
 * Approval levels (the extra APPROVAL steps of the request's plan): `decideApprovalLevel` records the decision with
 * `recordApproval` and applies its effect (send back / reject) with the shared state writer in the SAME transaction.
 */
import { and, count, eq, gte } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { paAttachments, paAuditLog, paAuthorities, paDocumentRules, paOrganizations, paRequests, type PaAuthority, type PaOrganization, type PaRequest } from "../schema-payadv";
import { authorityActionError, AUTHORITY_LINK_EXPIRED_MESSAGE, REVISION_CHANGED_MESSAGE } from "../../lib/payadv/dashboard/authority-state";
import { IDENTITY_ATTEMPT_LIMIT, IDENTITY_ATTEMPT_WINDOW_MS, emailsMatch } from "../../lib/payadv/dashboard/authority-identity";
import { documentLabelFor, type PaymentMode } from "../../lib/payadv/document-identity";
import { readOrgSettings } from "../../lib/payadv/org-settings";
import { authorityIdentityConfirmSchema } from "../../lib/payadv/validation/finance-actions";
import { DOC_TYPE_NAMES } from "../../lib/payadv/attachments/document-rules";
import { recordApproval, type ApprovalDecision, type RecordedApproval } from "./approval-writer";
import { writeAudit } from "./audit-writer";
import { RequestActionError, loadRequestTypeLabels, lockRequest, rejectRequest, sendBackRequest, type PaActor, type SentBack } from "./request-state-writer";

/** The same words for an unknown link, an expired one and one of another organisation: nothing about the request is given away. */
export const INVALID_LINK_MESSAGE = "This link is not valid or has expired. Please contact the Accounts department.";
export const IDENTITY_REQUIRED_MESSAGE = "Please confirm your email address first.";
export const EXECUTIVE_READ_ONLY_MESSAGE = "The executive dashboard is read-only.";

export type AuthorityAccess =
  | { via: "LINK"; token: string; /** Has this visitor confirmed their e-mail (a valid identity cookie)? Enforced here. */ identityConfirmed: boolean }
  | { via: "LOGIN"; orgId: string; requestId: string; authorityId: string };

interface Common {
  access: AuthorityAccess;
  /** Who is acting. Required for LOGIN; for LINK it is the authority's own name. */
  actor?: PaActor;
  ip?: string | null;
  /** The submission round the page was showing; a different round now means the request changed meanwhile. */
  expectedRevision?: number;
  now?: Date;
}

const asDocumentLabel = (r: Pick<PaRequest, "paymentMode">, labels: Awaited<ReturnType<typeof loadRequestTypeLabels>>) => documentLabelFor(r.paymentMode as PaymentMode, labels);

/** Finds and locks the request the authority is acting on and applies the original's checks. Throws RequestActionError (404 / 403 / 409). */
async function lockForAuthority(tx: Tx, c: Common): Promise<PaRequest> {
  const now = c.now ?? new Date();
  let row: PaRequest | undefined;
  if (c.access.via === "LINK") {
    if (!c.access.token) throw new RequestActionError(INVALID_LINK_MESSAGE, 404);
    [row] = await tx.select().from(paRequests).where(eq(paRequests.authorityToken, c.access.token)).for("update");
    if (!row) throw new RequestActionError(INVALID_LINK_MESSAGE, 404);
    if (!c.access.identityConfirmed) throw new RequestActionError(IDENTITY_REQUIRED_MESSAGE, 403);
  } else {
    const a = c.access;
    if (!c.actor) throw new RequestActionError("Please sign in again.", 403);
    [row] = await tx
      .select()
      .from(paRequests)
      .where(and(eq(paRequests.id, a.requestId), eq(paRequests.orgId, a.orgId), eq(paRequests.recommendingAuthorityId, a.authorityId)))
      .for("update");
    if (!row) throw new RequestActionError("Not found", 404);
  }
  const labels = await loadRequestTypeLabels(tx, row.orgId);
  const error = authorityActionError(row, { now, via: c.access.via, documentLabel: asDocumentLabel(row, labels) });
  // An expired, unused link answers like an unknown one.
  if (error === AUTHORITY_LINK_EXPIRED_MESSAGE) throw new RequestActionError(INVALID_LINK_MESSAGE, 404);
  if (error) throw new RequestActionError(error, 409);
  if (c.expectedRevision !== undefined && c.expectedRevision !== row.revisionCount) throw new RequestActionError(REVISION_CHANGED_MESSAGE, 409);
  return row;
}

async function actorFor(tx: Tx, c: Common, row: PaRequest): Promise<PaActor> {
  if (c.access.via === "LOGIN") return c.actor!;
  const [authority] = await tx.select({ name: paAuthorities.name }).from(paAuthorities).where(and(eq(paAuthorities.id, row.recommendingAuthorityId), eq(paAuthorities.orgId, row.orgId)));
  return { name: authority?.name ?? "Recommending Authority", memberId: null, userId: null };
}

async function orgOf(tx: Tx, orgId: string): Promise<PaOrganization> {
  const [org] = await tx.select().from(paOrganizations).where(eq(paOrganizations.id, orgId));
  if (!org) throw new RequestActionError("Not found", 404);
  return org;
}

export interface Recommended {
  request: PaRequest;
  org: PaOrganization;
  actorName: string;
  recommendedAt: Date;
}

/**
 * RECOMMEND: sets authority_approved_at and writes AUTHORITY_APPROVED. The request then waits for its first
 * extra approval level if the plan has one, otherwise for Finance (the stage is derived, see lib/payadv/pipeline.ts).
 * The caller sends notifySubmissionRecommended after commit.
 */
export async function recommendRequest(db: DB, input: Common): Promise<Recommended> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const row = await lockForAuthority(tx, { ...input, now });
    const actor = await actorFor(tx, input, row);
    const [request] = await tx
      .update(paRequests)
      .set({ authorityApprovedAt: now, updatedAt: now })
      .where(and(eq(paRequests.id, row.id), eq(paRequests.orgId, row.orgId)))
      .returning();
    await writeAudit(tx, { orgId: row.orgId, requestId: row.id, action: "AUTHORITY_APPROVED", actor: actor.name, actorUserId: actor.userId, ip: input.ip, details: { via: input.access.via, revision: row.revisionCount } });
    return { request, org: await orgOf(tx, row.orgId), actorName: actor.name, recommendedAt: now };
  });
}

export interface AuthoritySentBack extends SentBack {
  org: PaOrganization;
  actorName: string;
}

/** SEND BACK with remarks (the original "reject" route): the shared send-back, marked as the authority's. The caller sends notifySentBack after commit. */
export async function sendBackByAuthority(db: DB, input: Common & { remarks: string }): Promise<AuthoritySentBack> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const row = await lockForAuthority(tx, { ...input, now });
    const actor = await actorFor(tx, input, row);
    const org = await orgOf(tx, row.orgId);
    const sent = await sendBackRequest(tx, { orgId: row.orgId, requestId: row.id, actor, remarks: input.remarks, settings: readOrgSettings(org.settings), now, byAuthority: true, ip: input.ip, details: { via: input.access.via } });
    return { ...sent, org, actorName: actor.name };
  });
}

export interface AuthorityRejected {
  request: PaRequest;
  org: PaOrganization;
  actorName: string;
}

/** REJECT (final): closes the request for good. An executive authority cannot (the original "DG Executive Dashboard is read-only"). The caller sends notifySubmissionRejected after commit. */
export async function rejectByAuthority(db: DB, input: Common & { remarks: string }): Promise<AuthorityRejected> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const row = await lockForAuthority(tx, { ...input, now });
    const [authority] = await tx.select({ isExecutive: paAuthorities.isExecutive }).from(paAuthorities).where(and(eq(paAuthorities.id, row.recommendingAuthorityId), eq(paAuthorities.orgId, row.orgId)));
    if (authority?.isExecutive) throw new RequestActionError(EXECUTIVE_READ_ONLY_MESSAGE, 403);
    const actor = await actorFor(tx, input, row);
    const request = await rejectRequest(tx, { orgId: row.orgId, requestId: row.id, actor, remarks: input.remarks, now, ip: input.ip, details: { via: input.access.via } });
    return { request, org: await orgOf(tx, row.orgId), actorName: actor.name };
  });
}

// ---------------------------------------------------------------------------------------------
// Approval levels
// ---------------------------------------------------------------------------------------------

export interface LevelDecisionInput {
  orgId: string;
  requestId: string;
  stageId: string;
  decision: ApprovalDecision;
  /** The signed-in person who is an assigned approver of the level (recordApproval checks it). */
  actor: PaActor & { memberId: string };
  remarks?: string | null;
  ip?: string | null;
  expectedRevision?: number;
  now?: Date;
}

export interface LevelDecided {
  request: PaRequest;
  org: PaOrganization;
  recorded: RecordedApproval;
  /** Set when the level sent the request back (the caller e-mails the submitter with its edit link). */
  sentBack: SentBack | null;
  /** True when the level rejected the request for good. */
  rejected: boolean;
}

/**
 * One approval level decides (approve, send back or reject): the decision row, the audit row and, for send back /
 * reject, the same state change the original makes, all in ONE transaction. Approving only records it: the request
 * waits on the next step, derived from the plan (another level, or Finance).
 */
export async function decideApprovalLevel(db: DB, input: LevelDecisionInput): Promise<LevelDecided> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const locked = await lockRequest(tx, input.orgId, input.requestId);
    if (input.expectedRevision !== undefined && input.expectedRevision !== locked.revisionCount) throw new RequestActionError(REVISION_CHANGED_MESSAGE, 409);
    const org = await orgOf(tx, input.orgId);
    let recorded: RecordedApproval;
    try {
      recorded = await recordApproval(tx, { orgId: input.orgId, request: { id: input.requestId }, stageId: input.stageId, decision: input.decision, actor: { memberId: input.actor.memberId, name: input.actor.name }, remarks: input.remarks });
    } catch (e) {
      // recordApproval refuses with a plain UserFacingError; the state of the request is "not in the right state" (409).
      if (e instanceof RequestActionError) throw e;
      throw new RequestActionError(e instanceof Error ? e.message : "This could not be recorded.", 409);
    }
    const level = { approvalLevel: recorded.stage.name, position: recorded.stage.position, revision: recorded.revision };
    let sentBack: SentBack | null = null;
    let rejected = false;
    const remarks = (input.remarks ?? "").trim();
    if (recorded.effect.kind === "SEND_BACK") {
      sentBack = await sendBackRequest(tx, { orgId: input.orgId, requestId: input.requestId, actor: input.actor, remarks, settings: readOrgSettings(org.settings), now, ip: input.ip, details: level });
    } else if (recorded.effect.kind === "REJECT") {
      await rejectRequest(tx, { orgId: input.orgId, requestId: input.requestId, actor: input.actor, remarks, now, ip: input.ip, details: level });
      rejected = true;
    } else {
      await writeAudit(tx, { orgId: input.orgId, requestId: input.requestId, action: "APPROVAL_LEVEL_APPROVED", actor: input.actor.name, actorUserId: input.actor.userId, ip: input.ip, details: { ...level, remarks: remarks || null } });
    }
    const request = await lockRequest(tx, input.orgId, input.requestId);
    return { request, org, recorded, sentBack, rejected };
  });
}

// ---------------------------------------------------------------------------------------------
// The emailed link: what the page shows, and the identity gate
// ---------------------------------------------------------------------------------------------

export type AuthorityLinkState = "OPEN" | "RECOMMENDED" | "SENT_BACK" | "REJECTED" | "EXPIRED" | "UNAVAILABLE";

export interface AuthorityLinkView {
  request: PaRequest;
  org: PaOrganization;
  authority: Pick<PaAuthority, "id" | "name" | "isExecutive"> | null;
  documents: { id: string; fileName: string; docType: string; label: string }[];
  state: AuthorityLinkState;
}

/**
 * The request behind an emailed link, with its organisation, authority and documents, or null for an unknown token.
 * The organisation is read from the request row (never from a cookie or the address). `state` says what the page
 * shows: the form (OPEN), a banner for what was already done, or "expired" / "unavailable".
 */
export async function loadAuthorityLink(db: DB | Tx, token: string, now: Date = new Date()): Promise<AuthorityLinkView | null> {
  if (!token) return null;
  const [request] = await db.select().from(paRequests).where(eq(paRequests.authorityToken, token));
  if (!request) return null;
  const [org] = await db.select().from(paOrganizations).where(eq(paOrganizations.id, request.orgId));
  if (!org) return null;
  const [authority] = await db
    .select({ id: paAuthorities.id, name: paAuthorities.name, isExecutive: paAuthorities.isExecutive })
    .from(paAuthorities)
    .where(and(eq(paAuthorities.id, request.recommendingAuthorityId), eq(paAuthorities.orgId, request.orgId)));
  const [files, rules] = await Promise.all([
    db.select().from(paAttachments).where(and(eq(paAttachments.requestId, request.id), eq(paAttachments.orgId, request.orgId))).orderBy(paAttachments.uploadedAt),
    db.select({ docType: paDocumentRules.docType, label: paDocumentRules.label }).from(paDocumentRules).where(and(eq(paDocumentRules.orgId, request.orgId), eq(paDocumentRules.requestType, request.requestType))),
  ]);
  const labelOf = (docType: string) => rules.find((r) => r.docType === docType)?.label ?? DOC_TYPE_NAMES[docType] ?? docType;
  const error = authorityActionError(request, { now, via: "LINK" });
  const state: AuthorityLinkState =
    request.status === "REJECTED" ? "REJECTED"
    : request.authorityApprovedAt ? "RECOMMENDED"
    : request.authorityRejectedAt ? "SENT_BACK"
    : error === AUTHORITY_LINK_EXPIRED_MESSAGE ? "EXPIRED"
    : error ? "UNAVAILABLE"
    : "OPEN";
  return { request, org, authority: authority ?? null, documents: files.map((f) => ({ id: f.id, fileName: f.fileName, docType: f.docType, label: labelOf(f.docType) })), state };
}

/**
 * One attachment of the request behind a link (never one of another request or organisation), or null. An expired link
 * serves nothing (the same generic answer as an unknown one); a link already used still shows the documents it was about.
 */
export async function loadAuthorityLinkAttachment(db: DB, token: string, attachmentId: string, now: Date = new Date()) {
  if (!token || !/^[0-9a-f-]{36}$/i.test(attachmentId)) return null;
  const [request] = await db.select({ id: paRequests.id, orgId: paRequests.orgId, expiresAt: paRequests.authorityTokenExpiresAt, approvedAt: paRequests.authorityApprovedAt, rejectedAt: paRequests.authorityRejectedAt }).from(paRequests).where(eq(paRequests.authorityToken, token));
  if (!request) return null;
  if (request.expiresAt && request.expiresAt.getTime() <= now.getTime() && !request.approvedAt && !request.rejectedAt) return null;
  const [file] = await db.select().from(paAttachments).where(and(eq(paAttachments.id, attachmentId), eq(paAttachments.requestId, request.id), eq(paAttachments.orgId, request.orgId)));
  return file ?? null;
}

export const IDENTITY_FAILED_ACTION = "AUTHORITY_IDENTITY_CHECK_FAILED";
export const IDENTITY_MISMATCH_MESSAGE = "That email doesn't match our records for this recommendation.";
export const IDENTITY_UNAVAILABLE_MESSAGE = "Identity confirmation isn't available for this recommendation right now. Please contact the Accounts department.";
export const IDENTITY_LOCKED_MESSAGE = "Too many attempts. Please try again in 15 minutes.";

/**
 * The identity gate of the emailed link (the original confirm-identity route, in its order): the link must be
 * valid (404) and still actionable (409), fewer than 5 failed tries in the last 15 minutes for THIS request (429:
 * even the right address is refused while locked), the address well formed (400), the authority must have an
 * address on file (503, not counted as a try), and it must match (401; every wrong try writes its own audit row).
 * Returns the request id on success; the route then sets the signed cookie. Never says what the right address is.
 */
export async function confirmAuthorityIdentity(db: DB, input: { token: string; email: unknown; ip?: string | null; now?: Date }): Promise<{ requestId: string; orgId: string }> {
  const now = input.now ?? new Date();
  if (!input.token) throw new RequestActionError(INVALID_LINK_MESSAGE, 404);
  const [request] = await db.select().from(paRequests).where(eq(paRequests.authorityToken, input.token));
  if (!request) throw new RequestActionError(INVALID_LINK_MESSAGE, 404);
  const labels = await loadRequestTypeLabels(db, request.orgId);
  const error = authorityActionError(request, { now, via: "LINK", documentLabel: asDocumentLabel(request, labels) });
  if (error === AUTHORITY_LINK_EXPIRED_MESSAGE) throw new RequestActionError(INVALID_LINK_MESSAGE, 404);
  if (error) throw new RequestActionError(error, 409);

  const windowStart = new Date(now.getTime() - IDENTITY_ATTEMPT_WINDOW_MS);
  const [{ n: recentFailures }] = await db
    .select({ n: count() })
    .from(paAuditLog)
    .where(and(eq(paAuditLog.orgId, request.orgId), eq(paAuditLog.requestId, request.id), eq(paAuditLog.action, IDENTITY_FAILED_ACTION), gte(paAuditLog.createdAt, windowStart)));
  if (recentFailures >= IDENTITY_ATTEMPT_LIMIT) throw new RequestActionError(IDENTITY_LOCKED_MESSAGE, 429);

  const parsed = authorityIdentityConfirmSchema.safeParse({ email: input.email });
  if (!parsed.success) throw new RequestActionError(parsed.error.issues[0]?.message ?? "Enter a valid email address", 400);

  const [authority] = await db.select({ email: paAuthorities.email }).from(paAuthorities).where(and(eq(paAuthorities.id, request.recommendingAuthorityId), eq(paAuthorities.orgId, request.orgId)));
  if (!authority?.email?.trim()) throw new RequestActionError(IDENTITY_UNAVAILABLE_MESSAGE, 503);

  if (!emailsMatch(parsed.data.email, authority.email)) {
    await writeAudit(db, { orgId: request.orgId, requestId: request.id, action: IDENTITY_FAILED_ACTION, actor: "Unverified visitor", ip: input.ip, details: { attemptedEmail: parsed.data.email } });
    throw new RequestActionError(IDENTITY_MISMATCH_MESSAGE, 401);
  }
  return { requestId: request.id, orgId: request.orgId };
}
