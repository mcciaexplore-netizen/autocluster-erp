import { describe, expect, it } from "vitest";
import { approverRoles, deptMissing, levelStep, namesText, nextStepText, roleStep } from "./next-step";

describe("the Next step line", () => {
  it("names people, and shortens a long list", () => {
    expect([namesText([]), namesText(["A"]), namesText(["A", "B", "A"]), namesText(["A", "B", "C", "D", "E"])]).toEqual(["", "A", "A and B", "A, B, C and 2 more"]);
  });
  it("a role with nobody set says so and where to set it; with somebody it does not", () => {
    const none = roleStep("HOD of Demo Lab", "approves this form", [], deptMissing("HEAD", "Demo Lab"));
    expect(nextStepText(none)).toBe("HOD of Demo Lab approves this form. Demo Lab has no head yet. Set one in Settings > Organisation");
    expect(roleStep("HOD of Demo Lab", "approves this form", ["Demo HOD"], deptMissing("HEAD", "Demo Lab"))).toMatchObject({ text: "HOD of Demo Lab approves this form (Demo HOD)", missing: null });
    expect(levelStep(2, "makes the quotation", []).missing?.where).toBe("Settings > Users");
  });
  it("without an Assistant Manager, the HOD who can check is named", () => {
    expect(deptMissing("ASSISTANT", "Demo Lab", false, "Demo HOD").text).toBe("Demo Lab has no Assistant Manager yet, so the HOD (Demo HOD) can check it. Set one");
  });
  it("says approvers in words, not as codes", () => {
    expect(approverRoles(["dept_head", "agm"], "Demo Lab")).toBe("HOD of Demo Lab or AGM");
    expect(approverRoles(["level:10+level:11"], "Demo Lab")).not.toMatch(/level:/);
  });
});
