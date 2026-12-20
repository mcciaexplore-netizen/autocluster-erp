import { describe, expect, it } from "vitest";
import { controlCells, controlIsEmpty, emptyControl, formNoOf, SIGN_FORMS, SIGNOFF_DEFAULTS } from "./forms";

describe("the document-control footer of the lab forms", () => {
  it("starts empty: nothing is typed for ACDRI in the code, and every cell then shows a dash", () => {
    const c = emptyControl();
    expect(controlIsEmpty(c)).toBe(true);
    expect(controlCells(c).map((x) => x.value)).toEqual(["–", "–", "–", "–", "–"]);
    expect(formNoOf(c)).toBe("");
  });

  it("shows the five details in the order of ACDRI's forms, and the dates the way the screen writes them", () => {
    const c = { formNo: " DEMO/F-11 ", issueNo: "02", issueDate: "2026-04-01", amendNo: "1", amendDate: "2026-11-15" };
    expect(controlIsEmpty(c)).toBe(false);
    expect(controlCells(c, (d) => d.split("-").reverse().join("/"))).toEqual([
      { label: "Form no.", value: "DEMO/F-11" },
      { label: "Issue no.", value: "02" },
      { label: "Issue date", value: "01/04/2026" },
      { label: "Amend no.", value: "1" },
      { label: "Amend date", value: "15/11/2026" },
    ]);
    expect(formNoOf(c)).toBe("DEMO/F-11");
  });

  it("a blank typed with spaces counts as empty", () => {
    expect(controlIsEmpty({ formNo: "  ", issueNo: "", issueDate: null, amendNo: null, amendDate: null })).toBe(true);
  });
});

describe("sign-off lines of each form", () => {
  it("every form has them, numbered from 1, each with a label; the people come from roles in Settings, never from names in the code", () => {
    expect(SIGN_FORMS).toEqual(["feasibility", "job_card", "sheet", "report"]);
    for (const f of SIGN_FORMS) {
      const lines = SIGNOFF_DEFAULTS[f];
      expect(lines.map((l) => l.position), f).toEqual(lines.map((_, i) => i + 1));
      for (const l of lines) {
        expect(l.label, f).toBeTruthy();
        expect(l.token, f).toMatch(/^(|level:\d+)$/); // no person: empty (typed in by whoever tested) or a level
      }
    }
  });

  it("the job card follows ACDRI's two lines, and the test report and data sheet start with Tested by, who is whoever did the test", () => {
    expect(SIGNOFF_DEFAULTS.job_card.map((l) => l.label)).toEqual(["Checked by (Test Engineer)", "Approved by (Sr Technical Associate)"]);
    expect(SIGNOFF_DEFAULTS.sheet.map((l) => l.label)).toEqual(["Tested by", "Checked by", "Approved by"]);
    expect(SIGNOFF_DEFAULTS.report.map((l) => l.label)).toEqual(["Tested by", "Checked by", "Checked and approved by"]);
    expect(SIGNOFF_DEFAULTS.sheet[0].token).toBe("");
    expect(SIGNOFF_DEFAULTS.report[0].token).toBe("");
  });
});
