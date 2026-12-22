import { describe, expect, it } from "vitest";
import { blockedMessage, policyView } from "./policy";

describe("the hard-block policy", () => {
  it("leaves Lab work exactly as it was while Maintenance is off, whatever the policy says", () => {
    for (const p of ["OFF", "WARN", "BLOCK"] as const) expect(policyView(false, p)).toEqual({ labRulesOnly: true, block: false, askReason: false });
  });
  it("is Lab work's own rule while the policy is Off", () => {
    expect(policyView(true, "OFF")).toEqual({ labRulesOnly: true, block: false, askReason: false });
  });
  it("warns and asks for a reason, or refuses", () => {
    expect(policyView(true, "WARN")).toEqual({ labRulesOnly: false, block: false, askReason: true });
    expect(policyView(true, "BLOCK")).toEqual({ labRulesOnly: false, block: true, askReason: false });
  });
  it("tells the person what to do", () => {
    expect(blockedMessage(["A is overdue."])).toMatch(/Record its calibration first/);
  });
});
