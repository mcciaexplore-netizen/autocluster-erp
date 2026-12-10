/**
 * Third Party Refunds: everything that reads or changes a refund (the port of the original's
 * app/api/refund/submit, lib/advice/refund-resubmit.ts and lib/advice/refund-review.ts).
 *
 * What a refund is here: one row of pa_refund_requests (the request as submitted, numbered REF/<FY>/NNNN
 * inside its own organisation), at most one row of pa_refund_reviews (the Recommending Authority's decision:
 * no row = still waiting), the extra approval levels of the organisation's REFUND workflow as rows of
 * pa_request_approvals, and the older decisions of a refund that was sent back and resubmitted in
 * pa_refund_review_history. Where it stands is worked out in lib/payadv/refund/status.ts.
 *
 * Rules every function here keeps:
 *  - the organisation is part of every condition; ids from the browser are never trusted on their own;
 *  - a change and its audit row are written in ONE transaction, the refund row is locked first, and the
 *    state is read again under the lock, so a double click or two people deciding at once cannot both win;
 *  - emails are NOT sent here: the caller sends them after the transaction has committed (see
 *    lib/payadv/refund/notifications.ts), with the data these functions return;
 *  - messages are the original's wording, as `UserFacingError` or in the `{ ok: false }` answer.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import {
  paAuthorities,
  paBranches,
  paDepartments,
  paDocumentRules,
  paEmployeeAuthorities,
  paEmployees,
  paRefundRequests,
  paRefundReviewHistory,
  paRefundReviews,
  paRequestApprovals,
  paRequestTypes,
  type PaRefundRequest,
  type RefundDocument,
} from "../schema-payadv";
import type { DocumentRuleRow } from "../../lib/payadv/attachments/document-rules";
import { todayInIst } from "../../lib/payadv/date-time";
import { authoritiesNamed, normalizeAuthorityName } from "../../lib/payadv/refund/authority-name";
import { REFUND_AUDIT_ACTION, CHOOSE_AUTHORITY_MESSAGE, NOT_WAITING_FOR_CORRECTIONS, NOT_WAITING_FOR_DECISION } from "../../lib/payadv/refund/decision";
import { assignedLevels, hasActedOnRefund, isRefundSubmitter, type RefundViewer } from "../../lib/payadv/refund/access";
import { mergeRefundDocuments } from "../../lib/payadv/refund/documents";
import type { RefundAuthorityContact, RefundEmailFacts } from "../../lib/payadv/refund/email-facts";
import { refundStanding, type RefundApprovalLike, type RefundDecision, type RefundStanding } from "../../lib/payadv/refund/status";
import { hasPaPermission } from "../../lib/payadv/permissions";
import { buildRefundRequestSchema, refundAmounts, type RefundRequestInput } from "../../lib/payadv/validation/refund-request";
import { writeAudit } from "./audit-writer";
import { recordApproval } from "./approval-writer";
import { allocateRequestSerial } from "./serial-writer";
import { findDepartmentId, resolveStagePlan } from "./workflow-writer";

type Conn = DB | Tx;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isRefundId = (value: string) => UUID_RE.test(value);

/** The person doing something: a `PaContext` fits as it is. */
export interface RefundActor extends Omit<RefundViewer, "user"> {
  user: { id: string; email: string; name: string };
}

export type PaRefundReview = typeof paRefundReviews.$inferSelect;
export type PaRefundReviewHistory = typeof paRefundReviewHistory.$inferSelect;

// ---------------------------------------------------------------------------------------------
// Reading: the lists the form needs
// ---------------------------------------------------------------------------------------------

/** True when the organisation has Third Party Refunds switched on (its REFUND request type is enabled). */
export async function isRefundTypeEnabled(db: Conn, orgId: string): Promise<boolean> {
  const [type] = await db
    .select({ enabled: paRequestTypes.enabled })
    .from(paRequestTypes)
    .where(and(eq(paRequestTypes.orgId, orgId), eq(paRequestTypes.type, "REFUND")));
  return !!type?.enabled;
}

/** This organisation's REFUND document rules (Email copy, Cancelled cheque, Other): the minimum and maximum number of files per type. */
export async function listRefundDocumentRules(db: Conn, orgId: string): Promise<DocumentRuleRow[]> {
  const rows = await db
    .select()
    .from(paDocumentRules)
    .where(and(eq(paDocumentRules.orgId, orgId), eq(paDocumentRules.requestType, "REFUND")))
    .orderBy(asc(paDocumentRules.sortOrder), asc(paDocumentRules.docType));
  return rows.map((r) => ({ requestType: r.requestType, docType: r.docType, label: r.label, minCount: r.minCount, maxCount: r.maxCount }));
}

/** This organisation's active branch names, in their set order (the "Branch" list of the form). */
export async function listBranchNames(db: Conn, orgId: string): Promise<string[]> {
  const rows = await db
    .select({ name: paBranches.name })
    .from(paBranches)
    .where(and(eq(paBranches.orgId, orgId), eq(paBranches.isActive, true)))
    .orderBy(asc(paBranches.sortOrder), asc(paBranches.name));
  return rows.map((r) => r.name);
}

export interface AuthorityChoice {
  id: string;
  name: string;
  email: string | null;
}

/** This organisation's active Recommending Authorities (the suggestions of the form's "Recommending Authority" box). */
export async function listAuthorityChoices(db: Conn, orgId: string): Promise<AuthorityChoice[]> {
  return db
    .select({ id: paAuthorities.id, name: paAuthorities.name, email: paAuthorities.email })
    .from(paAuthorities)
    .where(and(eq(paAuthorities.orgId, orgId), eq(paAuthorities.isActive, true)))
    .orderBy(asc(paAuthorities.name));
}

/** The approval-level decisions of the given refunds, oldest first (every round: the status logic keeps only the current one). */
export async function refundApprovalsFor(db: Conn, orgId: string, refundIds: readonly string[]): Promise<Map<string, RefundApprovalLike[]>> {
  const out = new Map<string, RefundApprovalLike[]>();
  if (!refundIds.length) return out;
  const rows = await db
    .select({
      refundId: paRequestApprovals.refundId,
      stageId: paRequestApprovals.stageId,
      stageName: paRequestApprovals.stageName,
      revision: paRequestApprovals.revision,
      decision: paRequestApprovals.decision,
      actedByName: paRequestApprovals.actedByName,
      remarks: paRequestApprovals.remarks,
      actedAt: paRequestApprovals.actedAt,
    })
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, orgId), inArray(paRequestApprovals.refundId, [...refundIds])))
    .orderBy(asc(paRequestApprovals.actedAt), asc(paRequestApprovals.position));
  for (const { refundId, ...approval } of rows) {
    if (!refundId) continue;
    const list = out.get(refundId) ?? [];
    list.push(approval);
    out.set(refundId, list);
  }
  return out;
}

/** The authority decisions (pa_refund_reviews) of the given refunds. */
export async function refundReviewsFor(db: Conn, orgId: string, refundIds: readonly string[]): Promise<Map<string, PaRefundReview>> {
  const out = new Map<string, PaRefundReview>();
  if (!refundIds.length) return out;
  const rows = await db
    .select()
    .from(paRefundReviews)
    .where(and(eq(paRefundReviews.orgId, orgId), inArray(paRefundReviews.refundId, [...refundIds])));
  for (const row of rows) out.set(row.refundId, row);
  return out;
}

export interface RefundBundle {
  refund: PaRefundRequest;
  review: PaRefundReview | null;
  approvals: RefundApprovalLike[];
  /** Decisions of earlier rounds (the refund was sent back and resubmitted), oldest first. */
  history: PaRefundReviewHistory[];
  authority: AuthorityChoice | null;
  standing: RefundStanding;
}

/** One refund of this organisation with everything its screens show, or null (not there, another organisation's, or not an id). */
export async function loadRefundBundle(db: Conn, orgId: string, refundId: string): Promise<RefundBundle | null> {
  if (!isRefundId(refundId)) return null;
  const [refund] = await db
    .select()
    .from(paRefundRequests)
    .where(and(eq(paRefundRequests.id, refundId), eq(paRefundRequests.orgId, orgId)));
  if (!refund) return null;
  const review = (await refundReviewsFor(db, orgId, [refund.id])).get(refund.id) ?? null;
  const approvals = (await refundApprovalsFor(db, orgId, [refund.id])).get(refund.id) ?? [];
  const history = await db
    .select()
    .from(paRefundReviewHistory)
    .where(and(eq(paRefundReviewHistory.orgId, orgId), eq(paRefundReviewHistory.refundId, refund.id)))
    .orderBy(asc(paRefundReviewHistory.revision), asc(paRefundReviewHistory.decidedAt));
  const authority = refund.authorityId ? await authorityById(db, orgId, refund.authorityId) : null;
  return { refund, review, approvals, history, authority, standing: refundStanding(refund, review, approvals) };
}

async function authorityById(db: Conn, orgId: string, authorityId: string): Promise<AuthorityChoice | null> {
  const [row] = await db
    .select({ id: paAuthorities.id, name: paAuthorities.name, email: paAuthorities.email })
    .from(paAuthorities)
    .where(and(eq(paAuthorities.id, authorityId), eq(paAuthorities.orgId, orgId)));
  return row ?? null;
}

// ---------------------------------------------------------------------------------------------
// Submitting
// ---------------------------------------------------------------------------------------------

export interface SubmitRefundInput {
  orgId: string;
  actor: RefundActor;
  /** The refund as the browser sent it, already checked with `buildRefundRequestSchema` (the route does that and verifies the files). */
  values: RefundRequestInput;
  /** The authority the form resolved the typed name to (optional: the typed name alone is enough when it is unambiguous). */
  authorityId?: string | null;
  /** The instant of the submission: its India date is the request date and its financial year picks the numbering counter. */
  now: Date;
  ip?: string | null;
}

export interface SubmittedRefund {
  id: string;
  serialNo: string;
  requestDate: string;
  financialYear: string;
  authority: AuthorityChoice;
  /** What the emails talk about. */
  facts: RefundEmailFacts;
}

/** The authority a refund is addressed to: the one the form named by id, else the one the typed name means. Active, this organisation's own. */
async function resolveAuthority(db: Conn, orgId: string, typed: string, authorityId: string | null | undefined): Promise<AuthorityChoice> {
  const choices = await listAuthorityChoices(db, orgId);
  const byId = authorityId ? choices.find((a) => a.id === authorityId) : undefined;
  if (byId && normalizeAuthorityName(byId.name) === normalizeAuthorityName(typed)) return byId;
  const named = authoritiesNamed(choices, typed);
  if (named.length === 1) return named[0];
  throw new UserFacingError(CHOOSE_AUTHORITY_MESSAGE);
}

/**
 * Saves a new refund request. In ONE transaction: the recommending authority is resolved (must be an active
 * authority of this organisation), the next REF number is allocated (a failed insert never uses one up), the
 * stage plan of the organisation's REFUND workflow is copied onto the row, the row is inserted and the
 * REFUND_REQUEST_SUBMITTED audit entry is written. `request_date` is the server's India date.
 */
export async function submitRefund(db: DB, input: SubmitRefundInput): Promise<SubmittedRefund> {
  const { orgId, values, actor, now } = input;
  const requestDate = todayInIst(now);
  const amounts = refundAmounts(values);
  return db.transaction(async (tx) => {
    const authority = await resolveAuthority(tx, orgId, values.recommendingAuthority, input.authorityId);
    const { serialNo, financialYear } = await allocateRequestSerial(tx, { orgId, requestType: "REFUND", date: now });
    const departmentId = await findDepartmentId(tx, orgId, values.submittedByDepartment);
    const { workflowId, stagePlan } = await resolveStagePlan(tx, orgId, "REFUND", departmentId);
    const [row] = await tx
      .insert(paRefundRequests)
      .values({
        orgId,
        serialNo,
        financialYear,
        requestDate,
        submittedByName: values.submittedByName,
        // Always the sign-in email: it is what ties the refund to the person (My Third Party Refunds), whatever the form held.
        submittedByEmail: actor.user.email.trim().toLowerCase(),
        submittedByDepartment: values.submittedByDepartment,
        branch: values.branch,
        recommendingAuthority: authority.name,
        authorityId: authority.id,
        payeeName: values.payeeName,
        payeeAddress: values.payeeAddress || null,
        payeeContactPerson: values.payeeContactPerson || null,
        payeeContactPhone: values.payeeContactPhone || null,
        payeeEmail: values.payeeEmail || null,
        payeeGstin: values.payeeGstin || null,
        payeeUdyamNumber: values.payeeUdyamNumber || null,
        ...amounts,
        natureOfExpenditure: values.natureOfExpenditure,
        fromDate: values.fromDate,
        bankName: values.bankName || null,
        beneficiaryName: values.beneficiaryName || null,
        bankAccountNo: values.bankAccountNo || null,
        bankIfsc: values.bankIfsc || null,
        enclosures: values.enclosures || null,
        specialRemarks: values.specialRemarks || null,
        documents: values.documents,
        submittedByMemberId: actor.member.id,
        workflowId,
        stagePlan,
      })
      .returning();
    await writeAudit(tx, {
      orgId,
      refundId: row.id,
      action: REFUND_AUDIT_ACTION.SUBMITTED,
      actor: values.submittedByName,
      actorUserId: actor.user.id,
      ip: input.ip,
      details: { serialNo, total: amounts.totalAmount, documents: values.documents.length, authority: authority.name },
    });
    return { id: row.id, serialNo, requestDate, financialYear, authority, facts: factsOf(row) };
  });
}

/** The parts of a row the emails talk about. */
export function factsOf(row: Pick<PaRefundRequest, "id" | "serialNo" | "requestDate" | "submittedByName" | "submittedByEmail" | "payeeName" | "natureOfExpenditure" | "totalAmount">): RefundEmailFacts {
  return {
    id: row.id,
    serialNo: row.serialNo,
    requestDate: row.requestDate,
    submittedByName: row.submittedByName,
    submittedByEmail: row.submittedByEmail,
    payeeName: row.payeeName,
    natureOfExpenditure: row.natureOfExpenditure,
    totalAmount: row.totalAmount,
  };
}

// ---------------------------------------------------------------------------------------------
// The authority's (and an approval level's) decision
// ---------------------------------------------------------------------------------------------

export interface DecideRefundInput {
  orgId: string;
  refundId: string;
  actor: RefundActor;
  decision: RefundDecision;
  /** Required for SENT_BACK and REJECTED (the route enforces it with `refundDecisionSchema`; the database enforces it too). */
  remarks: string | null;
  ip?: string | null;
}

export type DecideRefundResult =
  | {
      ok: true;
      /** The standing after this decision. */
      standing: RefundStanding;
      /** Who decided, as the emails and the audit trail name them: the authority, or the person who decided an approval level. */
      by: string;
      decision: RefundDecision;
      remarks: string | null;
      /** False when an approval level approved and the refund moves on to the next step (the submitter is not emailed, as there is nothing to tell yet). */
      emailSubmitter: boolean;
      /** The approval level that decided, when it was one. */
      level: string | null;
      facts: RefundEmailFacts;
    }
  | { ok: false; status: 404 | 409; error: string };

const notFound = (): DecideRefundResult => ({ ok: false, status: 404, error: "Not found" });
const notWaiting = (): DecideRefundResult => ({ ok: false, status: 409, error: NOT_WAITING_FOR_DECISION });

/**
 * Records one decision on one refund: the Recommending Authority's (Recommend, Send back, Reject) while the
 * refund waits for them, or an approval level's while it waits for that level (recorded with
 * `recordApproval`, so the level rules of the workflow engine apply).
 *
 *  - 404 for anyone who is not connected to this refund (not the authority it names, not an assigned
 *    approver of one of its levels, nobody who has acted on it): one person can never act on another's
 *    refund, even knowing its id; and for another organisation's refund.
 *  - 409 when the refund is not waiting for THIS person (already decided: Recommended and Rejected are
 *    final, a sent-back refund waits for the submitter; or it waits for someone else). The refund row is
 *    locked and read again under the lock, so of two simultaneous decisions exactly one is recorded.
 */
export async function decideRefund(db: DB, input: DecideRefundInput): Promise<DecideRefundResult> {
  const { orgId, actor, decision } = input;
  const remarks = decision === "RECOMMENDED" ? null : input.remarks?.trim() || null;
  if (decision !== "RECOMMENDED" && !remarks) {
    throw new UserFacingError(decision === "SENT_BACK" ? "Remarks are required to send a third party refund back." : "A reason is required to reject a third party refund.");
  }
  if (!isRefundId(input.refundId)) return notFound();
  return db.transaction(async (tx): Promise<DecideRefundResult> => {
    const [refund] = await tx
      .select()
      .from(paRefundRequests)
      .where(and(eq(paRefundRequests.id, input.refundId), eq(paRefundRequests.orgId, orgId)))
      .for("update");
    if (!refund) return notFound();

    const review = (await refundReviewsFor(tx, orgId, [refund.id])).get(refund.id) ?? null;
    const approvals = (await refundApprovalsFor(tx, orgId, [refund.id])).get(refund.id) ?? [];
    const standing = refundStanding(refund, review, approvals);
    const isAuthority = hasPaPermission(actor.perms, "authority.act") && !!actor.member.authorityId && refund.authorityId === actor.member.authorityId;
    const levels = await assignedLevels(tx, actor, refund);
    if (!isAuthority && !levels.length && !(await hasActedOnRefund(tx, actor, refund.id))) return notFound();

    const stage = standing.waitingOn;
    if (!stage) return notWaiting();
    const facts = factsOf(refund);

    if (stage.kind === "AUTHORITY") {
      if (!isAuthority) return notWaiting();
      const authority = await authorityById(tx, orgId, refund.authorityId!);
      const name = authority?.name ?? refund.recommendingAuthority;
      // The review row's primary key is the refund: a second row can never exist, so a repeated click fails cleanly.
      const inserted = await tx
        .insert(paRefundReviews)
        .values({ refundId: refund.id, orgId, decision, decidedByName: name, decidedByAuthorityId: refund.authorityId, remarks })
        .onConflictDoNothing()
        .returning();
      if (!inserted.length) return notWaiting();
      await writeAudit(tx, {
        orgId,
        refundId: refund.id,
        action: auditActionFor(decision),
        actor: name,
        actorUserId: actor.user.id,
        ip: input.ip,
        details: { serialNo: refund.serialNo, remarks, decidedBy: actor.user.name },
      });
      const after = refundStanding(refund, inserted[0], approvals);
      return { ok: true, standing: after, by: name, decision, remarks, emailSubmitter: true, level: null, facts };
    }

    // An approval level: only the people assigned to THIS level (or its alternate) may decide it.
    if (!levels.some((level) => level.id === stage.id)) return notWaiting();
    const recorded = await recordApproval(tx, {
      orgId,
      request: { id: refund.id, kind: "REFUND" },
      stageId: stage.id,
      decision: decision === "RECOMMENDED" ? "APPROVED" : decision,
      actor: { memberId: actor.member.id, name: actor.user.name },
      remarks,
    }).catch((error: unknown) => {
      // The guards of the workflow engine (already decided, an earlier step not done) are "not waiting for you" here.
      if (error instanceof UserFacingError) return null;
      throw error;
    });
    if (!recorded) return notWaiting();
    await writeAudit(tx, {
      orgId,
      refundId: refund.id,
      action: decision === "RECOMMENDED" ? REFUND_AUDIT_ACTION.LEVEL_APPROVED : auditActionFor(decision),
      actor: actor.user.name,
      actorUserId: actor.user.id,
      ip: input.ip,
      details: { serialNo: refund.serialNo, remarks, level: stage.name, revision: recorded.revision },
    });
    const approvalsAfter = (await refundApprovalsFor(tx, orgId, [refund.id])).get(refund.id) ?? [];
    return {
      ok: true,
      standing: refundStanding(refund, review, approvalsAfter),
      by: actor.user.name,
      decision,
      remarks,
      emailSubmitter: decision !== "RECOMMENDED",
      level: stage.name,
      facts,
    };
  });
}

function auditActionFor(decision: RefundDecision): string {
  return decision === "RECOMMENDED" ? REFUND_AUDIT_ACTION.RECOMMENDED : decision === "SENT_BACK" ? REFUND_AUDIT_ACTION.SENT_BACK : REFUND_AUDIT_ACTION.REJECTED;
}

// ---------------------------------------------------------------------------------------------
// Resubmitting a refund that was sent back
// ---------------------------------------------------------------------------------------------

export interface ResubmitRefundInput {
  orgId: string;
  refundId: string;
  actor: RefundActor;
  /** The editable fields as the form sent them (amounts already numbers, see `parseRefundEditableFields`). */
  edits: Record<string, unknown>;
  /** Which of the stored documents the submitter keeps (indexes into the stored list). */
  keepIndexes: readonly number[];
  /** The newly uploaded documents (the raw JSON list). */
  addedDocuments: unknown;
  rules: readonly DocumentRuleRow[];
  limits: { maxFileBytes: number; refundTotalBytes: number };
  /** Checks the newly uploaded files against file storage; answers a sentence for the person, or null. */
  verifyDocuments: (documents: RefundDocument[]) => Promise<string | null>;
  ip?: string | null;
}

export type ResubmitRefundResult =
  | { ok: true; id: string; serialNo: string; revision: number; facts: RefundEmailFacts; authority: RefundAuthorityContact }
  | { ok: false; status: 400 | 404 | 409; error: string };

/** The columns a resubmission may change (the submitter, branch and authority stay as stored: it goes back to the same authority). */
function editedColumns(values: RefundRequestInput) {
  return {
    payeeName: values.payeeName,
    payeeAddress: values.payeeAddress || null,
    payeeContactPerson: values.payeeContactPerson || null,
    payeeContactPhone: values.payeeContactPhone || null,
    payeeEmail: values.payeeEmail || null,
    payeeGstin: values.payeeGstin || null,
    payeeUdyamNumber: values.payeeUdyamNumber || null,
    ...refundAmounts(values),
    natureOfExpenditure: values.natureOfExpenditure,
    fromDate: values.fromDate,
    bankName: values.bankName || null,
    beneficiaryName: values.beneficiaryName || null,
    bankAccountNo: values.bankAccountNo || null,
    bankIfsc: values.bankIfsc || null,
    enclosures: values.enclosures || null,
    specialRemarks: values.specialRemarks || null,
    documents: values.documents,
  };
}

/**
 * The submitter edits and resubmits a refund that was sent back: SAME row, same reference number, same request
 * date (nothing new is numbered). 404 when it is not theirs (or not in their organisation); 409 when it is not
 * waiting for their corrections; 400 for anything the original validations refuse.
 *
 * In one transaction (row locked): the decision it answers moves to pa_refund_review_history, the edited
 * fields and documents are saved, `revision_count` goes up by one (so every approval level asks again) and a
 * REFUND_REQUEST_RESUBMITTED audit entry records the remarks it answered and which fields changed.
 */
export async function resubmitRefund(db: DB, input: ResubmitRefundInput): Promise<ResubmitRefundResult> {
  const { orgId, actor } = input;
  const found = await loadRefundBundle(db, orgId, input.refundId);
  if (!found || !isRefundSubmitter(actor, found.refund)) return { ok: false, status: 404, error: "Not found" };
  const { refund } = found;
  if (found.standing.key !== "SENT_BACK") return { ok: false, status: 409, error: NOT_WAITING_FOR_CORRECTIONS };

  // The whole request as stored plus the edits, judged against its ORIGINAL request date (From Date may not be after it, as on the first submission).
  // The branch is the stored one (not asked again), so the branch list is left out.
  const schema = buildRefundRequestSchema({ today: refund.requestDate, branches: [], documentRules: [...input.rules], maxFileBytes: input.limits.maxFileBytes, refundTotalBytes: input.limits.refundTotalBytes, orgId });
  const added = Array.isArray(input.addedDocuments) ? input.addedDocuments : [];
  const parsedAdded = schema.shape.documents.safeParse(added);
  if (!parsedAdded.success) return { ok: false, status: 400, error: "Document details are invalid." };
  const documents = mergeRefundDocuments(refund.documents, [...input.keepIndexes], parsedAdded.data);
  const parsed = schema.safeParse({
    ...input.edits,
    submittedByName: refund.submittedByName,
    submittedByEmail: refund.submittedByEmail,
    submittedByDepartment: refund.submittedByDepartment,
    branch: "",
    recommendingAuthority: refund.recommendingAuthority,
    documents,
  });
  if (!parsed.success) return { ok: false, status: 400, error: parsed.error.issues[0]?.message ?? "Invalid third party refund details." };
  const documentError = parsedAdded.data.length ? await input.verifyDocuments(parsedAdded.data) : null;
  if (documentError) return { ok: false, status: 400, error: documentError };

  const updates = editedColumns(parsed.data);
  const changed = (Object.keys(updates) as Array<keyof typeof updates>).filter((key) => JSON.stringify(updates[key]) !== JSON.stringify(refund[key]));

  const done = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(paRefundRequests)
      .where(and(eq(paRefundRequests.id, refund.id), eq(paRefundRequests.orgId, orgId)))
      .for("update");
    if (!locked) return null;
    const review = (await refundReviewsFor(tx, orgId, [locked.id])).get(locked.id) ?? null;
    const approvals = (await refundApprovalsFor(tx, orgId, [locked.id])).get(locked.id) ?? [];
    const standing = refundStanding(locked, review, approvals);
    // Read again under the lock: a second click (or a second tab) finds the refund already resubmitted.
    if (standing.key !== "SENT_BACK" || locked.revisionCount !== refund.revisionCount) return null;

    // What this round decided goes to the history; the review row is cleared, which puts the refund back in its authority's queue.
    if (review) {
      await tx.insert(paRefundReviewHistory).values({ orgId, refundId: locked.id, revision: locked.revisionCount, decision: review.decision, decidedByName: review.decidedByName, decidedAt: review.decidedAt, remarks: review.remarks });
      await tx.delete(paRefundReviews).where(and(eq(paRefundReviews.refundId, locked.id), eq(paRefundReviews.orgId, orgId)));
    }
    if (standing.byLevel && standing.decidedAt) {
      await tx.insert(paRefundReviewHistory).values({
        orgId,
        refundId: locked.id,
        revision: locked.revisionCount,
        decision: "SENT_BACK",
        decidedByName: `${standing.decidedByName ?? ""} (${standing.byLevel})`.trim(),
        decidedAt: standing.decidedAt,
        remarks: standing.remarks,
      });
    }
    const revision = locked.revisionCount + 1;
    const [saved] = await tx
      .update(paRefundRequests)
      .set({ ...updates, revisionCount: revision })
      .where(and(eq(paRefundRequests.id, locked.id), eq(paRefundRequests.orgId, orgId)))
      .returning();
    await writeAudit(tx, {
      orgId,
      refundId: locked.id,
      action: REFUND_AUDIT_ACTION.RESUBMITTED,
      actor: locked.submittedByName,
      actorUserId: actor.user.id,
      ip: input.ip,
      details: { serialNo: locked.serialNo, revision, sentBackBy: standing.decidedByName, sentBackRemarks: standing.remarks, changed },
    });
    return { saved, revision };
  });
  if (!done) return { ok: false, status: 409, error: NOT_WAITING_FOR_CORRECTIONS };

  const authority = refund.authorityId ? await authorityById(db, orgId, refund.authorityId) : null;
  return {
    ok: true,
    id: refund.id,
    serialNo: refund.serialNo,
    revision: done.revision,
    facts: factsOf(done.saved),
    authority: { name: authority?.name ?? refund.recommendingAuthority, email: authority?.email ?? null },
  };
}

// ---------------------------------------------------------------------------------------------
// Lists (rows with their standing)
// ---------------------------------------------------------------------------------------------

export interface RefundListRow {
  refund: PaRefundRequest;
  review: PaRefundReview | null;
  standing: RefundStanding;
}

/** Adds each refund's review and standing (its own plan, review row and approval levels). */
export async function withStandings(db: Conn, orgId: string, refunds: readonly PaRefundRequest[]): Promise<RefundListRow[]> {
  const ids = refunds.map((r) => r.id);
  const reviews = await refundReviewsFor(db, orgId, ids);
  const approvals = await refundApprovalsFor(db, orgId, ids);
  return refunds.map((refund) => {
    const review = reviews.get(refund.id) ?? null;
    return { refund, review, standing: refundStanding(refund, review, approvals.get(refund.id) ?? []) };
  });
}

/** Newest-first order shared by every refund list. */
export const refundsNewestFirst = desc(paRefundRequests.createdAt);

// ---------------------------------------------------------------------------------------------
// The submitter's starting values for the form
// ---------------------------------------------------------------------------------------------

/** This organisation's active department names (the form's "Your Department" list). */
export async function listDepartmentNames(db: Conn, orgId: string): Promise<string[]> {
  const rows = await db
    .select({ name: paDepartments.name })
    .from(paDepartments)
    .where(and(eq(paDepartments.orgId, orgId), eq(paDepartments.isActive, true)))
    .orderBy(asc(paDepartments.sortOrder), asc(paDepartments.name));
  return rows.map((r) => r.name);
}

export interface SubmitterDefaults {
  department: string;
  branch: string;
  /** The first authority listed for this person's staff record (the original's default), or "". */
  authority: string;
}

/**
 * What the form can fill in for the person from their staff record (when their membership is linked to one):
 * department, branch and the authority their record lists first. All empty when nothing is linked; the person
 * chooses. Only this organisation's records are read.
 */
export async function loadSubmitterDefaults(db: Conn, orgId: string, employeeId: string | null): Promise<SubmitterDefaults> {
  const empty = { department: "", branch: "", authority: "" };
  if (!employeeId) return empty;
  const [employee] = await db
    .select({ department: paDepartments.name, branch: paBranches.name })
    .from(paEmployees)
    .leftJoin(paDepartments, eq(paDepartments.id, paEmployees.departmentId))
    .leftJoin(paBranches, eq(paBranches.id, paEmployees.branchId))
    .where(and(eq(paEmployees.id, employeeId), eq(paEmployees.orgId, orgId)));
  if (!employee) return empty;
  const [first] = await db
    .select({ name: paAuthorities.name })
    .from(paEmployeeAuthorities)
    .innerJoin(paAuthorities, and(eq(paAuthorities.id, paEmployeeAuthorities.authorityId), eq(paAuthorities.orgId, orgId), eq(paAuthorities.isActive, true)))
    .where(and(eq(paEmployeeAuthorities.orgId, orgId), eq(paEmployeeAuthorities.employeeId, employeeId)))
    .orderBy(asc(paEmployeeAuthorities.sortOrder))
    .limit(1);
  return { department: employee.department ?? "", branch: employee.branch ?? "", authority: first?.name ?? "" };
}
