import { describe, expect, it } from "vitest";
import type { StagePlanItem } from "../../../db/schema-payadv";
import { shapeDashboardRow, shapeDashboardRows, type DashboardRecord, type ShapeContext } from "./rows";

const day = (d: number) => new Date(Date.UTC(2026, 8, d, 6));
const NOW = day(20);
const AUTH = "auth-1";

const record = (over: Partial<DashboardRecord> = {}): DashboardRecord => ({
  id: "r1",
  requestType: "PAYMENT_ADVICE",
  serialNo: "ORG/NEFT/2026-27/0001",
  cashVoucherNo: null,
  paymentMode: "NEFT",
  payeeName: "Acme",
  nature: "Printing",
  amount: "1500.00",
  billNo: "B-1",
  submittedBy: "Asha",
  submittedByDepartment: "Sales",
  branch: "Pune",
  recommendingAuthorityId: AUTH,
  authorityName: "Dr. Rao",
  submittedAt: day(1),
  updatedAt: null,
  status: "SUBMITTED",
  approvedAt: null,
  rejectedAt: null,
  authorityRemarks: null,
  adminRemarks: null,
  sentBackAt: null,
  editTokenExpiresAt: null,
  financeReceivedAt: null,
  verifiedAt: null,
  paymentDoneAt: null,
  totalPaid: "0",
  revisionCount: 0,
  finalRejectedAt: null,
  finalRejectionRemarks: null,
  stagePlan: [],
  ...over,
});

const ctx = (over: Partial<ShapeContext> = {}): ShapeContext => ({ now: NOW, staleAfterDays: 7, approvals: new Map(), firstPayments: new Map(), authorityId: AUTH, ...over });

describe("a dashboard row", () => {
  it("shows the reference, stage and how long the request has been there (stale after the organisation's days)", () => {
    const row = shapeDashboardRow(record(), ctx());
    expect(row).toMatchObject({ reference: "ORG/NEFT/2026-27/0001", stageLabel: "Waiting on Authority", stageTab: "waiting_authority", typeLabel: "Payment Advice", documentLabel: "Payment Advice" });
    expect(row.aging).toEqual({ label: "19 days in Waiting on Authority", isStale: true });
    expect(shapeDashboardRow(record(), ctx({ staleAfterDays: 30 })).aging?.isStale).toBe(false);
  });

  it("a Cash row shows its voucher number, named by the organisation's own words", () => {
    const row = shapeDashboardRow(record({ paymentMode: "CASH", cashVoucherNo: "ORG/CASH/0007" }), ctx({ labels: { CASH_VOUCHER: "Petty Cash Slip" } }));
    expect(row.reference).toBe("ORG/CASH/0007");
    expect(row.typeLabel).toBe("Petty Cash Slip");
    expect(row.documentLabel).toBe("Petty Cash Slip");
  });

  it("the stage follows the request's own workflow: a request waiting on an extra approval level says so", () => {
    const plan: StagePlanItem[] = [
      { id: "s1", position: 1, kind: "AUTHORITY", name: "Recommending Authority" },
      { id: "s2", position: 2, kind: "APPROVAL", name: "Budget Committee" },
      { id: "s3", position: 3, kind: "RECEIVE", name: "Finance review" },
    ];
    const row = shapeDashboardRow(record({ approvedAt: day(3), stagePlan: plan }), ctx());
    expect(row.stageLabel).toBe("Waiting on Budget Committee");
    expect(row.stageTab).toBe("approval_1");
    const decided = shapeDashboardRow(record({ approvedAt: day(3), stagePlan: plan }), ctx({ approvals: new Map([["r1", [{ stageId: "s2", revision: 0, decision: "APPROVED", actedAt: day(4) }]]]) }));
    expect(decided.stageLabel).toBe("Awaiting Finance Review");
  });

  it("a sent-back request carries the sent-back indicators", () => {
    const row = shapeDashboardRow(record({ status: "SENT_BACK", sentBackAt: day(10), editTokenExpiresAt: day(12) }), ctx());
    expect(row.stageLabel).toBe("Sent Back");
    expect(row.sentBack).toEqual({ label: "Sent back 10 days ago", isStale: true, isExpired: true });
    expect(shapeDashboardRow(record(), ctx()).sentBack).toBeNull();
  });

  it("the History decision of the authority is the original's: Rejected, else Recommended, else Sent Back", () => {
    expect(shapeDashboardRow(record({ status: "REJECTED", finalRejectedAt: day(5), finalRejectionRemarks: "No budget", approvedAt: day(3) }), ctx()).decision).toMatchObject({ kind: "REJECTED", badgeStage: "Rejected", remarks: "No budget", at: day(5) });
    expect(shapeDashboardRow(record({ approvedAt: day(3), authorityRemarks: "ok" }), ctx()).decision).toMatchObject({ kind: "RECOMMENDED", badgeStage: "Awaiting Finance Review", at: day(3) });
    expect(shapeDashboardRow(record({ status: "SENT_BACK", rejectedAt: day(4), authorityRemarks: "fix" }), ctx()).decision).toMatchObject({ kind: "SENT_BACK", remarks: "fix" });
    expect(shapeDashboardRow(record(), ctx()).decision).toBeNull();
  });

  it("a request addressed to someone else shows what the viewer's own approval level decided, never the authority's decision", () => {
    const levelDecisions = new Map([["r1", { decision: "APPROVED", stageName: "Budget Committee", remarks: null, actedAt: day(6) }]]);
    const row = shapeDashboardRow(record({ recommendingAuthorityId: "someone-else", approvedAt: day(3) }), ctx({ levelDecisions }));
    expect(row.decision).toMatchObject({ kind: "APPROVED", badgeLabel: "Approved", levelName: "Budget Committee", at: day(6) });
    expect(shapeDashboardRow(record({ recommendingAuthorityId: "someone-else", approvedAt: day(3) }), ctx()).decision).toBeNull();
  });
});

describe("the default order", () => {
  it("puts the request that has waited longest in its current stage first", () => {
    const older = record({ id: "older", submittedAt: day(2) });
    const newer = record({ id: "newer", submittedAt: day(9) });
    expect(shapeDashboardRows([newer, older], ctx(), true).map((r) => r.id)).toEqual(["older", "newer"]);
    expect(shapeDashboardRows([newer, older], ctx(), false).map((r) => r.id)).toEqual(["newer", "older"]);
  });
});
