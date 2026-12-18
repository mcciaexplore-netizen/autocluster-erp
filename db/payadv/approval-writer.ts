/**
 * Who may act on an approval level, and recording what they decided.
 *
 * The extra APPROVAL levels of a request's plan (pa_requests.stage_plan, copied when it was submitted)
 * are decided by people, and every decision is a row in pa_request_approvals: one per level per
 * revision, with the level's name copied into the row, never overwritten or deleted. This file does not
 * change the request itself: for APPROVED it reports the next step, for SENT_BACK / REJECTED it records
 * the decision and tells the caller to apply the original send-back / final-reject behaviour (in the
 * same transaction, so the decision and the status change together).
 *
 * Every query filters on the organisation; ids from the browser are re-checked against it.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { appUsers } from "../schema";
import {
  paDepartments,
  paEmployees,
  paMemberRoles,
  paOrgMembers,
  paRefundRequests,
  paRefundReviews,
  paRequestApprovals,
  paRequests,
  paRoles,
  type StagePlanItem,
} from "../schema-payadv";
import {
  canActOnStage,
  effectivePlan,
  firstIncompleteStage,
  refundPipelineRow,
  type ApprovalRecord,
  type PipelineRow,
} from "../../lib/payadv/pipeline";

type Conn = DB | Tx;

export type ApprovalDecision = "APPROVED" | "SENT_BACK" | "REJECTED";
export const APPROVAL_DECISIONS: readonly ApprovalDecision[] = ["APPROVED", "SENT_BACK", "REJECTED"];

/** Which table a request lives in: the Payment Advice family (pa_requests) or a refund (pa_refund_requests). */
export type ApprovalTargetKind = "REQUEST" | "REFUND";
export interface ApprovalTarget {
  id: string;
  /** Default REQUEST. */
  kind?: ApprovalTargetKind;
}

/** The parts of a request that decide who the approver is (a subset of pa_requests / pa_refund_requests rows). */
export interface ApproverRequestInfo {
  submittedByMemberId?: string | null;
  submittedByEmail?: string | null;
  /** The department as entered on the form (text). */
  submittedByDepartment?: string | null;
  /** pa_requests.recommending_authority_id */
  recommendingAuthorityId?: string | null;
  /** pa_refund_requests.authority_id */
  authorityId?: string | null;
}

export interface ApproverCandidate {
  memberId: string;
  appUserId: string;
  name: string;
  email: string | null;
  /** PRIMARY = who the step is assigned to; ALTERNATE = the second person who may act in their place. */
  via: "PRIMARY" | "ALTERNATE";
}

// ---- who may act -------------------------------------------------------------------------------------------

/** Active members of the organisation (sign-in not deactivated) with the columns approver resolution needs. */
function memberQuery(db: Conn) {
  return db
    .select({
      memberId: paOrgMembers.id,
      appUserId: paOrgMembers.appUserId,
      name: appUsers.fullName,
      email: appUsers.email,
    })
    .from(paOrgMembers)
    .innerJoin(appUsers, eq(appUsers.id, paOrgMembers.appUserId));
}
const activeMember = (orgId: string) => and(eq(paOrgMembers.orgId, orgId), eq(paOrgMembers.isActive, true), isNull(appUsers.deactivatedAt));

async function membersWhere(db: Conn, orgId: string, extra: ReturnType<typeof and>): Promise<Omit<ApproverCandidate, "via">[]> {
  return memberQuery(db).where(and(activeMember(orgId), extra)).orderBy(asc(appUsers.fullName));
}

/** The employee who submitted the request: the submitting member's employee record, otherwise the employee with the same email. */
async function submitterEmployee(db: Conn, orgId: string, request: ApproverRequestInfo) {
  if (request.submittedByMemberId) {
    const [m] = await db
      .select({ employeeId: paOrgMembers.employeeId })
      .from(paOrgMembers)
      .where(and(eq(paOrgMembers.id, request.submittedByMemberId), eq(paOrgMembers.orgId, orgId)));
    if (m?.employeeId) {
      const [e] = await db.select().from(paEmployees).where(and(eq(paEmployees.id, m.employeeId), eq(paEmployees.orgId, orgId)));
      if (e) return e;
    }
  }
  const email = request.submittedByEmail?.trim().toLowerCase();
  if (email) {
    const [e] = await db
      .select()
      .from(paEmployees)
      .where(and(eq(paEmployees.orgId, orgId), sql`lower(btrim(${paEmployees.email})) = ${email}`))
      .limit(1);
    if (e) return e;
  }
  return null;
}

/** The members linked to this employee record. */
const membersOfEmployee = (db: Conn, orgId: string, employeeId: string | null | undefined) =>
  employeeId ? membersWhere(db, orgId, eq(paOrgMembers.employeeId, employeeId)) : Promise.resolve([]);

async function primaryCandidates(db: Conn, orgId: string, stage: StagePlanItem, request: ApproverRequestInfo): Promise<Omit<ApproverCandidate, "via">[]> {
  if (stage.kind === "AUTHORITY") {
    const authorityId = request.recommendingAuthorityId ?? request.authorityId;
    return authorityId ? membersWhere(db, orgId, eq(paOrgMembers.authorityId, authorityId)) : [];
  }
  if (stage.kind !== "APPROVAL") return []; // Finance steps are decided by Finance permissions, not by an assigned person
  switch (stage.approverMode) {
    case "USER":
      return stage.approverMemberId ? membersWhere(db, orgId, eq(paOrgMembers.id, stage.approverMemberId)) : [];
    case "ROLE": {
      if (!stage.approverRoleId) return [];
      const holders = await db
        .select({ memberId: paMemberRoles.memberId })
        .from(paMemberRoles)
        .innerJoin(paRoles, and(eq(paRoles.id, paMemberRoles.roleId), eq(paRoles.orgId, orgId)))
        .where(and(eq(paMemberRoles.orgId, orgId), eq(paMemberRoles.roleId, stage.approverRoleId)));
      return holders.length ? membersWhere(db, orgId, inArray(paOrgMembers.id, holders.map((h) => h.memberId))) : [];
    }
    case "REPORTING_MANAGER": {
      const employee = await submitterEmployee(db, orgId, request);
      return membersOfEmployee(db, orgId, employee?.reportingManagerId);
    }
    case "DEPARTMENT_HEAD": {
      let departmentId: string | null = null;
      const name = request.submittedByDepartment?.trim().toLowerCase();
      if (name) {
        const [d] = await db
          .select({ id: paDepartments.id })
          .from(paDepartments)
          .where(and(eq(paDepartments.orgId, orgId), sql`lower(btrim(${paDepartments.name})) = ${name}`))
          .limit(1);
        departmentId = d?.id ?? null;
      }
      if (!departmentId) departmentId = (await submitterEmployee(db, orgId, request))?.departmentId ?? null;
      if (!departmentId) return [];
      const [dept] = await db.select({ head: paDepartments.headEmployeeId }).from(paDepartments).where(and(eq(paDepartments.id, departmentId), eq(paDepartments.orgId, orgId)));
      return membersOfEmployee(db, orgId, dept?.head);
    }
    default:
      return [];
  }
}

/**
 * The people who may act on this step for this request.
 *  - USER: that member. ROLE: every active member holding the role.
 *  - REPORTING_MANAGER: the member linked to the submitter's reporting manager (pa_org_members.employee_id).
 *  - DEPARTMENT_HEAD: the member linked to the head employee of the request's department.
 *  - AUTHORITY step: the members linked to the request's recommending authority.
 *  - The ALTERNATE member of the step may always act in place of the primary approver.
 * Finance steps (RECEIVE, VERIFY, PAYMENT) have no assigned person: they return [] (Finance permissions decide).
 * An empty result for an APPROVAL step means nobody can act yet (e.g. no reporting manager is set up).
 */
export async function approverCandidates(db: Conn, orgId: string, stage: StagePlanItem, request: ApproverRequestInfo): Promise<ApproverCandidate[]> {
  const primary = await primaryCandidates(db, orgId, stage, request);
  const out: ApproverCandidate[] = primary.map((m) => ({ ...m, via: "PRIMARY" as const }));
  if (stage.kind === "APPROVAL" && stage.alternateMemberId && !out.some((c) => c.memberId === stage.alternateMemberId)) {
    const [alt] = await membersWhere(db, orgId, eq(paOrgMembers.id, stage.alternateMemberId));
    if (alt) out.push({ ...alt, via: "ALTERNATE" });
  }
  return out;
}

export async function canMemberActOnStage(db: Conn, orgId: string, memberId: string, stage: StagePlanItem, request: ApproverRequestInfo): Promise<boolean> {
  return (await approverCandidates(db, orgId, stage, request)).some((c) => c.memberId === memberId);
}

// ---- reading approvals -------------------------------------------------------------------------------------------

export interface ApprovalHistoryRow {
  id: string;
  revision: number;
  stageId: string;
  /** The level's name as it was when the decision was made. */
  stageName: string;
  position: number;
  decision: string;
  actedByName: string;
  actedByMemberId: string | null;
  remarks: string | null;
  actedAt: Date;
}

const historyColumns = {
  id: paRequestApprovals.id,
  revision: paRequestApprovals.revision,
  stageId: paRequestApprovals.stageId,
  stageName: paRequestApprovals.stageName,
  position: paRequestApprovals.position,
  decision: paRequestApprovals.decision,
  actedByName: paRequestApprovals.actedByName,
  actedByMemberId: paRequestApprovals.actedByMemberId,
  remarks: paRequestApprovals.remarks,
  actedAt: paRequestApprovals.actedAt,
};

/** Every decision on a request, oldest first (for its history screen). */
export async function listApprovals(db: Conn, orgId: string, requestId: string): Promise<ApprovalHistoryRow[]> {
  return db
    .select(historyColumns)
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, orgId), eq(paRequestApprovals.requestId, requestId)))
    .orderBy(asc(paRequestApprovals.actedAt), asc(paRequestApprovals.revision), asc(paRequestApprovals.position));
}

export async function listRefundApprovals(db: Conn, orgId: string, refundId: string): Promise<ApprovalHistoryRow[]> {
  return db
    .select(historyColumns)
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, orgId), eq(paRequestApprovals.refundId, refundId)))
    .orderBy(asc(paRequestApprovals.actedAt), asc(paRequestApprovals.revision), asc(paRequestApprovals.position));
}

/** The approvals of many requests at once, in the shape the pipeline functions take (for lists and tab counts). */
export async function approvalRecordsFor(db: Conn, orgId: string, targetIds: string[], kind: ApprovalTargetKind = "REQUEST"): Promise<Map<string, ApprovalRecord[]>> {
  const out = new Map<string, ApprovalRecord[]>();
  if (!targetIds.length) return out;
  const column = kind === "REFUND" ? paRequestApprovals.refundId : paRequestApprovals.requestId;
  const rows = await db
    .select({ target: column, stageId: paRequestApprovals.stageId, revision: paRequestApprovals.revision, decision: paRequestApprovals.decision, actedAt: paRequestApprovals.actedAt })
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, orgId), inArray(column, targetIds)));
  for (const r of rows) {
    if (!r.target) continue;
    const list = out.get(r.target) ?? [];
    list.push({ stageId: r.stageId, revision: r.revision, decision: r.decision, actedAt: r.actedAt });
    out.set(r.target, list);
  }
  return out;
}

/** The largest number of extra approval levels any request still in progress has: how many "Waiting on level N" tabs to show. */
export async function maxApprovalLevelsInFlight(db: Conn, orgId: string): Promise<number> {
  const rows = await db.execute<{ n: number | null }>(sql`
    select coalesce(max((select count(*) from jsonb_array_elements(r.stage_plan) e where e->>'kind' = 'APPROVAL')), 0)::int as n
    from pa_requests r
    where r.org_id = ${orgId} and r.status = 'SUBMITTED' and jsonb_typeof(r.stage_plan) = 'array'`);
  return Number(rows.rows[0]?.n ?? 0);
}

// ---- recording a decision ----------------------------------------------------------------------------------------

/** A request (or refund) as the pipeline functions need it: its stage row, plan, this round's approvals and who submitted it. */
export interface PipelineTarget {
  kind: ApprovalTargetKind;
  id: string;
  revision: number;
  plan: StagePlanItem[];
  row: PipelineRow;
  info: ApproverRequestInfo;
  approvals: ApprovalRecord[];
}

/**
 * Loads what `assertCanActOnStage` / `pipelineStageFor` need for one request or refund of this organisation
 * (`lock` = SELECT ... FOR UPDATE, for use inside the transaction of a Finance / authority action). Throws
 * UserFacingError when it is not in this organisation.
 *
 *   const t = await loadPipelineTarget(tx, orgId, { id }, true);
 *   assertCanActOnStage("RECEIVE", t.row, t.plan, t.approvals);
 */
export async function loadPipelineTarget(db: Conn, orgId: string, target: ApprovalTarget, lock = false): Promise<PipelineTarget> {
  const kind = target.kind ?? "REQUEST";
  const notFound = () => new UserFacingError("This request could not be found. Please refresh the page.");
  if (kind === "REQUEST") {
    const q = db.select().from(paRequests).where(and(eq(paRequests.id, target.id), eq(paRequests.orgId, orgId)));
    const [r] = lock ? await q.for("update") : await q;
    if (!r) throw notFound();
    const approvals = (await approvalRecordsFor(db, orgId, [r.id])).get(r.id) ?? [];
    return {
      kind,
      id: r.id,
      revision: r.revisionCount,
      plan: r.stagePlan,
      approvals,
      info: { submittedByMemberId: r.submittedByMemberId, submittedByEmail: r.submittedByEmail, submittedByDepartment: r.submittedByDepartment, recommendingAuthorityId: r.recommendingAuthorityId },
      row: {
        status: r.status,
        paymentMode: r.paymentMode,
        totalPaid: r.totalPaid,
        authorityApprovedAt: r.authorityApprovedAt,
        financeReceivedAt: r.financeReceivedAt,
        verifiedAt: r.verifiedAt,
        paymentDoneAt: r.paymentDoneAt,
        revisionCount: r.revisionCount,
      },
    };
  }
  const q = db.select().from(paRefundRequests).where(and(eq(paRefundRequests.id, target.id), eq(paRefundRequests.orgId, orgId)));
  const [f] = lock ? await q.for("update") : await q;
  if (!f) throw notFound();
  const [review] = await db.select().from(paRefundReviews).where(and(eq(paRefundReviews.refundId, f.id), eq(paRefundReviews.orgId, orgId)));
  const approvals = (await approvalRecordsFor(db, orgId, [f.id], "REFUND")).get(f.id) ?? [];
  return {
    kind,
    id: f.id,
    revision: f.revisionCount,
    plan: f.stagePlan,
    approvals,
    info: { submittedByMemberId: f.submittedByMemberId, submittedByEmail: f.submittedByEmail, submittedByDepartment: f.submittedByDepartment, authorityId: f.authorityId },
    row: refundPipelineRow(f, review ?? null, approvals),
  };
}

export type ApprovalEffect =
  /** Approved: the request now waits on this step (a person, or Finance). */
  | { kind: "NEXT_STAGE"; next: StagePlanItem }
  /** Approved and no step is left (a chain that ends with an approval level, such as a refund). */
  | { kind: "CHAIN_COMPLETE" }
  /** Recorded. The caller now sends the request back, exactly as the original send-back does. */
  | { kind: "SEND_BACK" }
  /** Recorded. The caller now rejects the request, exactly as the original final reject does. */
  | { kind: "REJECT" };

export interface RecordApprovalInput {
  orgId: string;
  request: ApprovalTarget;
  /** The id of the step in the request's plan (an APPROVAL step). */
  stageId: string;
  decision: ApprovalDecision;
  actor: { memberId: string; name: string };
  /** Required for SENT_BACK and REJECTED. */
  remarks?: string | null;
}

export interface RecordedApproval {
  approvalId: string;
  revision: number;
  stage: StagePlanItem;
  decision: ApprovalDecision;
  actedAt: Date;
  effect: ApprovalEffect;
}

const MAX_REMARKS = 2000;

/**
 * Records one level's decision. Call it INSIDE the transaction that also applies the effect, so the
 * request row is locked while the decision is checked and written. It:
 *  - locks the request (this organisation's only) and reads its plan and approvals,
 *  - applies the guard: the step is in the plan, is not decided yet, and every earlier step is complete,
 *  - checks the actor is one of the people assigned to the step (or its alternate),
 *  - requires remarks for SENT_BACK / REJECTED,
 *  - inserts the row for the request's CURRENT revision with the step's name copied from the plan.
 * It never changes the request. Throws UserFacingError with a message to show as it is.
 */
export async function recordApproval(db: Conn, input: RecordApprovalInput): Promise<RecordedApproval> {
  const { orgId, decision } = input;
  if (!APPROVAL_DECISIONS.includes(decision)) throw new UserFacingError("Please choose Approve, Send back or Reject.");
  const remarks = input.remarks?.trim() || null;
  if (decision === "SENT_BACK" && !remarks) throw new UserFacingError("Please write what the submitter should correct.");
  if (decision === "REJECTED" && !remarks) throw new UserFacingError("Please write the reason for rejecting this request.");
  if (remarks && remarks.length > MAX_REMARKS) throw new UserFacingError(`Keep the remarks under ${MAX_REMARKS} characters.`);
  const actorName = input.actor.name.trim();
  if (!actorName) throw new UserFacingError("Your name is missing, so this can't be recorded. Please sign in again.");

  const target = await loadPipelineTarget(db, orgId, input.request, true);
  const stage = effectivePlan(target.plan).find((s) => s.id === input.stageId);
  if (!stage) throw new UserFacingError("This request's approval steps do not include that level.");
  if (stage.kind !== "APPROVAL") throw new UserFacingError("Only the approval levels you add are recorded here. The Recommending Authority and Finance steps have their own actions.");

  const guard = canActOnStage(stage.id, target.row, target.plan, target.approvals);
  if (!guard.ok) throw new UserFacingError(guard.error);
  if (target.approvals.some((a) => a.stageId === stage.id && a.revision === target.revision)) {
    throw new UserFacingError("This level has already been decided for this submission.");
  }
  if (!(await canMemberActOnStage(db, orgId, input.actor.memberId, stage, target.info))) {
    throw new UserFacingError("You are not one of the people assigned to this approval level.");
  }

  const [row] = await db
    .insert(paRequestApprovals)
    .values({
      orgId,
      requestId: target.kind === "REQUEST" ? target.id : null,
      refundId: target.kind === "REFUND" ? target.id : null,
      revision: target.revision,
      stageId: stage.id,
      stageName: stage.name,
      position: stage.position,
      decision,
      actedByName: actorName,
      actedByMemberId: input.actor.memberId,
      remarks,
    })
    .returning();

  let effect: ApprovalEffect;
  if (decision === "SENT_BACK") effect = { kind: "SEND_BACK" };
  else if (decision === "REJECTED") effect = { kind: "REJECT" };
  else {
    const after = [...target.approvals, { stageId: stage.id, revision: target.revision, decision, actedAt: row.actedAt }];
    const next = firstIncompleteStage(target.row, target.plan, after);
    effect = next ? { kind: "NEXT_STAGE", next } : { kind: "CHAIN_COMPLETE" };
  }
  return { approvalId: row.id, revision: target.revision, stage, decision, actedAt: row.actedAt, effect };
}

// ---- "waiting for me" ---------------------------------------------------------------------------------------------

export interface PendingApproval {
  kind: ApprovalTargetKind;
  id: string;
  serialNo: string;
  submittedByName: string;
  stage: StagePlanItem;
  submittedAt: Date;
}

/**
 * Requests and refunds whose CURRENT step is an approval level this member may act on (as the assigned
 * approver or the alternate). Oldest first. For the "Approvals" screen of people with approval.act.
 */
export async function pendingApprovalsForMember(db: Conn, orgId: string, memberId: string, opts: { limit?: number } = {}): Promise<PendingApproval[]> {
  const limit = opts.limit ?? 200;
  const hasLevel = sql`jsonb_typeof(${paRequests.stagePlan}) = 'array' and ${paRequests.stagePlan} @> '[{"kind":"APPROVAL"}]'::jsonb`;
  const requests = await db
    .select()
    .from(paRequests)
    .where(and(eq(paRequests.orgId, orgId), eq(paRequests.status, "SUBMITTED"), hasLevel))
    .orderBy(asc(paRequests.submittedAt))
    .limit(limit);
  const out: PendingApproval[] = [];
  const records = await approvalRecordsFor(db, orgId, requests.map((r) => r.id));
  for (const r of requests) {
    const approvals = records.get(r.id) ?? [];
    const row: PipelineRow = { status: r.status, paymentMode: r.paymentMode, totalPaid: r.totalPaid, authorityApprovedAt: r.authorityApprovedAt, financeReceivedAt: r.financeReceivedAt, verifiedAt: r.verifiedAt, paymentDoneAt: r.paymentDoneAt, revisionCount: r.revisionCount };
    const stage = firstIncompleteStage(row, r.stagePlan, approvals);
    if (stage?.kind !== "APPROVAL") continue;
    const info: ApproverRequestInfo = { submittedByMemberId: r.submittedByMemberId, submittedByEmail: r.submittedByEmail, submittedByDepartment: r.submittedByDepartment, recommendingAuthorityId: r.recommendingAuthorityId };
    if (await canMemberActOnStage(db, orgId, memberId, stage, info)) {
      out.push({ kind: "REQUEST", id: r.id, serialNo: r.serialNo, submittedByName: r.submittedByName, stage, submittedAt: r.submittedAt });
    }
  }

  const refundHasLevel = sql`jsonb_typeof(${paRefundRequests.stagePlan}) = 'array' and ${paRefundRequests.stagePlan} @> '[{"kind":"APPROVAL"}]'::jsonb`;
  const refunds = await db
    .select()
    .from(paRefundRequests)
    .where(and(eq(paRefundRequests.orgId, orgId), refundHasLevel))
    .orderBy(asc(paRefundRequests.createdAt))
    .limit(limit);
  const refundRecords = await approvalRecordsFor(db, orgId, refunds.map((f) => f.id), "REFUND");
  const reviews = refunds.length ? await db.select().from(paRefundReviews).where(and(eq(paRefundReviews.orgId, orgId), inArray(paRefundReviews.refundId, refunds.map((f) => f.id)))) : [];
  for (const f of refunds) {
    const approvals = refundRecords.get(f.id) ?? [];
    const row = refundPipelineRow(f, reviews.find((x) => x.refundId === f.id) ?? null, approvals);
    if (row.status !== "SUBMITTED") continue;
    const stage = firstIncompleteStage(row, f.stagePlan, approvals);
    if (stage?.kind !== "APPROVAL") continue;
    const info: ApproverRequestInfo = { submittedByMemberId: f.submittedByMemberId, submittedByEmail: f.submittedByEmail, submittedByDepartment: f.submittedByDepartment, authorityId: f.authorityId };
    if (await canMemberActOnStage(db, orgId, memberId, stage, info)) {
      out.push({ kind: "REFUND", id: f.id, serialNo: f.serialNo, submittedByName: f.submittedByName, stage, submittedAt: f.createdAt });
    }
  }
  return out.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime()).slice(0, limit);
}
