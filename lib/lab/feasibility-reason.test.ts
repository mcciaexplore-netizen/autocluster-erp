import { describe, expect, it } from "vitest";
import { cleanReason, decisionChoices, decisionLabel, describeReason, feasibilityAnswer, isNotFeasible, OTHER_REASON, WITH_VENDOR } from "./feasibility-reason";

const list = ["Machine not available", "Outside the lab's range"];

describe("the reason a job is not feasible", () => {
  it("knows a not-feasible decision, including a longer wording an admin added", () => {
    expect(isNotFeasible("Not feasible")).toBe(true);
    expect(isNotFeasible("  not feasible here")).toBe(true);
    expect(isNotFeasible("Feasible")).toBe(false);
    expect(isNotFeasible("Feasible, not feasible parts excluded")).toBe(false);
    expect(isNotFeasible("")).toBe(false);
  });

  it("needs a reason when it is required, and none when it is not", () => {
    expect(cleanReason({ reason: "", note: "" }, list, { required: true })).toEqual({ problem: "Please say why this is not feasible: choose a reason from the list." });
    expect(cleanReason({ reason: "", note: "stale words" }, list, { required: false })).toEqual({ reason: "", note: "" });
  });

  it("accepts a reason from the list and drops any words typed beside it", () => {
    expect(cleanReason({ reason: "Machine not available", note: "ignored" }, list, { required: true })).toEqual({ reason: "Machine not available", note: "" });
  });

  it("refuses a reason that is not on the list, unless it is the one already saved", () => {
    expect(cleanReason({ reason: "Made up", note: "" }, list, { required: true })).toEqual({ problem: "Please choose the reason from the list." });
    expect(cleanReason({ reason: "Switched off one", note: "" }, list, { required: true, keep: "Switched off one" })).toEqual({ reason: "Switched off one", note: "" });
  });

  it("Other needs a few words of its own, and not too many", () => {
    expect(cleanReason({ reason: OTHER_REASON, note: "  " }, list, { required: true })).toEqual({ problem: "You chose Other, so please write the reason in a few words." });
    expect(cleanReason({ reason: OTHER_REASON, note: "ab" }, list, { required: true })).toEqual({ problem: "You chose Other, so please write the reason in a few words." });
    expect(cleanReason({ reason: OTHER_REASON, note: "x".repeat(501) }, list, { required: true })).toEqual({ problem: "Please keep the reason to 500 characters or fewer." });
    expect(cleanReason({ reason: OTHER_REASON, note: " needs a vendor with a bigger chamber " }, list, { required: true })).toEqual({ reason: OTHER_REASON, note: "needs a vendor with a bigger chamber" });
  });

  it("Other is accepted even when the list is empty (it starts empty)", () => {
    expect(cleanReason({ reason: OTHER_REASON, note: "no suitable fixture" }, [], { required: true })).toEqual({ reason: OTHER_REASON, note: "no suitable fixture" });
  });

  it("describes a reason in one line", () => {
    expect(describeReason("", "")).toBe("");
    expect(describeReason("Machine not available", "")).toBe("Machine not available");
    expect(describeReason(OTHER_REASON, "no fixture")).toBe("Other: no fixture");
  });
});

describe("the three answers", () => {
  it("reads a decision in any wording of the Settings list", () => {
    expect(["", "Feasible", "Feasible with conditions", WITH_VENDOR, "Feasible with a vendor", "Not feasible", "Not feasible, no vendor"].map(feasibilityAnswer)).toEqual(["", "IN_HOUSE", "IN_HOUSE", "VENDOR", "VENDOR", "NO", "NO"]);
    expect([decisionLabel("Feasible"), decisionLabel("Not feasible"), decisionLabel(WITH_VENDOR)]).toEqual(["Feasible, in-house", "Not feasible", WITH_VENDOR]);
  });
  it("always offers the vendor answer, once", () => {
    expect(decisionChoices(["Feasible", "Not feasible"])).toEqual(["Feasible", WITH_VENDOR, "Not feasible"]);
    expect(decisionChoices([])).toEqual([WITH_VENDOR]);
    expect(decisionChoices(["Feasible", "With a vendor"])).toEqual(["Feasible", "With a vendor"]);
  });
});
