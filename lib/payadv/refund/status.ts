/**
 * Where a Third Party Refund stands (pure: no database, no clock). The original kept one row per refund in
 * `refund_request_reviews` (no row = still waiting for the authority; RECOMMENDED / SENT_BACK / REJECTED), and
 * showed that as a chip: "Waiting for recommendation", "Recommended on 24/11/2026", "Sent back on ...",
 * "Rejected on ...". Here the same row is `pa_refund_reviews`, and the extra approval levels an organisation
 * adds to its REFUND workflow are `pa_request_approvals` rows; both are folded into ONE answer by
 * `refundStanding`, so every list and detail screen says the same thing.
 *
 * With the default refund workflow (just the Recommending Authority) every label is exactly the original's.
 */
import type { StagePlanItem } from "../../../db/schema-payadv";
import { DEFAULT_STAGES } from "../defaults";
import { formatIstDate } from "../date-time";
import { firstIncompleteStage, refundPipelineRow, type ApprovalRecord } from "../pipeline";

/** The authority's decision as stored on the review row. */
export type RefundDecision = "RECOMMENDED" | "SENT_BACK" | "REJECTED";

/** A refund has no Finance steps: when nothing is stored, its chain is the Recommending Authority alone (never the Payment Advice chain). */
export const DEFAULT_REFUND_PLAN: readonly StagePlanItem[] = DEFAULT_STAGES.REFUND.map((s, i) => ({
  id: `default-${s.kind.toLowerCase()}`,
  position: i + 1,
  kind: s.kind,
  name: s.name,
}));

/** The plan to use for a refund: the stored one in order, or the refund default when none is stored. */
export function effectiveRefundPlan(plan: readonly StagePlanItem[] | null | undefined): StagePlanItem[] {
  const items = plan && plan.length ? [...plan] : [...DEFAULT_REFUND_PLAN];
  return items.sort((a, b) => a.position - b.position);
}

export interface RefundReviewLike {
  decision: string;
  decidedAt: Date;
  decidedByName: string;
  remarks: string | null;
}

/** An approval-level decision (a row of pa_request_approvals), with what a status line needs. */
export interface RefundApprovalLike extends ApprovalRecord {
  stageName: string;
  actedByName: string;
  remarks: string | null;
  actedAt: Date;
}

export type RefundStandingKey = "WAITING" | "WAITING_LEVEL" | "RECOMMENDED" | "APPROVED" | "SENT_BACK" | "REJECTED";

export interface RefundStanding {
  key: RefundStandingKey;
  /** The chip text: "Waiting for recommendation", "Waiting on <level>", "Recommended on 24/11/2026", "Sent back on ...", "Rejected on ...". */
  label: string;
  /** Who decided it (SENT_BACK, REJECTED, RECOMMENDED) and when, with the remarks they gave. */
  decidedByName: string | null;
  decidedAt: Date | null;
  remarks: string | null;
  /** The step the refund waits on (WAITING, WAITING_LEVEL); null otherwise. */
  waitingOn: StagePlanItem | null;
  /** The approval level that sent it back / rejected it, when it was a level rather than the authority. */
  byLevel: string | null;
}

const on = (when: Date | null) => (when ? ` on ${formatIstDate(when)}` : "");

/**
 * The standing of a refund. `review` is its pa_refund_reviews row (null = the authority has not decided);
 * `approvals` are the approval-level rows (every round: only the current round counts).
 */
export function refundStanding(
  refund: { revisionCount: number; stagePlan: readonly StagePlanItem[] | null | undefined },
  review: RefundReviewLike | null,
  approvals: readonly RefundApprovalLike[] = [],
): RefundStanding {
  const plan = effectiveRefundPlan(refund.stagePlan);
  const current = approvals.filter((a) => a.revision === refund.revisionCount);
  const levelOf = (decision: string) => [...current].reverse().find((a) => a.decision === decision);
  const base = { decidedByName: null, decidedAt: null, remarks: null, waitingOn: null, byLevel: null };

  if (review?.decision === "REJECTED" || levelOf("REJECTED")) {
    const level = review?.decision === "REJECTED" ? undefined : levelOf("REJECTED");
    const by = level ?? review!;
    const at = level ? level.actedAt : review!.decidedAt;
    return { ...base, key: "REJECTED", label: `Rejected${on(at)}`, decidedByName: level ? level.actedByName : review!.decidedByName, decidedAt: at, remarks: by.remarks, byLevel: level?.stageName ?? null };
  }
  if (review?.decision === "SENT_BACK" || levelOf("SENT_BACK")) {
    const level = review?.decision === "SENT_BACK" ? undefined : levelOf("SENT_BACK");
    const by = level ?? review!;
    const at = level ? level.actedAt : review!.decidedAt;
    return { ...base, key: "SENT_BACK", label: `Sent back${on(at)}`, decidedByName: level ? level.actedByName : review!.decidedByName, decidedAt: at, remarks: by.remarks, byLevel: level?.stageName ?? null };
  }

  const row = refundPipelineRow(refund, review ? { decision: review.decision, decidedAt: review.decidedAt } : null, approvals);
  const stage = firstIncompleteStage(row, plan, approvals);
  if (!stage) {
    const recommended = review?.decision === "RECOMMENDED";
    const hasLevels = plan.some((s) => s.kind === "APPROVAL");
    // Every step done. With the default chain that is the authority's recommendation: the original's "Recommended".
    return {
      ...base,
      key: hasLevels ? "APPROVED" : "RECOMMENDED",
      label: hasLevels ? `Approved${on(lastActedAt(approvals, refund.revisionCount, review))}` : `Recommended${on(review?.decidedAt ?? null)}`,
      decidedByName: recommended ? review!.decidedByName : null,
      decidedAt: lastActedAt(approvals, refund.revisionCount, review),
    };
  }
  if (stage.kind === "AUTHORITY") return { ...base, key: "WAITING", label: "Waiting for recommendation", waitingOn: stage };
  return { ...base, key: "WAITING_LEVEL", label: `Waiting on ${stage.name}`, waitingOn: stage, decidedByName: review?.decision === "RECOMMENDED" ? review.decidedByName : null, decidedAt: review?.decision === "RECOMMENDED" ? review.decidedAt : null };
}

function lastActedAt(approvals: readonly RefundApprovalLike[], revision: number, review: RefundReviewLike | null): Date | null {
  const times = approvals.filter((a) => a.revision === revision).map((a) => a.actedAt.getTime());
  if (review?.decision === "RECOMMENDED") times.push(review.decidedAt.getTime());
  return times.length ? new Date(Math.max(...times)) : null;
}

/**
 * Chip colours, the same on every list (My refunds, the authority's list, Finance): Waiting (grey), Recommended
 * (green), Sent back (amber), Rejected (red), as in the original; a refund waiting on an approval level is indigo, like the level tab.
 */
export function refundChipClass(key: RefundStandingKey): string {
  switch (key) {
    case "RECOMMENDED":
    case "APPROVED":
      return "bg-green-50 text-green-800";
    case "SENT_BACK":
      return "bg-amber-50 text-amber-800";
    case "REJECTED":
      return "bg-red-50 text-red-800";
    case "WAITING_LEVEL":
      return "bg-indigo-50 text-indigo-800";
    default:
      return "bg-gray-100 text-gray-700";
  }
}

/** The original's `refundStatusLabel`, for a bare review row (none = still waiting). */
export function refundStatusLabel(review: { decision: string | null; decidedAt: Date | null; decidedByName?: string | null } | null | undefined): string {
  if (!review?.decision) return "Waiting for recommendation";
  const when = on(review.decidedAt);
  return review.decision === "RECOMMENDED" ? `Recommended${when}` : review.decision === "REJECTED" ? `Rejected${when}` : `Sent back${when}`;
}

/** The label for the remarks line under a chip: "Reason" for a rejection, "Remarks" for a send-back. */
export const remarksLabel = (key: RefundStandingKey) => (key === "REJECTED" ? "Reason" : "Remarks");

/** True while the authority (or a level) has the refund in their hands: no decision on it yet this round. */
export const isWaiting = (key: RefundStandingKey) => key === "WAITING" || key === "WAITING_LEVEL";
