import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Issue #41: the quotation sheet was 413 px wide on a 390 px phone. The details list had a fixed 11rem label column and a
// "1fr" value column (which never shrinks below its longest word), and the six-column table could not narrow.
describe("the ACDRI quotation sheet fits a phone", () => {
  const src = readFileSync("components/quotations/acdri-sheet.tsx", "utf8");

  it("the details list lets a long value wrap and uses a narrower label column on a phone", () => {
    expect(src).not.toMatch(/grid-cols-\[11rem_1fr\]/);
    expect(src).toMatch(/grid-cols-\[minmax\(0,6\.5rem\)_minmax\(0,1fr\)\]/);
    expect(src).toMatch(/sm:grid-cols-\[11rem_minmax\(0,1fr\)\]/);
    expect(src).toMatch(/<dd className=\{`min-w-0 wrap-anywhere/);
  });

  it("the table scrolls sideways inside its own box and is not clipped on paper", () => {
    expect(src).toMatch(/overflow-x-auto print:overflow-visible/);
    expect(src).toMatch(/<table className="w-full min-w-\[34rem\][^"]*print:min-w-0"/);
  });

  it("the sheet has less padding on a phone, and the sign-off names wrap", () => {
    expect(src).toMatch(/\bp-4\b[^"]*\bsm:p-8\b/);
    expect(src).toMatch(/<div key=\{s\.label\} className="min-w-0 wrap-anywhere">/);
  });
});
