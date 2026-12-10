/**
 * One request as a row of the Authority / Team dashboards (Pending, History, My requests, Team) and of the Excel
 * report: the columns the tables read, and the shaping of a database row into what a table shows (reference
 * number, stage, how long it has been there, the authority's decision, the sent-back indicators).
 *
 * Pure: no database access and no clock (the caller passes `now`). The columns are the SAME for the table and the
 * report, so the report can never hold a column the table does not have. No bank details here: a dashboard shows no more
 * than the Finance-free fields below.
 */
import { paAuthorities, paRequests, type StagePlanItem } from "../../../db/schema-payadv";
import { documentLabelFor, displayNoFor, submissionTypeLabelFor, type PaymentMode, type RequestTypeLabels } from "../document-identity";
import { compareByCurrentStageAge, pipelineStageInfo, stageAging, type AgingSubject, type ApprovalRecord, type PipelineState } from "../pipeline";
import { sentBackStatus } from "../send-back-status";

/** The select list of every dashboard query (joined to the authority for its name). */
export const dashboardColumns = {
  id: paRequests.id,
  requestType: paRequests.requestType,
  serialNo: paRequests.serialNo,
  cashVoucherNo: paRequests.cashVoucherNo,
  paymentMode: paRequests.paymentMode,
  payeeName: paRequests.payeeName,
  nature: paRequests.natureOfExpenditure,
  amount: paRequests.amount,
  billNo: paRequests.billNo,
  submittedBy: paRequests.submittedByName,
  submittedByDepartment: paRequests.submittedByDepartment,
  branch: paRequests.branch,
  recommendingAuthorityId: paRequests.recommendingAuthorityId,
  authorityName: paAuthorities.name,
  submittedAt: paRequests.submittedAt,
  updatedAt: paRequests.updatedAt,
  status: paRequests.status,
  approvedAt: paRequests.authorityApprovedAt,
  rejectedAt: paRequests.authorityRejectedAt,
  authorityRemarks: paRequests.authorityRemarks,
  adminRemarks: paRequests.adminRemarks,
  sentBackAt: paRequests.sentBackAt,
  editTokenExpiresAt: paRequests.editTokenExpiresAt,
  financeReceivedAt: paRequests.financeReceivedAt,
  verifiedAt: paRequests.verifiedAt,
  paymentDoneAt: paRequests.paymentDoneAt,
  totalPaid: paRequests.totalPaid,
  revisionCount: paRequests.revisionCount,
  finalRejectedAt: paRequests.rejectedAt,
  finalRejectionRemarks: paRequests.rejectionRemarks,
  stagePlan: paRequests.stagePlan,
} as const;

export interface DashboardRecord {
  id: string;
  requestType: string;
  serialNo: string;
  cashVoucherNo: string | null;
  paymentMode: string;
  payeeName: string;
  nature: string;
  amount: string;
  billNo: string;
  submittedBy: string;
  submittedByDepartment: string;
  branch: string | null;
  recommendingAuthorityId: string;
  authorityName: string | null;
  submittedAt: Date;
  updatedAt: Date | null;
  status: string;
  approvedAt: Date | null;
  rejectedAt: Date | null;
  authorityRemarks: string | null;
  adminRemarks: string | null;
  sentBackAt: Date | null;
  editTokenExpiresAt: Date | null;
  financeReceivedAt: Date | null;
  verifiedAt: Date | null;
  paymentDoneAt: Date | null;
  totalPaid: string;
  revisionCount: number;
  finalRejectedAt: Date | null;
  finalRejectionRemarks: string | null;
  stagePlan: StagePlanItem[];
}

/** What the person themselves decided on a request (an approval level, when it is not the Recommending Authority's decision). */
export interface LevelDecision {
  decision: string;
  stageName: string;
  remarks: string | null;
  actedAt: Date;
}

/** The History column "Decision": which stage colour to show, with which text, when, and the remarks that went with it. */
export interface DecisionInfo {
  kind: "RECOMMENDED" | "APPROVED" | "SENT_BACK" | "REJECTED";
  /** The stage whose colours the badge uses (a standard stage label, or "Waiting on <level>"). */
  badgeStage: string;
  /** Text instead of the badge's short label (approval levels: "Approved"). */
  badgeLabel?: string;
  at: Date | null;
  remarks: string | null;
  /** The approval level's name, when the decision was a level's. */
  levelName?: string;
}

export interface DashboardRow {
  id: string;
  reference: string;
  documentLabel: string;
  /** The request type's own name ("Payment Advice", "Cash Voucher"), as the PDF button says it. */
  typeLabel: string;
  payeeName: string;
  particulars: string;
  amount: string;
  submittedBy: string;
  submittedAt: Date;
  status: string;
  stageLabel: string;
  stageTab: string;
  stageState: PipelineState;
  aging: { label: string; isStale: boolean } | null;
  revisionCount: number;
  adminRemarks: string | null;
  decision: DecisionInfo | null;
  sentBack: { label: string; isStale: boolean; isExpired: boolean } | null;
}

export interface ShapeContext {
  now: Date;
  staleAfterDays: number;
  labels?: RequestTypeLabels;
  approvals: ReadonlyMap<string, readonly ApprovalRecord[]>;
  firstPayments: ReadonlyMap<string, Date>;
  /** The viewer's own authority, when they may act as one: their decisions on requests addressed to them are the authority's. */
  authorityId?: string | null;
  levelDecisions?: ReadonlyMap<string, LevelDecision>;
}

const subjectOf = (r: DashboardRecord, ctx: Pick<ShapeContext, "approvals" | "firstPayments">): AgingSubject => ({
  row: {
    status: r.status,
    paymentMode: r.paymentMode,
    totalPaid: r.totalPaid,
    authorityApprovedAt: r.approvedAt,
    financeReceivedAt: r.financeReceivedAt,
    verifiedAt: r.verifiedAt,
    paymentDoneAt: r.paymentDoneAt,
    revisionCount: r.revisionCount,
    submittedAt: r.submittedAt,
    updatedAt: r.updatedAt,
    sentBackAt: r.sentBackAt,
    firstPaymentAt: ctx.firstPayments.get(r.id) ?? null,
  },
  plan: r.stagePlan,
  approvals: ctx.approvals.get(r.id) ?? [],
});

/** The authority's decision on a request, as the History tab shows it: Rejected, else Recommended, else Sent Back (the original rule). */
function authorityDecision(r: DashboardRecord): DecisionInfo | null {
  if (r.status === "REJECTED") return { kind: "REJECTED", badgeStage: "Rejected", at: r.finalRejectedAt ?? r.approvedAt ?? r.rejectedAt, remarks: r.finalRejectionRemarks ?? r.authorityRemarks };
  if (r.approvedAt) return { kind: "RECOMMENDED", badgeStage: "Awaiting Finance Review", at: r.approvedAt, remarks: r.authorityRemarks };
  if (r.rejectedAt) return { kind: "SENT_BACK", badgeStage: "Sent Back", at: r.rejectedAt, remarks: r.authorityRemarks };
  return null;
}

function levelDecisionInfo(d: LevelDecision): DecisionInfo {
  if (d.decision === "REJECTED") return { kind: "REJECTED", badgeStage: "Rejected", at: d.actedAt, remarks: d.remarks, levelName: d.stageName };
  if (d.decision === "SENT_BACK") return { kind: "SENT_BACK", badgeStage: "Sent Back", at: d.actedAt, remarks: d.remarks, levelName: d.stageName };
  return { kind: "APPROVED", badgeStage: `Waiting on ${d.stageName}`, badgeLabel: "Approved", at: d.actedAt, remarks: d.remarks, levelName: d.stageName };
}

/** One database row as a table row. */
export function shapeDashboardRow(r: DashboardRecord, ctx: ShapeContext): DashboardRow {
  const subject = subjectOf(r, ctx);
  const info = pipelineStageInfo(subject.row, subject.plan, subject.approvals);
  const aging = stageAging(subject, { now: ctx.now, staleAfterDays: ctx.staleAfterDays });
  const sentBack = r.status === "SENT_BACK" ? sentBackStatus(r.sentBackAt, r.editTokenExpiresAt, ctx.now, ctx.staleAfterDays) : null;
  const asAuthority = !!ctx.authorityId && r.recommendingAuthorityId === ctx.authorityId ? authorityDecision(r) : null;
  const level = ctx.levelDecisions?.get(r.id);
  const decision = asAuthority ?? (level ? levelDecisionInfo(level) : null);
  const paymentMode = r.paymentMode as PaymentMode;
  return {
    id: r.id,
    reference: displayNoFor(paymentMode, r.serialNo, r.cashVoucherNo),
    documentLabel: documentLabelFor(paymentMode, ctx.labels),
    typeLabel: submissionTypeLabelFor(paymentMode, ctx.labels),
    payeeName: r.payeeName,
    particulars: r.nature,
    amount: r.amount,
    submittedBy: r.submittedBy,
    submittedAt: r.submittedAt,
    status: r.status,
    stageLabel: info.label,
    stageTab: info.tab,
    stageState: info.state,
    aging: aging ? { label: aging.label, isStale: aging.isStale } : null,
    revisionCount: r.revisionCount,
    adminRemarks: r.adminRemarks,
    decision,
    sentBack: sentBack ? { label: sentBack.label, isStale: sentBack.isStale, isExpired: sentBack.isExpired } : null,
  };
}

/**
 * Many rows. `byAge` puts the oldest time in the current stage first (the dashboard's default order when no sort
 * is chosen, as in the original); otherwise the order the query gave is kept.
 */
export function shapeDashboardRows(records: DashboardRecord[], ctx: ShapeContext, byAge: boolean): DashboardRow[] {
  const ordered = byAge ? [...records].sort((a, b) => compareByCurrentStageAge(subjectOf(a, ctx), subjectOf(b, ctx))) : records;
  return ordered.map((r) => shapeDashboardRow(r, ctx));
}
