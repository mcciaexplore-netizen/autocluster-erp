import { describe, expect, it } from "vitest";
import { APPROVAL_STAGE_STYLE, STAGE_STYLE } from "../pipeline";
import { PIPELINE_SUMMARY_STAGES, stageButtons, stageFilterLabel, tabStyle } from "./stages";

describe("stage names", () => {
  it("names every stage exactly as the filter buttons do", () => {
    expect(stageFilterLabel("Received & In Process")).toBe("Received & In Process");
    expect(stageFilterLabel("Payment Done")).toBe("Payment Done (Cash)");
    expect(stageFilterLabel("Verified - Ready for Payment")).toBe("Verified - Ready for Payment");
    expect(stageFilterLabel("Waiting on Authority")).toBe("Waiting on Authority");
    expect(stageFilterLabel("Waiting on Budget Committee")).toBe("Waiting on Budget Committee");
  });

  it("has the original nine stages (no Advance Payment)", () => {
    expect(PIPELINE_SUMMARY_STAGES.map((s) => s.tab)).toEqual(["waiting_authority", "awaiting_finance", "received_in_process", "verified_ready_payment", "partial_payment_done", "fully_payment_settled", "payment_done", "sent_back", "rejected"]);
  });

  it("adds a 'Waiting on level N' button per extra approval level, right after the authority's", () => {
    const tabs = stageButtons(2).map((b) => b.tab);
    expect(tabs.slice(0, 3)).toEqual(["waiting_authority", "approval_1", "approval_2"]);
    expect(stageButtons(2)[1].label).toBe("Waiting on level 1");
    expect(stageButtons(0)).toHaveLength(9);
  });

  it("colours the standard stages as the original and the levels in their own family", () => {
    expect(tabStyle("sent_back")).toBe(STAGE_STYLE["Sent Back"]);
    expect(tabStyle("approval_1")).toBe(APPROVAL_STAGE_STYLE);
  });
});
