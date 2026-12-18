import { describe, expect, it } from "vitest";
import type { StagePlanItem } from "../../../db/schema-payadv";
import { DEFAULT_REFUND_PLAN, effectiveRefundPlan, isWaiting, refundChipClass, refundStanding, refundStatusLabel, remarksLabel, type RefundApprovalLike } from "./status";

const AUTHORITY: StagePlanItem = { id: "s-auth", position: 1, kind: "AUTHORITY", name: "Recommending Authority" };
const L1: StagePlanItem = { id: "s-l1", position: 2, kind: "APPROVAL", name: "Department Head", approverMode: "DEPARTMENT_HEAD" };
const L2: StagePlanItem = { id: "s-l2", position: 3, kind: "APPROVAL", name: "Finance Controller", approverMode: "ROLE" };
const WITH_LEVELS = [AUTHORITY, L1, L2];

const at = (iso: string) => new Date(iso);
const review = (decision: string, iso = "2026-11-24T08:00:00Z", remarks: string | null = null, decidedByName = "Aniruddha Brahma") => ({ decision, decidedAt: at(iso), decidedByName, remarks });
const level = (stage: StagePlanItem, decision: string, revision = 0, iso = "2026-11-25T08:00:00Z", remarks: string | null = null): RefundApprovalLike => ({
  stageId: stage.id,
  stageName: stage.name,
  revision,
  decision,
  actedAt: at(iso),
  actedByName: `${stage.name} person`,
  remarks,
});

describe("the default refund plan", () => {
  it("is the Recommending Authority alone, never the Payment Advice chain", () => {
    expect(DEFAULT_REFUND_PLAN.map((s) => s.kind)).toEqual(["AUTHORITY"]);
    expect(effectiveRefundPlan([]).map((s) => s.kind)).toEqual(["AUTHORITY"]);
    expect(effectiveRefundPlan(null).map((s) => s.kind)).toEqual(["AUTHORITY"]);
  });

  it("uses a stored plan in position order", () => {
    expect(effectiveRefundPlan([L1, AUTHORITY]).map((s) => s.id)).toEqual(["s-auth", "s-l1"]);
  });
});

describe("refundStanding with the default workflow: the original's labels", () => {
  const refund = { revisionCount: 0, stagePlan: [AUTHORITY] };

  it("waits for the recommendation until the authority decides", () => {
    const s = refundStanding(refund, null);
    expect(s).toMatchObject({ key: "WAITING", label: "Waiting for recommendation", waitingOn: AUTHORITY });
    expect(isWaiting(s.key)).toBe(true);
  });

  it("a refund with no stored plan behaves the same (it is not the 4-step advice plan)", () => {
    expect(refundStanding({ revisionCount: 0, stagePlan: [] }, null).key).toBe("WAITING");
    expect(refundStanding({ revisionCount: 0, stagePlan: [] }, review("RECOMMENDED")).key).toBe("RECOMMENDED");
  });

  it("Recommended on <date in India time>", () => {
    const s = refundStanding(refund, review("RECOMMENDED", "2026-11-24T20:00:00Z"));
    // 20:00 UTC on the 24th is 01:30 on the 25th in India.
    expect(s).toMatchObject({ key: "RECOMMENDED", label: "Recommended on 25/11/2026", decidedByName: "Aniruddha Brahma" });
    expect(isWaiting(s.key)).toBe(false);
  });

  it("Sent back on <date> with the remarks", () => {
    const s = refundStanding(refund, review("SENT_BACK", "2026-11-24T08:00:00Z", "Attach the cheque"));
    expect(s).toMatchObject({ key: "SENT_BACK", label: "Sent back on 24/11/2026", remarks: "Attach the cheque", decidedByName: "Aniruddha Brahma", byLevel: null });
  });

  it("Rejected on <date> with the reason", () => {
    const s = refundStanding(refund, review("REJECTED", "2026-11-24T08:00:00Z", "Not ours"));
    expect(s).toMatchObject({ key: "REJECTED", label: "Rejected on 24/11/2026", remarks: "Not ours" });
  });
});

describe("refundStanding with approval levels", () => {
  const refund = { revisionCount: 0, stagePlan: WITH_LEVELS };

  it("still waits for the authority first", () => {
    expect(refundStanding(refund, null, [level(L1, "APPROVED")]).key).toBe("WAITING");
  });

  it("after the recommendation it waits on the first level, by name", () => {
    const s = refundStanding(refund, review("RECOMMENDED"));
    expect(s).toMatchObject({ key: "WAITING_LEVEL", label: "Waiting on Department Head", waitingOn: L1, decidedByName: "Aniruddha Brahma" });
    expect(isWaiting(s.key)).toBe(true);
  });

  it("moves on level by level and is Approved when the last level has approved", () => {
    const one = refundStanding(refund, review("RECOMMENDED"), [level(L1, "APPROVED")]);
    expect(one).toMatchObject({ key: "WAITING_LEVEL", label: "Waiting on Finance Controller" });
    const both = refundStanding(refund, review("RECOMMENDED"), [level(L1, "APPROVED", 0, "2026-11-25T08:00:00Z"), level(L2, "APPROVED", 0, "2026-11-26T08:00:00Z")]);
    expect(both).toMatchObject({ key: "APPROVED", label: "Approved on 26/11/2026", waitingOn: null });
  });

  it("a level that sends it back (or rejects it) decides it, and is named", () => {
    const back = refundStanding(refund, review("RECOMMENDED"), [level(L1, "SENT_BACK", 0, "2026-11-25T08:00:00Z", "Wrong cost centre")]);
    expect(back).toMatchObject({ key: "SENT_BACK", label: "Sent back on 25/11/2026", remarks: "Wrong cost centre", byLevel: "Department Head", decidedByName: "Department Head person" });
    const no = refundStanding(refund, review("RECOMMENDED"), [level(L1, "APPROVED"), level(L2, "REJECTED", 0, "2026-11-27T08:00:00Z", "Over budget")]);
    expect(no).toMatchObject({ key: "REJECTED", label: "Rejected on 27/11/2026", remarks: "Over budget", byLevel: "Finance Controller" });
  });

  it("decisions of an earlier round do not count after a resubmission", () => {
    const resubmitted = { revisionCount: 1, stagePlan: WITH_LEVELS };
    const s = refundStanding(resubmitted, null, [level(L1, "APPROVED", 0), level(L2, "SENT_BACK", 0, "2026-11-26T08:00:00Z", "Fix")]);
    expect(s).toMatchObject({ key: "WAITING", label: "Waiting for recommendation" });
    // ... and approvals of this round count again.
    expect(refundStanding(resubmitted, review("RECOMMENDED"), [level(L1, "APPROVED", 0), level(L1, "APPROVED", 1)]).label).toBe("Waiting on Finance Controller");
  });
});

describe("chip, remarks line and the bare review label", () => {
  it("the chip colours are the original's", () => {
    expect(refundChipClass("WAITING")).toBe("bg-gray-100 text-gray-700");
    expect(refundChipClass("RECOMMENDED")).toBe("bg-green-50 text-green-800");
    expect(refundChipClass("APPROVED")).toBe("bg-green-50 text-green-800");
    expect(refundChipClass("SENT_BACK")).toBe("bg-amber-50 text-amber-800");
    expect(refundChipClass("REJECTED")).toBe("bg-red-50 text-red-800");
  });

  it("calls the line under the chip Reason for a rejection and Remarks otherwise", () => {
    expect(remarksLabel("REJECTED")).toBe("Reason");
    expect(remarksLabel("SENT_BACK")).toBe("Remarks");
  });

  it("refundStatusLabel reads a bare review row like the original", () => {
    expect(refundStatusLabel(null)).toBe("Waiting for recommendation");
    expect(refundStatusLabel({ decision: "RECOMMENDED", decidedAt: at("2026-11-24T08:00:00Z") })).toBe("Recommended on 24/11/2026");
    expect(refundStatusLabel({ decision: "REJECTED", decidedAt: at("2026-11-24T08:00:00Z") })).toBe("Rejected on 24/11/2026");
    expect(refundStatusLabel({ decision: "SENT_BACK", decidedAt: at("2026-11-24T08:00:00Z") })).toBe("Sent back on 24/11/2026");
  });
});
