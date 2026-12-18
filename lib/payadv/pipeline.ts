/**
 * The approval pipeline of a Payment Desk request (pure: no database, no clock).
 *
 * The original application had ONE fixed pipeline whose stage was DERIVED from nullable timestamps:
 * the authority chosen on the form recommends (authority_approved_at), Finance marks it Received
 * (finance_received_at) and Verified (verified_at), then it is paid (NEFT payment entries until
 * total_paid reaches the payable amount, or Cash "payment done"), with send-back and final reject.
 *
 * Here the chain of steps is a configurable PLAN copied onto the request when it is submitted
 * (pa_requests.stage_plan). The four typed steps (AUTHORITY, RECEIVE, VERIFY, PAYMENT) keep the
 * original timestamp-driven meaning; extra APPROVAL steps are recorded in pa_request_approvals, one
 * row per step per revision (a resubmission starts a new revision, so every level asks again, exactly
 * as a resubmission clears the authority and Finance timestamps in the original).
 *
 * With the default plan (lib/payadv/defaults.ts) every function here gives the same answer as the
 * original lib/advice/pipeline-stage.ts, lib/advice/stage-aging.ts, lib/advice/stage-style.ts and
 * lib/admin/filters.ts (buildTabCondition). Do not add a second implementation of this logic anywhere:
 * extend this file.
 *
 * Contents: (1) stage state, (2) "who may act" guard, (3) the SQL version of the stage tabs,
 * (4) stage aging, (5) stage colours. Light imports only, so client components may use it.
 */
import { sql, type SQL } from "drizzle-orm";
import type { StagePlanItem } from "../../db/schema-payadv";
import { DEFAULT_STAGES } from "./defaults";

// ---------------------------------------------------------------------------------------------
// Types and the default plan
// ---------------------------------------------------------------------------------------------

export type StageKind = StagePlanItem["kind"];
export type TypedStageKind = Exclude<StageKind, "APPROVAL">;

/** The four original steps, in the only order they may appear. */
export const TYPED_STAGE_KINDS: readonly TypedStageKind[] = ["AUTHORITY", "RECEIVE", "VERIFY", "PAYMENT"];
export const isTypedStageKind = (v: string): v is TypedStageKind => (TYPED_STAGE_KINDS as readonly string[]).includes(v);
export const isStageKind = (v: string): v is StageKind => v === "APPROVAL" || isTypedStageKind(v);

/**
 * What the pipeline needs from a request row. A refund (which has no status column of its own) is
 * mapped onto this with `refundPipelineRow`.
 */
export interface PipelineRow {
  /** SUBMITTED | SENT_BACK | REJECTED | APPROVED */
  status: string;
  /** NEFT | CASH */
  paymentMode: string;
  /** numeric string, e.g. "25.00" */
  totalPaid: string;
  authorityApprovedAt: Date | null;
  financeReceivedAt: Date | null;
  verifiedAt: Date | null;
  paymentDoneAt: Date | null;
  /** The submission round. Approvals of an older round do not count (a resubmission asks every level again). */
  revisionCount: number;
}

/** One row of pa_request_approvals (only these fields are needed to derive the stage). */
export interface ApprovalRecord {
  stageId: string;
  revision: number;
  /** APPROVED | SENT_BACK | REJECTED */
  decision: string;
  actedAt?: Date | null;
}

/**
 * The plan used for a request that has none stored (rows created before workflows existed, or by
 * an import): the original pipeline. Ids are fixed strings; they never clash with a stage id (a uuid).
 */
export const DEFAULT_STAGE_PLAN: readonly StagePlanItem[] = DEFAULT_STAGES.PAYMENT_ADVICE.map((s, i) => ({
  id: `default-${s.kind.toLowerCase()}`,
  position: i + 1,
  kind: s.kind,
  name: s.name,
}));

/** The plan to use: the stored one in position order, or the original pipeline when there is none. */
export function effectivePlan(plan: readonly StagePlanItem[] | null | undefined): StagePlanItem[] {
  const items = plan && plan.length ? [...plan] : [...DEFAULT_STAGE_PLAN];
  return items.sort((a, b) => a.position - b.position);
}

// ---------------------------------------------------------------------------------------------
// Stage state
// ---------------------------------------------------------------------------------------------

/** The current-round APPROVED decision for a stage, if any. */
function approvalFor(stage: StagePlanItem, row: Pick<PipelineRow, "revisionCount">, approvals: readonly ApprovalRecord[]): ApprovalRecord | undefined {
  return approvals.find((a) => a.stageId === stage.id && a.revision === row.revisionCount && a.decision === "APPROVED");
}

/**
 * Is this step done for this request? AUTHORITY, RECEIVE and VERIFY are done when their original
 * timestamp is set; PAYMENT when the request is fully paid (status APPROVED, or Cash payment done);
 * an APPROVAL step when its level approved it in the current round.
 */
export function stageComplete(stage: StagePlanItem, row: PipelineRow, approvals: readonly ApprovalRecord[] = []): boolean {
  switch (stage.kind) {
    case "AUTHORITY":
      return row.authorityApprovedAt != null;
    case "RECEIVE":
      return row.financeReceivedAt != null;
    case "VERIFY":
      return row.verifiedAt != null;
    case "PAYMENT":
      return row.status === "APPROVED" || row.paymentDoneAt != null;
    case "APPROVAL":
      return approvalFor(stage, row, approvals) !== undefined;
    default:
      return true;
  }
}

/** The first step (in plan order) that is not complete, or null when every step is done. */
export function firstIncompleteStage(row: PipelineRow, plan: readonly StagePlanItem[] | null | undefined, approvals: readonly ApprovalRecord[] = []): StagePlanItem | null {
  return effectivePlan(plan).find((s) => !stageComplete(s, row, approvals)) ?? null;
}

/** The labels the original application showed, in its fixed display order (Advance Payment is not ported). */
export const STANDARD_STAGE_LABELS = [
  "Waiting on Authority",
  "Awaiting Finance Review",
  "Received & In Process",
  "Verified - Ready for Payment",
  "Partial Payment Done",
  "Fully Payment Settled",
  "Payment Done",
  "Sent Back",
  "Rejected",
] as const;
export type StandardStageLabel = (typeof STANDARD_STAGE_LABELS)[number];

/** Shown when every step of a plan is complete but nothing marks the request paid (e.g. a refund chain, which has no payment step). */
export const ALL_APPROVED_LABEL = "Approved";

export type PipelineState = "WAITING" | "SENT_BACK" | "REJECTED" | "COMPLETE";

export interface PipelineStageInfo {
  /** The text shown to people ("Waiting on Authority", ..., or "Waiting on <approval level name>"). */
  label: string;
  state: PipelineState;
  /** The step the request is waiting on; null once sent back, rejected or complete. */
  stage: StagePlanItem | null;
  /** The stage tab (see `stageCondition`) this request belongs to; "all" when no tab is specific to it. */
  tab: StageTab;
}

/** The original wording for a request that is fully paid. */
export function paidLabel(paymentMode: string): "Payment Done" | "Fully Payment Settled" {
  return paymentMode === "CASH" ? "Payment Done" : "Fully Payment Settled";
}

/** Everything that can be said about where a request is: its label, state, waiting step and tab. */
export function pipelineStageInfo(row: PipelineRow, plan: readonly StagePlanItem[] | null | undefined, approvals: readonly ApprovalRecord[] = []): PipelineStageInfo {
  if (row.status === "REJECTED") return { label: "Rejected", state: "REJECTED", stage: null, tab: "rejected" };
  if (row.status === "SENT_BACK") return { label: "Sent Back", state: "SENT_BACK", stage: null, tab: "sent_back" };
  if (row.status === "APPROVED") {
    return { label: paidLabel(row.paymentMode), state: "COMPLETE", stage: null, tab: row.paymentMode === "CASH" ? "payment_done" : "fully_payment_settled" };
  }
  const steps = effectivePlan(plan);
  const stage = steps.find((s) => !stageComplete(s, row, approvals)) ?? null;
  if (!stage) {
    const label = steps.some((s) => s.kind === "PAYMENT") ? paidLabel(row.paymentMode) : ALL_APPROVED_LABEL;
    return { label, state: "COMPLETE", stage: null, tab: "all" };
  }
  switch (stage.kind) {
    case "AUTHORITY":
      return { label: "Waiting on Authority", state: "WAITING", stage, tab: "waiting_authority" };
    case "RECEIVE":
      return { label: "Awaiting Finance Review", state: "WAITING", stage, tab: "awaiting_finance" };
    case "VERIFY":
      return { label: "Received & In Process", state: "WAITING", stage, tab: "received_in_process" };
    case "PAYMENT":
      // Same split as the original: a NEFT request with a part payment recorded is "Partial Payment Done".
      return row.paymentMode === "NEFT" && Number(row.totalPaid) > 0
        ? { label: "Partial Payment Done", state: "WAITING", stage, tab: "partial_payment_done" }
        : { label: "Verified - Ready for Payment", state: "WAITING", stage, tab: "verified_ready_payment" };
    default: {
      const level = steps.filter((s) => s.kind === "APPROVAL" && s.position <= stage.position).length;
      return { label: `Waiting on ${stage.name}`, state: "WAITING", stage, tab: approvalTab(level) };
    }
  }
}

/** The stage label of a request. With the default plan this is exactly what the original pipelineStageFor returned. */
export function pipelineStageFor(row: PipelineRow, plan: readonly StagePlanItem[] | null | undefined, approvals: readonly ApprovalRecord[] = []): string {
  return pipelineStageInfo(row, plan, approvals).label;
}

// ---------------------------------------------------------------------------------------------
// The guard every Finance / authority / approval action calls
// ---------------------------------------------------------------------------------------------

export class StageGuardError extends Error {
  /** 409 = the request is not in the right state for this action (the same code the original returned). */
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "StageGuardError";
  }
}

export type StageGuardResult = { ok: true; stage: StagePlanItem } | { ok: false; status: 409; error: string };

const ALREADY: Record<TypedStageKind, (mode: string) => string> = {
  AUTHORITY: () => "Already recommended by the Recommending Authority.",
  RECEIVE: () => "Already marked Received & In Process.",
  VERIFY: () => "Already verified.",
  PAYMENT: (mode) => (mode === "CASH" ? "Already marked Payment Done." : "This advice is already fully settled."),
};

function blockedMessage(target: StagePlanItem, blocker: StagePlanItem, row: PipelineRow): string {
  if (blocker.kind === "AUTHORITY") return "Awaiting Recommending Authority recommendation first.";
  if (target.kind === "VERIFY" && blocker.kind === "RECEIVE") return "Must be marked Received & In Process before it can be verified.";
  if (target.kind === "PAYMENT" && blocker.kind === "VERIFY") {
    return row.paymentMode === "CASH" ? "Must be verified before Payment Done." : "Must be verified before recording a payment.";
  }
  if (blocker.kind === "APPROVAL") return `Waiting for the "${blocker.name}" approval first.`;
  return `Waiting for "${blocker.name}" first.`;
}

/**
 * May this step be acted on now? The rule (which reproduces the original: receive needs the authority's
 * recommendation, verify needs received, payment needs verified): the request is still SUBMITTED, the
 * step is in this request's plan, it is not complete yet, and every EARLIER step of the plan is complete.
 *
 * `target` is a typed kind ("RECEIVE") or a stage id (any step, and the only way to name an APPROVAL
 * step). Returns `{ ok: false, status: 409, error }` with the original wording where there was one.
 */
export function canActOnStage(
  target: string,
  row: PipelineRow,
  plan: readonly StagePlanItem[] | null | undefined,
  approvals: readonly ApprovalRecord[] = [],
): StageGuardResult {
  const fail = (error: string): StageGuardResult => ({ ok: false, status: 409, error });
  const steps = effectivePlan(plan);
  const stage = isTypedStageKind(target) ? steps.find((s) => s.kind === target) : steps.find((s) => s.id === target);
  if (!stage) return fail("This request's approval steps do not include that step.");
  if (row.status === "REJECTED") return fail("This request has been rejected.");
  if (row.status === "SENT_BACK") return fail("This request has been sent back to the submitter. It can't be actioned until it is resubmitted.");
  if (stageComplete(stage, row, approvals)) {
    return fail(stage.kind === "APPROVAL" ? `The "${stage.name}" approval has already been given.` : ALREADY[stage.kind](row.paymentMode));
  }
  const blocker = steps.find((s) => s.position < stage.position && !stageComplete(s, row, approvals));
  if (blocker) return fail(blockedMessage(stage, blocker, row));
  return { ok: true, stage };
}

/** Same rule as `canActOnStage`, thrown as a StageGuardError. Returns the step that may be acted on. */
export function assertCanActOnStage(
  target: string,
  row: PipelineRow,
  plan: readonly StagePlanItem[] | null | undefined,
  approvals: readonly ApprovalRecord[] = [],
): StagePlanItem {
  const r = canActOnStage(target, row, plan, approvals);
  if (!r.ok) throw new StageGuardError(r.error);
  return r.stage;
}

// ---------------------------------------------------------------------------------------------
// Refunds: the same pipeline over the refund tables
// ---------------------------------------------------------------------------------------------

/**
 * A refund has no status or stage timestamps: the authority's decision is one row (pa_refund_reviews)
 * and the extra levels are pa_request_approvals rows. This maps them onto a PipelineRow so every
 * function here works for refunds too. A SENT_BACK / REJECTED decision by an extra level of the
 * current round counts like the authority's own.
 */
export function refundPipelineRow(
  refund: { revisionCount: number },
  review: { decision: string; decidedAt: Date } | null,
  approvals: readonly ApprovalRecord[] = [],
): PipelineRow {
  const current = approvals.filter((a) => a.revision === refund.revisionCount);
  const rejected = review?.decision === "REJECTED" || current.some((a) => a.decision === "REJECTED");
  const sentBack = review?.decision === "SENT_BACK" || current.some((a) => a.decision === "SENT_BACK");
  return {
    status: rejected ? "REJECTED" : sentBack ? "SENT_BACK" : "SUBMITTED",
    paymentMode: "NEFT",
    totalPaid: "0",
    authorityApprovedAt: review?.decision === "RECOMMENDED" ? review.decidedAt : null,
    financeReceivedAt: null,
    verifiedAt: null,
    paymentDoneAt: null,
    revisionCount: refund.revisionCount,
  };
}

// ---------------------------------------------------------------------------------------------
// Stage tabs (the SQL version of the derivation, over pa_requests)
// ---------------------------------------------------------------------------------------------

/**
 * The original's tabs (lib/admin/filters.ts ADMIN_TABS), minus "advance_payment" (Advance requests are
 * not part of the Payment Desk). Tabs for extra approval levels are `approval_1`, `approval_2` ...
 * ("Waiting on level N", the Nth APPROVAL step of the request's own plan).
 */
export const STAGE_TABS = [
  "waiting_authority",
  "awaiting_finance",
  "received_in_process",
  "verified_ready_payment",
  "partial_payment_done",
  "fully_payment_settled",
  "payment_done",
  "sent_back",
  "rejected",
  "all",
] as const;
export type FixedStageTab = (typeof STAGE_TABS)[number];
export type ApprovalTab = `approval_${number}`;
export type StageTab = FixedStageTab | ApprovalTab;

/** No plan has more extra levels than this (the workflow editor enforces the same limit). */
export const MAX_APPROVAL_LEVELS = 20;

export function approvalTab(level: number): ApprovalTab {
  return `approval_${level}`;
}

/** Reads a tab from a URL parameter; null when it is not a tab. */
export function parseStageTab(value: string | null | undefined): StageTab | null {
  if (!value) return null;
  if ((STAGE_TABS as readonly string[]).includes(value)) return value as FixedStageTab;
  const m = /^approval_(\d{1,2})$/.exec(value);
  if (!m) return null;
  const level = Number(m[1]);
  return level >= 1 && level <= MAX_APPROVAL_LEVELS && String(level) === m[1] ? approvalTab(level) : null;
}
export const isStageTab = (value: string | null | undefined): value is StageTab => parseStageTab(value) !== null;

/** 1 for "approval_1". */
export function approvalLevelOfTab(tab: StageTab): number | null {
  const m = /^approval_(\d+)$/.exec(tab);
  return m ? Number(m[1]) : null;
}

const REQUESTS_TABLE = "pa_requests";
const col = (name: string): SQL => sql`${sql.identifier(REQUESTS_TABLE)}.${sql.identifier(name)}`;

/** The request's plan as jsonb; the original pipeline when none is stored. */
function planSql(): SQL {
  const plan = col("stage_plan");
  const fallback = sql`${JSON.stringify(DEFAULT_STAGE_PLAN)}::jsonb`;
  return sql`(case when jsonb_typeof(${plan}) <> 'array' then ${fallback} when jsonb_array_length(${plan}) = 0 then ${fallback} else ${plan} end)`;
}

/** SQL scalar: the plan item (jsonb) the request is waiting on; null when every step is done. Mirrors `firstIncompleteStage`. */
function currentStageSql(): SQL {
  return sql`(select s.stage from jsonb_array_elements(${planSql()}) with ordinality as s(stage, ord)
    where not (case s.stage->>'kind'
      when 'AUTHORITY' then ${col("authority_approved_at")} is not null
      when 'RECEIVE' then ${col("finance_received_at")} is not null
      when 'VERIFY' then ${col("verified_at")} is not null
      when 'PAYMENT' then (${col("status")} = 'APPROVED' or ${col("payment_done_at")} is not null)
      when 'APPROVAL' then exists (
        select 1 from pa_request_approvals a
        where a.org_id = ${col("org_id")} and a.request_id = ${col("id")} and a.revision = ${col("revision_count")}
          and a.stage_id = s.stage->>'id' and a.decision = 'APPROVED')
      else true end)
    order by (s.stage->>'position')::int, s.ord
    limit 1)`;
}

const statusIs = (status: string): SQL => sql`${col("status")} = ${status}`;
const modeIs = (mode: string): SQL => sql`${col("payment_mode")} = ${mode}`;
const waitingOn = (kind: TypedStageKind): SQL => sql`${statusIs("SUBMITTED")} and ${currentStageSql()}->>'kind' = ${kind}`;
const paren = (inner: SQL): SQL => sql`(${inner})`;

/**
 * The SQL condition (over pa_requests) for a stage tab: the same rows `pipelineStageInfo(...).tab` puts in
 * that tab. With the default plan it is the original buildTabCondition. "all" imposes no condition (undefined).
 *
 *  - waiting_authority / awaiting_finance / received_in_process / verified_ready_payment: SUBMITTED and the
 *    request is waiting on the AUTHORITY / RECEIVE / VERIFY / PAYMENT step (a level in between is waited for first).
 *    verified_ready_payment also needs total_paid = 0 so a NEFT part payment falls into partial_payment_done.
 *  - partial_payment_done: SUBMITTED, NEFT, total_paid > 0.
 *  - fully_payment_settled / payment_done: status APPROVED, NEFT / CASH.
 *  - sent_back / rejected: by status.
 *  - approval_N: SUBMITTED and waiting on the Nth extra level of the request's own plan.
 */
export function stageCondition(tab: StageTab): SQL | undefined {
  const inner = stageConditionInner(tab);
  return inner ? paren(inner) : undefined;
}

function stageConditionInner(tab: StageTab): SQL | undefined {
  switch (tab) {
    case "all":
      return undefined;
    case "waiting_authority":
      return waitingOn("AUTHORITY");
    case "awaiting_finance":
      return waitingOn("RECEIVE");
    case "received_in_process":
      return waitingOn("VERIFY");
    case "verified_ready_payment":
      return sql`${waitingOn("PAYMENT")} and ${col("total_paid")} = ${"0"}`;
    case "partial_payment_done":
      return sql`${statusIs("SUBMITTED")} and ${modeIs("NEFT")} and ${col("total_paid")} > ${"0"}`;
    case "fully_payment_settled":
      return sql`${statusIs("APPROVED")} and ${modeIs("NEFT")}`;
    case "payment_done":
      return sql`${statusIs("APPROVED")} and ${modeIs("CASH")}`;
    case "sent_back":
      return statusIs("SENT_BACK");
    case "rejected":
      return statusIs("REJECTED");
    default: {
      const level = parseStageTab(tab) ? approvalLevelOfTab(tab) : null;
      if (!level) throw new Error(`Unknown stage tab: ${tab}`);
      return sql`${statusIs("SUBMITTED")} and ${currentStageSql()}->>'kind' = 'APPROVAL'
        and (select count(*) from jsonb_array_elements(${planSql()}) as b(stage)
             where b.stage->>'kind' = 'APPROVAL' and (b.stage->>'position')::int <= (${currentStageSql()}->>'position')::int) = ${level}`;
    }
  }
}

/** The tab headings: the original stage names, and "Waiting on level N" for extra levels. */
export function stageTabLabel(tab: StageTab): string {
  if (tab === "all") return "All";
  const level = approvalLevelOfTab(tab);
  if (level) return `Waiting on level ${level}`;
  return STAGE_FOR_TAB[tab as Exclude<FixedStageTab, "all">];
}

// ---------------------------------------------------------------------------------------------
// Stage aging
// ---------------------------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
/** The original's threshold; the organisation's own value is `settings.staleAfterDays`. */
export const STAGE_STALE_AFTER_DAYS = 7;

export interface StageAgingRow extends PipelineRow {
  submittedAt: Date;
  updatedAt: Date | null;
  sentBackAt: Date | null;
  /** The time of the first NEFT payment entry, when there is one. */
  firstPaymentAt: Date | null;
}

/** A request with everything needed to place it in the pipeline. */
export interface AgingSubject {
  row: StageAgingRow;
  plan: readonly StagePlanItem[] | null | undefined;
  approvals?: readonly ApprovalRecord[];
}

/** When the step before `stage` was completed (the moment the request entered `stage`). */
function completedAt(stage: StagePlanItem, row: StageAgingRow, approvals: readonly ApprovalRecord[]): Date | null {
  switch (stage.kind) {
    case "AUTHORITY":
      return row.authorityApprovedAt;
    case "RECEIVE":
      return row.financeReceivedAt;
    case "VERIFY":
      return row.verifiedAt;
    case "PAYMENT":
      return row.paymentDoneAt;
    default:
      return approvalFor(stage, row, approvals)?.actedAt ?? null;
  }
}

/** When the request entered the step it is in now (null once it is paid or rejected). */
export function currentStageEnteredAt({ row, plan, approvals = [] }: AgingSubject): Date | null {
  const info = pipelineStageInfo(row, plan, approvals);
  if (info.state === "SENT_BACK") return row.sentBackAt;
  if (info.state !== "WAITING" || !info.stage) return null;
  const steps = effectivePlan(plan);
  const index = steps.findIndex((s) => s.id === info.stage!.id);
  // The first step is entered on submission (on the resubmission time after a send-back), as in the original.
  if (index <= 0) return row.revisionCount > 0 ? (row.updatedAt ?? row.submittedAt) : row.submittedAt;
  if (info.label === "Partial Payment Done") return row.firstPaymentAt;
  return completedAt(steps[index - 1], row, approvals);
}

export interface StageAging {
  stage: string;
  enteredAt: Date;
  days: number;
  label: string;
  isStale: boolean;
}

/** "3 days in Verified - Ready for Payment", flagged stale after `staleAfterDays` (default 7, the original). Null for finished requests. */
export function stageAging(subject: AgingSubject, opts: { now?: Date; staleAfterDays?: number } = {}): StageAging | null {
  const now = opts.now ?? new Date();
  const staleAfterDays = opts.staleAfterDays ?? STAGE_STALE_AFTER_DAYS;
  const stage = pipelineStageInfo(subject.row, subject.plan, subject.approvals ?? []).label;
  const enteredAt = currentStageEnteredAt(subject);
  if (!enteredAt) return null;
  const days = Math.max(0, Math.floor((now.getTime() - enteredAt.getTime()) / DAY_MS));
  return { stage, enteredAt, days, label: `${days} ${days === 1 ? "day" : "days"} in ${stage}`, isStale: days > staleAfterDays };
}

/** Open work is ordered by its current-stage entry time (oldest first); finished rows follow, newest submission first. */
export function compareByCurrentStageAge(a: AgingSubject, b: AgingSubject): number {
  const aEntered = currentStageEnteredAt(a)?.getTime();
  const bEntered = currentStageEnteredAt(b)?.getTime();
  if (aEntered !== undefined && bEntered !== undefined) return aEntered - bEntered;
  if (aEntered !== undefined) return -1;
  if (bEntered !== undefined) return 1;
  return b.row.submittedAt.getTime() - a.row.submittedAt.getTime();
}

// ---------------------------------------------------------------------------------------------
// Stage colours
// ---------------------------------------------------------------------------------------------

export interface StageStyle {
  /** Short badge text, never the full tab-length label. */
  shortLabel: string;
  /** Per-row badge / chip: tinted background, dark text, subtle border. */
  badge: string;
  /** Active tab: solid background, white text. */
  tabActive: string;
  /** Inactive tab: tinted background, coloured text and border, same family as the badge. */
  tabInactive: string;
  /** Small solid dot for legends and dashboard cards. */
  dot: string;
}

const PAID_STYLE: StageStyle = {
  shortLabel: "Paid",
  badge: "bg-[#2e8b57]/15 text-[#1e5c39] border-[#2e8b57]/40",
  tabActive: "bg-[#2e8b57] text-white border-[#2e8b57]",
  tabInactive: "bg-[#2e8b57]/10 text-[#1e5c39] border-[#2e8b57]/40 hover:border-[#2e8b57]",
  dot: "bg-[#2e8b57]",
};

/** One colour per standard stage (the original's, unchanged). "Fully Payment Settled" and "Payment Done" are the same object, so they cannot drift apart. */
export const STAGE_STYLE: Record<StandardStageLabel, StageStyle> = {
  "Waiting on Authority": {
    shortLabel: "Submitted",
    badge: "bg-slate-100 text-slate-700 border-slate-300",
    tabActive: "bg-slate-600 text-white border-slate-600",
    tabInactive: "bg-slate-50 text-slate-600 border-slate-300 hover:border-slate-500",
    dot: "bg-slate-500",
  },
  "Awaiting Finance Review": {
    // This label uses the Authority's business action: Recommended.
    shortLabel: "Recommended",
    badge: "bg-[#e8a33d]/15 text-[#8a5a12] border-[#e8a33d]/40",
    tabActive: "bg-[#e8a33d] text-white border-[#e8a33d]",
    tabInactive: "bg-[#e8a33d]/10 text-[#8a5a12] border-[#e8a33d]/40 hover:border-[#e8a33d]",
    dot: "bg-[#e8a33d]",
  },
  "Received & In Process": {
    shortLabel: "In Process",
    badge: "bg-blue-100 text-blue-700 border-blue-300",
    tabActive: "bg-blue-600 text-white border-blue-600",
    tabInactive: "bg-blue-50 text-blue-600 border-blue-300 hover:border-blue-500",
    dot: "bg-blue-600",
  },
  "Verified - Ready for Payment": {
    shortLabel: "Verified",
    badge: "bg-teal-100 text-teal-700 border-teal-300",
    tabActive: "bg-teal-600 text-white border-teal-600",
    tabInactive: "bg-teal-50 text-teal-600 border-teal-300 hover:border-teal-500",
    dot: "bg-teal-600",
  },
  "Partial Payment Done": {
    shortLabel: "Partial Paid",
    badge: "bg-orange-100 text-orange-700 border-orange-300",
    tabActive: "bg-orange-600 text-white border-orange-600",
    tabInactive: "bg-orange-50 text-orange-600 border-orange-300 hover:border-orange-500",
    dot: "bg-orange-600",
  },
  "Fully Payment Settled": PAID_STYLE,
  "Payment Done": PAID_STYLE,
  "Sent Back": {
    shortLabel: "Sent Back",
    badge: "bg-amber-100 text-amber-800 border-amber-300",
    tabActive: "bg-amber-600 text-white border-amber-600",
    tabInactive: "bg-amber-50 text-amber-700 border-amber-300 hover:border-amber-500",
    dot: "bg-amber-600",
  },
  Rejected: {
    shortLabel: "Rejected",
    badge: "bg-red-100 text-red-950 border-red-400",
    tabActive: "bg-red-900 text-white border-red-900",
    tabInactive: "bg-red-50 text-red-950 border-red-400 hover:border-red-900",
    dot: "bg-red-900",
  },
};

/** An extra approval level: its own indigo family (no standard stage uses it). */
export const APPROVAL_STAGE_STYLE: StageStyle = {
  shortLabel: "Approval",
  badge: "bg-indigo-100 text-indigo-700 border-indigo-300",
  tabActive: "bg-indigo-600 text-white border-indigo-600",
  tabInactive: "bg-indigo-50 text-indigo-600 border-indigo-300 hover:border-indigo-500",
  dot: "bg-indigo-600",
};

/** The standard stages in the fixed display order of the tab bar, the dashboard cards and the legend. */
export const PIPELINE_STAGE_ORDER: StandardStageLabel[] = [...STANDARD_STAGE_LABELS];

/** Maps each stage tab (every tab except "all") to the standard stage it represents. */
export const STAGE_FOR_TAB: Record<Exclude<FixedStageTab, "all">, StandardStageLabel> = {
  waiting_authority: "Waiting on Authority",
  awaiting_finance: "Awaiting Finance Review",
  received_in_process: "Received & In Process",
  verified_ready_payment: "Verified - Ready for Payment",
  partial_payment_done: "Partial Payment Done",
  fully_payment_settled: "Fully Payment Settled",
  payment_done: "Payment Done",
  sent_back: "Sent Back",
  rejected: "Rejected",
};

const isStandardLabel = (label: string): label is StandardStageLabel => Object.prototype.hasOwnProperty.call(STAGE_STYLE, label);

/** The colours for any label `pipelineStageFor` can return: a standard stage, or "Waiting on <level>". */
export function stageStyleFor(label: string): StageStyle {
  if (isStandardLabel(label)) return STAGE_STYLE[label];
  const level = label.replace(/^Waiting on /, "");
  return { ...APPROVAL_STAGE_STYLE, shortLabel: level.length > 18 ? `${level.slice(0, 17)}…` : level };
}
