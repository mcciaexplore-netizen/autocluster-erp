import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { StagePlanItem } from "../../db/schema-payadv";
import {
  ALL_APPROVED_LABEL,
  DEFAULT_STAGE_PLAN,
  PIPELINE_STAGE_ORDER,
  STAGE_FOR_TAB,
  STAGE_STYLE,
  STAGE_TABS,
  StageGuardError,
  approvalTab,
  assertCanActOnStage,
  canActOnStage,
  compareByCurrentStageAge,
  currentStageEnteredAt,
  effectivePlan,
  firstIncompleteStage,
  isStageTab,
  parseStageTab,
  pipelineStageFor,
  pipelineStageInfo,
  refundPipelineRow,
  stageAging,
  stageComplete,
  stageCondition,
  stageStyleFor,
  stageTabLabel,
  type AgingSubject,
  type ApprovalRecord,
  type PipelineRow,
  type StageAgingRow,
  type StageTab,
} from "./pipeline";

const base: PipelineRow = {
  status: "SUBMITTED",
  paymentMode: "NEFT",
  totalPaid: "0",
  authorityApprovedAt: null,
  financeReceivedAt: null,
  verifiedAt: null,
  paymentDoneAt: null,
  revisionCount: 0,
};
const t = new Date("2026-09-01T06:30:00.000Z");

/** AUTHORITY, "Director" (level 1), RECEIVE, "Trustee" (level 2), VERIFY, PAYMENT. */
const plan: StagePlanItem[] = [
  { id: "s-auth", position: 1, kind: "AUTHORITY", name: "Recommending Authority" },
  { id: "s-dir", position: 2, kind: "APPROVAL", name: "Director", approverMode: "ROLE", approverRoleId: "r1" },
  { id: "s-recv", position: 3, kind: "RECEIVE", name: "Received & In Process" },
  { id: "s-tru", position: 4, kind: "APPROVAL", name: "Trustee", approverMode: "REPORTING_MANAGER" },
  { id: "s-ver", position: 5, kind: "VERIFY", name: "Verified" },
  { id: "s-pay", position: 6, kind: "PAYMENT", name: "Payment" },
];
const approved = (stageId: string, over: Partial<ApprovalRecord> = {}): ApprovalRecord => ({ stageId, revision: 0, decision: "APPROVED", actedAt: t, ...over });

describe("pipelineStageFor with the default plan (the original's table)", () => {
  it.each([
    [{}, "Waiting on Authority"],
    [{ authorityApprovedAt: t }, "Awaiting Finance Review"],
    [{ authorityApprovedAt: t, financeReceivedAt: t }, "Received & In Process"],
    [{ authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t }, "Verified - Ready for Payment"],
    [{ authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t, totalPaid: "25" }, "Partial Payment Done"],
    [{ status: "APPROVED" }, "Fully Payment Settled"],
    [{ status: "APPROVED", paymentMode: "CASH" }, "Payment Done"],
    [{ status: "SENT_BACK" }, "Sent Back"],
    [{ status: "REJECTED" }, "Rejected"],
  ] as const)("derives a pipeline stage", (changes, expected) => {
    const row = { ...base, ...changes };
    expect(pipelineStageFor(row, DEFAULT_STAGE_PLAN, [])).toBe(expected);
    // A request with no stored plan behaves as the default plan.
    expect(pipelineStageFor(row, [], [])).toBe(expected);
    expect(pipelineStageFor(row, null)).toBe(expected);
  });

  it("a Cash request that is verified is Ready for Payment (total_paid is only for NEFT part payments)", () => {
    const row = { ...base, paymentMode: "CASH", authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t, totalPaid: "50" };
    expect(pipelineStageFor(row, null)).toBe("Verified - Ready for Payment");
  });

  it("keeps the original's fallback for a SUBMITTED row whose Cash payment date is set", () => {
    const row = { ...base, paymentMode: "CASH", authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t, paymentDoneAt: t };
    expect(pipelineStageFor(row, null)).toBe("Payment Done");
  });
});

describe("pipelineStageFor with extra approval levels", () => {
  it("waits on the first incomplete level by its name", () => {
    const row = { ...base, authorityApprovedAt: t };
    expect(pipelineStageFor(row, plan, [])).toBe("Waiting on Director");
    expect(pipelineStageInfo(row, plan, []).tab).toBe("approval_1");
    const afterDirector = [approved("s-dir")];
    expect(pipelineStageFor(row, plan, afterDirector)).toBe("Awaiting Finance Review");
    const received = { ...row, financeReceivedAt: t };
    expect(pipelineStageFor(received, plan, afterDirector)).toBe("Waiting on Trustee");
    expect(pipelineStageInfo(received, plan, afterDirector).tab).toBe("approval_2");
    expect(pipelineStageFor(received, plan, [...afterDirector, approved("s-tru")])).toBe("Received & In Process");
  });

  it("does not use approvals of an older round or other decisions", () => {
    const row = { ...base, authorityApprovedAt: t, revisionCount: 1 };
    expect(pipelineStageFor(row, plan, [approved("s-dir", { revision: 0 })])).toBe("Waiting on Director");
    expect(pipelineStageFor({ ...row, revisionCount: 0 }, plan, [approved("s-dir", { decision: "SENT_BACK" })])).toBe("Waiting on Director");
    expect(pipelineStageFor(row, plan, [approved("s-dir", { revision: 1 })])).toBe("Awaiting Finance Review");
  });

  it("status still wins: sent back, rejected, paid", () => {
    expect(pipelineStageFor({ ...base, status: "SENT_BACK" }, plan, [])).toBe("Sent Back");
    expect(pipelineStageFor({ ...base, status: "REJECTED" }, plan, [])).toBe("Rejected");
    expect(pipelineStageFor({ ...base, status: "APPROVED" }, plan, [])).toBe("Fully Payment Settled");
  });

  it("a plan with no payment step ends as Approved", () => {
    const refundPlan: StagePlanItem[] = [plan[0], plan[1]];
    const row = { ...base, authorityApprovedAt: t };
    expect(pipelineStageFor(row, refundPlan, [approved("s-dir")])).toBe(ALL_APPROVED_LABEL);
    expect(pipelineStageInfo(row, refundPlan, [approved("s-dir")]).state).toBe("COMPLETE");
  });

  it("orders by position, not by the order of the stored array", () => {
    expect(effectivePlan([plan[2], plan[0], plan[1]]).map((s) => s.id)).toEqual(["s-auth", "s-dir", "s-recv"]);
  });
});

describe("stageComplete / firstIncompleteStage", () => {
  it("reads the original timestamps for the typed steps", () => {
    const auth = DEFAULT_STAGE_PLAN[0];
    const pay = DEFAULT_STAGE_PLAN[3];
    expect(stageComplete(auth, base, [])).toBe(false);
    expect(stageComplete(auth, { ...base, authorityApprovedAt: t }, [])).toBe(true);
    expect(stageComplete(pay, { ...base, status: "APPROVED" }, [])).toBe(true);
    expect(stageComplete(pay, { ...base, paymentDoneAt: t }, [])).toBe(true);
    expect(stageComplete(pay, { ...base, totalPaid: "10" }, [])).toBe(false);
  });

  it("finds the first incomplete step", () => {
    expect(firstIncompleteStage(base, plan, [])?.id).toBe("s-auth");
    expect(firstIncompleteStage({ ...base, authorityApprovedAt: t }, plan, [])?.id).toBe("s-dir");
    const all = { ...base, authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t, status: "APPROVED" };
    expect(firstIncompleteStage(all, plan, [approved("s-dir"), approved("s-tru")])).toBeNull();
  });
});

describe("canActOnStage / assertCanActOnStage (the original rules, plus levels)", () => {
  it("receive needs the authority's recommendation first", () => {
    expect(canActOnStage("RECEIVE", base, null)).toEqual({ ok: false, status: 409, error: "Awaiting Recommending Authority recommendation first." });
    expect(canActOnStage("RECEIVE", { ...base, authorityApprovedAt: t }, null).ok).toBe(true);
  });

  it("receive is refused when it is already done (double click)", () => {
    expect(canActOnStage("RECEIVE", { ...base, authorityApprovedAt: t, financeReceivedAt: t }, null)).toMatchObject({ ok: false, error: "Already marked Received & In Process." });
  });

  it("verify needs received; payment needs verified (wording depends on Cash / NEFT)", () => {
    const afterAuthority = { ...base, authorityApprovedAt: t };
    expect(canActOnStage("VERIFY", afterAuthority, null)).toMatchObject({ ok: false, error: "Must be marked Received & In Process before it can be verified." });
    const received = { ...afterAuthority, financeReceivedAt: t };
    expect(canActOnStage("VERIFY", received, null).ok).toBe(true);
    expect(canActOnStage("PAYMENT", received, null)).toMatchObject({ ok: false, error: "Must be verified before recording a payment." });
    expect(canActOnStage("PAYMENT", { ...received, paymentMode: "CASH" }, null)).toMatchObject({ ok: false, error: "Must be verified before Payment Done." });
    expect(canActOnStage("PAYMENT", { ...received, verifiedAt: t }, null).ok).toBe(true);
    expect(canActOnStage("VERIFY", { ...received, verifiedAt: t }, null)).toMatchObject({ ok: false, error: "Already verified." });
  });

  it("an NEFT part payment leaves the payment step open; a settled request is closed", () => {
    const verified = { ...base, authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t, totalPaid: "10" };
    expect(canActOnStage("PAYMENT", verified, null).ok).toBe(true);
    expect(canActOnStage("PAYMENT", { ...verified, status: "APPROVED" }, null)).toMatchObject({ ok: false, error: "This advice is already fully settled." });
    expect(canActOnStage("PAYMENT", { ...verified, status: "APPROVED", paymentMode: "CASH" }, null)).toMatchObject({ ok: false, error: "Already marked Payment Done." });
  });

  it("a sent-back or rejected request cannot be actioned", () => {
    expect(canActOnStage("RECEIVE", { ...base, status: "SENT_BACK", authorityApprovedAt: t }, null)).toMatchObject({ ok: false });
    expect(canActOnStage("RECEIVE", { ...base, status: "REJECTED", authorityApprovedAt: t }, null)).toMatchObject({ ok: false, error: "This request has been rejected." });
  });

  it("an approval level between steps holds back everything after it", () => {
    const row = { ...base, authorityApprovedAt: t };
    expect(canActOnStage("RECEIVE", row, plan, [])).toMatchObject({ ok: false, error: 'Waiting for the "Director" approval first.' });
    expect(canActOnStage("s-dir", row, plan, [])).toMatchObject({ ok: true });
    expect(canActOnStage("s-tru", row, plan, [])).toMatchObject({ ok: false, error: 'Waiting for the "Director" approval first.' });
    expect(canActOnStage("s-dir", { ...base }, plan, [])).toMatchObject({ ok: false, error: "Awaiting Recommending Authority recommendation first." });
    expect(canActOnStage("RECEIVE", row, plan, [approved("s-dir")]).ok).toBe(true);
    expect(canActOnStage("s-dir", row, plan, [approved("s-dir")])).toMatchObject({ ok: false, error: 'The "Director" approval has already been given.' });
  });

  it("refuses a step that is not in the request's plan, and an unknown stage id", () => {
    const refundPlan: StagePlanItem[] = [plan[0]];
    expect(canActOnStage("RECEIVE", { ...base, authorityApprovedAt: t }, refundPlan)).toMatchObject({ ok: false });
    expect(canActOnStage("not-a-stage", base, plan)).toMatchObject({ ok: false });
  });

  it("assertCanActOnStage returns the step or throws a StageGuardError", () => {
    expect(assertCanActOnStage("AUTHORITY", base, null).kind).toBe("AUTHORITY");
    expect(() => assertCanActOnStage("VERIFY", base, null)).toThrow(StageGuardError);
    try {
      assertCanActOnStage("VERIFY", base, null);
    } catch (e) {
      expect((e as StageGuardError).status).toBe(409);
    }
  });

  it("a resubmission (new revision) asks every level again", () => {
    const row = { ...base, authorityApprovedAt: t, revisionCount: 1 };
    expect(canActOnStage("RECEIVE", row, plan, [approved("s-dir", { revision: 0 })])).toMatchObject({ ok: false });
  });
});

describe("refundPipelineRow", () => {
  it("waits on the authority until a recommendation exists", () => {
    const row = refundPipelineRow({ revisionCount: 0 }, null, []);
    expect(pipelineStageFor(row, [plan[0]], [])).toBe("Waiting on Authority");
    const done = refundPipelineRow({ revisionCount: 0 }, { decision: "RECOMMENDED", decidedAt: t }, []);
    expect(pipelineStageFor(done, [plan[0]], [])).toBe(ALL_APPROVED_LABEL);
  });

  it("a send-back or rejection by an extra level of the current round counts", () => {
    const sent = refundPipelineRow({ revisionCount: 1 }, { decision: "RECOMMENDED", decidedAt: t }, [approved("s-dir", { revision: 1, decision: "SENT_BACK" })]);
    expect(sent.status).toBe("SENT_BACK");
    const old = refundPipelineRow({ revisionCount: 1 }, { decision: "RECOMMENDED", decidedAt: t }, [approved("s-dir", { revision: 0, decision: "SENT_BACK" })]);
    expect(old.status).toBe("SUBMITTED");
    expect(refundPipelineRow({ revisionCount: 0 }, { decision: "REJECTED", decidedAt: t }, []).status).toBe("REJECTED");
  });
});

describe("stage tabs", () => {
  const dialect = new PgDialect();
  const render = (tab: StageTab) => dialect.sqlToQuery(stageCondition(tab)!);

  it("keeps the original tabs (without Advance) and parses extra-level tabs", () => {
    expect(STAGE_TABS).toEqual([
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
    ]);
    for (const tab of STAGE_TABS) expect(isStageTab(tab)).toBe(true);
    for (const bad of [undefined, null, "", "approved", "advance_payment", "ready_finance", "approval_0", "approval_21", "approval_01", "approval_x"]) {
      expect(isStageTab(bad)).toBe(false);
    }
    expect(parseStageTab("approval_3")).toBe("approval_3");
    expect(approvalTab(2)).toBe("approval_2");
  });

  it("imposes no extra condition for 'all'", () => {
    expect(stageCondition("all")).toBeUndefined();
  });

  it("produces a distinct SQL condition for every stage tab", () => {
    const texts = STAGE_TABS.filter((x) => x !== "all").map((x) => render(x).sql + JSON.stringify(render(x).params));
    expect(new Set(texts).size).toBe(texts.length);
    expect(render("approval_1").params).not.toEqual(render("approval_2").params);
  });

  it("keys 'payment_done' on status APPROVED AND payment_mode CASH, 'fully_payment_settled' on APPROVED AND NEFT", () => {
    expect(render("payment_done").params).toEqual(["APPROVED", "CASH"]);
    expect(render("fully_payment_settled").params).toEqual(["APPROVED", "NEFT"]);
  });

  it("keys 'partial_payment_done' on SUBMITTED, NEFT and total_paid > 0", () => {
    const q = render("partial_payment_done");
    expect(q.params).toEqual(["SUBMITTED", "NEFT", "0"]);
    expect(q.sql).toContain('"total_paid" >');
  });

  it("the stage tabs are keyed on status SUBMITTED, sent_back / rejected on their own status only", () => {
    for (const tab of ["waiting_authority", "awaiting_finance", "received_in_process", "verified_ready_payment", "approval_1"] as const) {
      expect(render(tab).params).toContain("SUBMITTED");
    }
    expect(render("sent_back").params).toEqual(["SENT_BACK"]);
    expect(render("rejected").params).toEqual(["REJECTED"]);
  });

  it("'verified_ready_payment' also requires total_paid = 0 so a part payment falls into 'partial_payment_done'", () => {
    const q = render("verified_ready_payment");
    expect(q.params).toContain("0");
    expect(q.params).toContain("PAYMENT");
    expect(q.sql).toContain('"total_paid" =');
  });

  it("derives the waiting step from the request's own plan and the current-round approvals, scoped to the organisation", () => {
    const q = render("awaiting_finance");
    expect(q.sql).toContain("jsonb_array_elements");
    expect(q.sql).toContain('"stage_plan"');
    expect(q.sql).toContain("pa_request_approvals");
    expect(q.sql).toContain('"revision_count"');
    expect(q.sql).toContain('"org_id"');
    expect(q.params).toContain("RECEIVE");
  });

  it("level tabs count APPROVAL steps and bind the level number", () => {
    const q = render("approval_2");
    expect(q.sql).toContain("'APPROVAL'");
    expect(q.params).toContain(2);
  });

  it("every condition is parenthesised, so it can be OR-ed with others safely", () => {
    for (const tab of STAGE_TABS.filter((x) => x !== "all")) {
      const text = render(tab).sql;
      expect(text.startsWith("(")).toBe(true);
      expect(text.endsWith(")")).toBe(true);
    }
  });

  it("rejects an unknown level tab", () => {
    expect(() => stageCondition("approval_0" as StageTab)).toThrow(/Unknown stage tab/);
  });

  it("labels: the original stage names, and 'Waiting on level N'", () => {
    expect(stageTabLabel("waiting_authority")).toBe("Waiting on Authority");
    expect(stageTabLabel("verified_ready_payment")).toBe("Verified - Ready for Payment");
    expect(stageTabLabel("approval_2")).toBe("Waiting on level 2");
    expect(stageTabLabel("all")).toBe("All");
  });

  it("the pure derivation names the tab a request belongs to", () => {
    expect(pipelineStageInfo(base, null).tab).toBe("waiting_authority");
    expect(pipelineStageInfo({ ...base, authorityApprovedAt: t }, null).tab).toBe("awaiting_finance");
    expect(pipelineStageInfo({ ...base, authorityApprovedAt: t, financeReceivedAt: t }, null).tab).toBe("received_in_process");
    expect(pipelineStageInfo({ ...base, authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t }, null).tab).toBe("verified_ready_payment");
    expect(pipelineStageInfo({ ...base, authorityApprovedAt: t, financeReceivedAt: t, verifiedAt: t, totalPaid: "5" }, null).tab).toBe("partial_payment_done");
    expect(pipelineStageInfo({ ...base, status: "APPROVED" }, null).tab).toBe("fully_payment_settled");
    expect(pipelineStageInfo({ ...base, status: "APPROVED", paymentMode: "CASH" }, null).tab).toBe("payment_done");
    expect(pipelineStageInfo({ ...base, status: "SENT_BACK" }, null).tab).toBe("sent_back");
    expect(pipelineStageInfo({ ...base, status: "REJECTED" }, null).tab).toBe("rejected");
  });
});

// ---- stage aging (the original's tests, with the threshold as a parameter) ----------------------

const submittedAt = new Date("2026-08-01T06:30:00.000Z");
const approvedAt = new Date("2026-08-20T06:30:00.000Z");
const financeReceivedAt = new Date("2026-09-01T06:30:00.000Z");
const verifiedAt = new Date("2026-09-05T06:30:00.000Z");
const now = new Date("2026-09-08T06:30:00.000Z");

function subject(overrides: Partial<StageAgingRow> = {}, p: readonly StagePlanItem[] | null = null, approvals: ApprovalRecord[] = []): AgingSubject {
  return {
    row: { ...base, submittedAt, updatedAt: null, sentBackAt: null, firstPaymentAt: null, ...overrides },
    plan: p,
    approvals,
  };
}

describe("current-stage aging", () => {
  it("measures a changed stage from entry into that stage, not original submission", () => {
    const s = subject({ authorityApprovedAt: approvedAt, financeReceivedAt, verifiedAt });
    expect(stageAging(s, { now })).toMatchObject({ stage: "Verified - Ready for Payment", days: 3, label: "3 days in Verified - Ready for Payment", isStale: false });
  });

  it("uses the resubmission update time when waiting on Authority again", () => {
    const updatedAt = new Date("2026-09-07T06:30:00.000Z");
    expect(currentStageEnteredAt(subject({ revisionCount: 2, updatedAt }))).toEqual(updatedAt);
    expect(currentStageEnteredAt(subject())).toEqual(submittedAt);
  });

  it("uses the first payment time for the Partial Payment stage and flags over seven days", () => {
    const firstPaymentAt = new Date("2026-08-30T06:30:00.000Z");
    const s = subject({ authorityApprovedAt: approvedAt, financeReceivedAt, verifiedAt, totalPaid: "100", firstPaymentAt });
    expect(stageAging(s, { now })).toMatchObject({ stage: "Partial Payment Done", days: 9, isStale: true });
  });

  it("takes the stale threshold from the organisation setting", () => {
    const firstPaymentAt = new Date("2026-08-30T06:30:00.000Z");
    const s = subject({ authorityApprovedAt: approvedAt, financeReceivedAt, verifiedAt, totalPaid: "100", firstPaymentAt });
    expect(stageAging(s, { now, staleAfterDays: 10 })?.isStale).toBe(false);
    expect(stageAging(s, { now, staleAfterDays: 8 })?.isStale).toBe(true);
    expect(stageAging(subject({ authorityApprovedAt: new Date("2026-09-01T06:30:00.000Z") }), { now, staleAfterDays: 7 })?.isStale).toBe(false);
    expect(stageAging(subject({ authorityApprovedAt: new Date("2026-08-31T06:30:00.000Z") }), { now, staleAfterDays: 7 })?.isStale).toBe(true);
  });

  it("does not show aging for final states", () => {
    expect(stageAging(subject({ status: "APPROVED" }), { now })).toBeNull();
    expect(stageAging(subject({ status: "REJECTED" }), { now })).toBeNull();
  });

  it("a sent-back request ages from the send-back", () => {
    const sentBackAt = new Date("2026-09-06T06:30:00.000Z");
    expect(stageAging(subject({ status: "SENT_BACK", sentBackAt }), { now })).toMatchObject({ stage: "Sent Back", days: 2 });
  });

  it("uses '1 day' in the singular", () => {
    expect(stageAging(subject({ authorityApprovedAt: new Date("2026-09-07T06:30:00.000Z") }), { now })?.label).toBe("1 day in Awaiting Finance Review");
  });

  it("sorts non-final rows by oldest current-stage entry first", () => {
    const olderStage = subject({ authorityApprovedAt: new Date("2026-09-01T06:30:00.000Z") });
    const newerStage = subject({ authorityApprovedAt: new Date("2026-09-06T06:30:00.000Z") });
    expect([newerStage, olderStage].sort(compareByCurrentStageAge)).toEqual([olderStage, newerStage]);
    const finished = subject({ status: "APPROVED" });
    expect([finished, newerStage].sort(compareByCurrentStageAge)).toEqual([newerStage, finished]);
  });

  it("an extra level is entered when the step before it was completed", () => {
    const actedAt = new Date("2026-09-04T06:30:00.000Z");
    const afterAuthority = subject({ authorityApprovedAt: approvedAt }, plan);
    expect(stageAging(afterAuthority, { now })).toMatchObject({ stage: "Waiting on Director", enteredAt: approvedAt, days: 19 });
    // RECEIVE waits for the Director: it is entered when the Director approved.
    const afterDirector = subject({ authorityApprovedAt: approvedAt }, plan, [approved("s-dir", { actedAt })]);
    expect(stageAging(afterDirector, { now })).toMatchObject({ stage: "Awaiting Finance Review", enteredAt: actedAt, days: 4 });
    // Verify waits on the Trustee, who is entered after RECEIVE.
    const trustee = subject({ authorityApprovedAt: approvedAt, financeReceivedAt }, plan, [approved("s-dir", { actedAt })]);
    expect(stageAging(trustee, { now })).toMatchObject({ stage: "Waiting on Trustee", enteredAt: financeReceivedAt });
  });
});

// ---- stage colours (the original's tests) ----------------------------------------------------------

describe("stage presentation", () => {
  it("maps every stage tab to a styled pipeline stage", () => {
    expect(Object.keys(STAGE_FOR_TAB)).toEqual(STAGE_TABS.filter((tab) => tab !== "all"));
    expect(Object.keys(STAGE_STYLE)).toEqual([...PIPELINE_STAGE_ORDER]);
  });

  it("uses concise labels while retaining text for every colour-coded stage", () => {
    expect(PIPELINE_STAGE_ORDER.map((stage) => STAGE_STYLE[stage].shortLabel)).toEqual([
      "Submitted",
      "Recommended",
      "In Process",
      "Verified",
      "Partial Paid",
      "Paid",
      "Paid",
      "Sent Back",
      "Rejected",
    ]);
    for (const stage of PIPELINE_STAGE_ORDER) {
      expect(STAGE_STYLE[stage].badge).toContain("text-");
      expect(STAGE_STYLE[stage].dot).toContain("bg-");
    }
  });

  it("shares the completed-state colour family", () => {
    expect(STAGE_STYLE["Fully Payment Settled"]).toBe(STAGE_STYLE["Payment Done"]);
  });

  it("styles any label the pipeline can return", () => {
    expect(stageStyleFor("Rejected")).toBe(STAGE_STYLE.Rejected);
    const level = stageStyleFor("Waiting on Director");
    expect(level.shortLabel).toBe("Director");
    expect(level.badge).toContain("indigo");
    expect(stageStyleFor("Waiting on A Very Long Approval Level Name").shortLabel.length).toBeLessThanOrEqual(18);
    for (const row of [base, { ...base, authorityApprovedAt: t }]) {
      expect(stageStyleFor(pipelineStageFor(row, plan, [])).badge).toContain("text-");
    }
  });
});
