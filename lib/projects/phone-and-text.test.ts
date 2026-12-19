import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

// The same kinds of problem that issues #36, #38 and #41 found in Quotations, checked on the Projects screens.
describe("Projects: long text wraps, screens fit a phone, no component is made inside another", () => {
  it("the challan PDF's label line is a component of its own, outside ChallanPdf (issue #36)", () => {
    const src = read("lib/pdf/challan-pdf.tsx");
    expect(src.indexOf("function F(")).toBeGreaterThan(-1);
    expect(src.indexOf("function F(")).toBeLessThan(src.indexOf("export function ChallanPdf"));
    expect(src).not.toMatch(/const F = \(/);
  });

  it("the reason boxes have a limit that matches the server's (issue #38)", () => {
    for (const p of ["components/projects/project-view.tsx", "components/projects/project-plan-panel.tsx"]) {
      expect(read(p)).toMatch(/maxLength=\{REASON_MAX \+ 100\}/);
    }
  });

  it("the challan sheet's rows give a long value room to wrap and the sheet has less padding on a phone (issues #38, #41)", () => {
    const src = read("components/projects/challan-sheet.tsx");
    expect(src).not.toMatch(/grid-cols-\[9rem_1fr\]/);
    expect(src).toMatch(/grid-cols-\[minmax\(0,6\.5rem\)_minmax\(0,1fr\)\]/);
    expect(src).toMatch(/print:grid-cols-\[9rem_minmax\(0,1fr\)\]/);
    expect(src).toMatch(/\bp-4\b[^"]*\bsm:p-8\b/);
    expect(src).toMatch(/<dd className="min-w-0 wrap-anywhere">/);
  });

  it("the project page's two columns are one column on a phone, and the lists of material wrap (issue #41)", () => {
    expect(read("components/projects/project-view.tsx")).toMatch(/grid grid-cols-1 gap-5 lg:grid-cols-2/);
    const panel = read("components/projects/project-material-panel.tsx");
    expect((panel.match(/rounded-xl border p-3 text-sm wrap-anywhere/g) ?? []).length).toBe(3);
  });

  it("the filter bars let their boxes and buttons wrap instead of pushing the page wider", () => {
    for (const p of ["components/projects/board-view.tsx", "components/projects/challans-view.tsx", "components/projects/plan-day-view.tsx"]) {
      const src = read(p);
      expect(src).toMatch(/const selectCls = "h-11 w-full max-w-full /);
      expect(src).toMatch(/<label className="flex max-w-full flex-col/);
    }
    const range = read("components/common/date-range-filter.tsx");
    expect(range).toMatch(/inline-flex flex-wrap items-center gap-1" role="group" aria-label="Quick days"/);
  });
});
