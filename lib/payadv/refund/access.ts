/**
 * Who may SEE which Third Party Refund (the refund twin of lib/payadv/access/request-scope.ts). One place,
 * so a list, a detail page, a PDF and a document download can never disagree about a refund. Every query
 * that lists or opens a `pa_refund_requests` row uses `refundScopeWhere` (list) or `canViewRefund` (one row).
 * The organisation is always part of the condition.
 *
 * A person sees a refund when ANY of these holds (all inside their own organisation):
 *  - they hold `refunds.view` (Finance: every refund);
 *  - they submitted it (their sign-in email equals the submitter's email, ignoring case: the original's
 *    `myRefundsWhere`, lib/advice/my-refunds.ts:154);
 *  - they hold `authority.act` and are linked to the Recommending Authority the refund names;
 *  - they hold `approval.act` and are an assigned approver (or the alternate) of one of the approval levels
 *    in the refund's own stage plan, or have already acted on it.
 *
 * `view.branch` and `view.department` are NOT included. In the original a branch or department dashboard
 * never listed refunds (refunds are their own table, and the team dashboards only read Payment Advices);
 * the only people who saw a refund besides its submitter were Finance and the authority it names.
 * Anyone else gets "not found" (404), never "forbidden", so ids can't be probed.
 */
import { and, eq, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import type { DB, Tx } from "../../../db/client";
import { paRefundRequests, paRequestApprovals, type PaRefundRequest, type StagePlanItem } from "../../../db/schema-payadv";
import { hasPaPermission, type PaPermission } from "../permissions";

/**
 * The permissions that let a person ask for a refund at all (to open it, its PDF or a document): holding one of them is the
 * door, the rule below decides which refunds are behind it. Everyone who may be connected to a refund holds one.
 */
export const REFUND_VIEW_PERMISSIONS: PaPermission[] = ["view.own", "submit.create", "authority.act", "approval.act", "refunds.view"];

/** What the rule needs to know about the person (a `PaContext` fits as it is). */
export interface RefundViewer {
  org: { id: string };
  user: { email: string };
  member: { id: string; authorityId: string | null };
  perms: ReadonlySet<string>;
}

export type RefundScopeRow = Pick<PaRefundRequest, "orgId" | "submittedByEmail" | "submittedByMemberId" | "authorityId">;

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const can = (viewer: Pick<RefundViewer, "perms">, perm: Parameters<typeof hasPaPermission>[1]) => hasPaPermission(viewer.perms, perm);

/** The person who submitted it: their sign-in email, case-insensitively (as the original). Only ever inside their own organisation. */
export function isRefundSubmitter(viewer: RefundViewer, row: RefundScopeRow): boolean {
  if (row.orgId !== viewer.org.id) return false;
  return same(row.submittedByEmail, viewer.user.email);
}

/** The Recommending Authority the refund names (a person with `authority.act` who is linked to that authority). */
export function isNamedAuthority(viewer: RefundViewer, row: RefundScopeRow): boolean {
  if (row.orgId !== viewer.org.id) return false;
  return can(viewer, "authority.act") && !!viewer.member.authorityId && row.authorityId === viewer.member.authorityId;
}

/** Finance: may see every refund of the organisation. */
export const canSeeAllRefunds = (viewer: Pick<RefundViewer, "perms">) => can(viewer, "refunds.view");

/** True when this person may see the refund, from the row alone (no approval levels: see `canViewRefund`). */
export function canViewRefundRow(viewer: RefundViewer, row: RefundScopeRow): boolean {
  if (row.orgId !== viewer.org.id) return false;
  if (canSeeAllRefunds(viewer)) return true;
  return isRefundSubmitter(viewer, row) || isNamedAuthority(viewer, row);
}

/** Refunds the person submitted: their sign-in email, ignoring case (the original's `myRefundsWhere`). Add the organisation yourself. */
function submitterCondition(viewer: RefundViewer): SQL {
  return sql`lower(${paRefundRequests.submittedByEmail}) = lower(${viewer.user.email})`;
}

/** "My refunds": this organisation's refunds the person submitted. */
export function mySubmittedRefundsWhere(viewer: RefundViewer): SQL {
  return and(eq(paRefundRequests.orgId, viewer.org.id), submitterCondition(viewer))!;
}

/** The refunds that name the person as the Recommending Authority; a condition that matches nothing for anyone who cannot act as one. */
export function namedAuthorityRefundsWhere(viewer: RefundViewer): SQL {
  const inOrg = eq(paRefundRequests.orgId, viewer.org.id);
  if (!can(viewer, "authority.act") || !viewer.member.authorityId) return sql`false`;
  return and(inOrg, eq(paRefundRequests.authorityId, viewer.member.authorityId))!;
}

/**
 * The WHERE condition for a LIST of everything the person may see: this organisation's refunds, narrowed by
 * the rule above. AND any filters on top of it, never instead of it. `approverRefundIds` are the refunds
 * where the person holds an approval level or has acted on one (see `approverRefundIds`).
 */
export function refundScopeWhere(viewer: RefundViewer, approverIds: readonly string[] = []): SQL {
  const inOrg = eq(paRefundRequests.orgId, viewer.org.id);
  if (canSeeAllRefunds(viewer)) return inOrg;
  const parts: SQL[] = [submitterCondition(viewer)];
  if (can(viewer, "authority.act") && viewer.member.authorityId) parts.push(eq(paRefundRequests.authorityId, viewer.member.authorityId));
  if (can(viewer, "approval.act") && approverIds.length) parts.push(inArray(paRefundRequests.id, [...approverIds]));
  return and(inOrg, or(...parts))!;
}

// ---- approval levels (need the database) -----------------------------------------------------------------------------

type Conn = DB | Tx;
type ApproverInfoRow = Pick<PaRefundRequest, "submittedByMemberId" | "submittedByEmail" | "submittedByDepartment" | "authorityId" | "stagePlan">;

const infoOf = (row: ApproverInfoRow) => ({
  submittedByMemberId: row.submittedByMemberId,
  submittedByEmail: row.submittedByEmail,
  submittedByDepartment: row.submittedByDepartment,
  authorityId: row.authorityId,
});

/** The approval levels of this refund's own plan the person is assigned to (as the approver or the alternate). */
export async function assignedLevels(db: Conn, viewer: RefundViewer, row: ApproverInfoRow): Promise<StagePlanItem[]> {
  if (!can(viewer, "approval.act")) return [];
  const { canMemberActOnStage } = await import("../../../db/payadv/approval-writer");
  const out: StagePlanItem[] = [];
  for (const stage of row.stagePlan.filter((s) => s.kind === "APPROVAL")) {
    if (await canMemberActOnStage(db, viewer.org.id, viewer.member.id, stage, infoOf(row))) out.push(stage);
  }
  return out;
}

/** True when the person has already recorded a decision on this refund's approval levels. */
export async function hasActedOnRefund(db: Conn, viewer: RefundViewer, refundId: string): Promise<boolean> {
  const [acted] = await db
    .select({ id: paRequestApprovals.id })
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, viewer.org.id), eq(paRequestApprovals.refundId, refundId), eq(paRequestApprovals.actedByMemberId, viewer.member.id)))
    .limit(1);
  return !!acted;
}

/** An assigned approver of one of its levels, or someone who has already acted on one. */
export async function isRefundApprover(db: Conn, viewer: RefundViewer, row: ApproverInfoRow & { id: string; orgId: string }): Promise<boolean> {
  if (row.orgId !== viewer.org.id || !can(viewer, "approval.act")) return false;
  if (await hasActedOnRefund(db, viewer, row.id)) return true;
  return (await assignedLevels(db, viewer, row)).length > 0;
}

/** One refund, full check: the row-level rule, plus "an assigned approver of one of its levels, or has acted on it". Use for detail pages, PDFs and downloads. */
export async function canViewRefund(db: Conn, viewer: RefundViewer, row: RefundScopeRow & ApproverInfoRow & { id: string }): Promise<boolean> {
  if (canViewRefundRow(viewer, row)) return true;
  return isRefundApprover(db, viewer, row);
}

/** How many refunds with approval levels are looked at when working out which ones a person is assigned to. */
const APPROVER_SCAN_LIMIT = 500;

/**
 * The refunds of this organisation where the person is an assigned approver of a level of the refund's own plan
 * (or its alternate), or has already acted on a level. Empty for anyone without `approval.act`. Feed it to
 * `refundScopeWhere` for lists.
 */
export async function approverRefundIds(db: Conn, viewer: RefundViewer): Promise<string[]> {
  if (!can(viewer, "approval.act")) return [];
  const ids = new Set<string>();
  const acted = await db
    .selectDistinct({ id: paRequestApprovals.refundId })
    .from(paRequestApprovals)
    .where(and(eq(paRequestApprovals.orgId, viewer.org.id), eq(paRequestApprovals.actedByMemberId, viewer.member.id), isNotNull(paRequestApprovals.refundId)));
  for (const r of acted) if (r.id) ids.add(r.id);

  const withLevels = await db
    .select()
    .from(paRefundRequests)
    .where(and(eq(paRefundRequests.orgId, viewer.org.id), sql`jsonb_typeof(${paRefundRequests.stagePlan}) = 'array' and ${paRefundRequests.stagePlan} @> '[{"kind":"APPROVAL"}]'::jsonb`))
    .orderBy(sql`${paRefundRequests.createdAt} desc`)
    .limit(APPROVER_SCAN_LIMIT);
  for (const row of withLevels) {
    if (ids.has(row.id)) continue;
    if ((await assignedLevels(db, viewer, row)).length) ids.add(row.id);
  }
  return [...ids];
}

// ---- who may decide it right now --------------------------------------------------------------------------------------

/** What the refund waits for, as far as one person is concerned. */
export type DecisionRole = { as: "AUTHORITY"; stageName: string } | { as: "LEVEL"; stageName: string };

/**
 * The part the person may play on the refund RIGHT NOW, or null: the named Recommending Authority while it waits
 * for the recommendation, or an assigned approver while it waits for their level. Decides whether the screens
 * show the Recommend / Send back / Reject buttons; the decision route re-checks it under a row lock.
 */
export async function decisionRoleFor(db: Conn, viewer: RefundViewer, row: RefundScopeRow & ApproverInfoRow, waitingOn: StagePlanItem | null): Promise<DecisionRole | null> {
  if (!waitingOn || row.orgId !== viewer.org.id) return null;
  if (waitingOn.kind === "AUTHORITY") return isNamedAuthority(viewer, row) ? { as: "AUTHORITY", stageName: waitingOn.name } : null;
  if (waitingOn.kind !== "APPROVAL") return null;
  const levels = await assignedLevels(db, viewer, row);
  return levels.some((level) => level.id === waitingOn.id) ? { as: "LEVEL", stageName: waitingOn.name } : null;
}
