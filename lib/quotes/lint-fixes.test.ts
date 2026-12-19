/**
 * Issue #36: `npm run lint` failed with 12 errors in the Quotations code. A component made inside another component's body is made
 * again on every render, and a value returned by useState must never be changed directly. These checks keep both from coming back to the
 * two files that had them.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Quotations code that lint refused (issue #36)", () => {
  const pdf = readFileSync("lib/pdf/acdri-quotation-pdf.tsx", "utf8");
  const builder = readFileSync("components/quotations/acdri/builder.tsx", "utf8");

  it("the quotation PDF's label-and-value component is declared outside the page function", () => {
    const fn = pdf.indexOf("export function AcdriQuotationPdf");
    expect(fn).toBeGreaterThan(0);
    expect(pdf.slice(0, fn)).toMatch(/const F = \(\{ l, v \}/);
    expect(pdf.slice(fn)).not.toMatch(/const F = /);
  });

  it("the quotation builder keeps its line keys in a ref and does not change a state value", () => {
    expect(builder).toMatch(/useRef\(100\)/);
    expect(builder).not.toMatch(/useState\(\{ n: /);
    expect(builder).not.toMatch(/counter\.n\+\+/);
  });
});
