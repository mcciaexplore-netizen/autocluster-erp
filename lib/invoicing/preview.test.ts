import { describe, expect, it } from "vitest";
import { previewDocument } from "./preview";
import type { RawLine } from "./docs";

const line = (over: Partial<RawLine> = {}): RawLine => ({ description: "Test", hsnSac: "998346", uom: "Hours", qty: "2", unitPrice: "1000", discountPct: "10", gstPct: "18", ...over });

describe("the totals while typing", () => {
  it("works out the same as a saved document", () => {
    const p = previewDocument([line()], "27", "27", "NONE");
    expect(p.mode).toBe("CGST_SGST");
    expect(p.totals).toMatchObject({ subtotalPaise: 200000, taxablePaise: 180000, cgstPaise: 16200, sgstPaise: 16200, grandPaise: 212400 });
    expect(previewDocument([line()], "27", "29", "NONE").totals).toMatchObject({ igstPaise: 32400, cgstPaise: 0 });
  });

  it("a box that is empty or half typed counts as nothing instead of failing", () => {
    const p = previewDocument([line({ qty: "", unitPrice: "12." }), line({ discountPct: "abc", gstPct: "" })], "27", "27", "NONE");
    expect(p.totals.grandPaise).toBe(200000);
  });

  it("has no tax mode until the place of supply is chosen, and the rounding applies", () => {
    expect(previewDocument([line()], "27", "", "NONE").mode).toBeNull();
    expect(previewDocument([line({ unitPrice: "1000.55" })], "27", "27", "NEAREST").totals.roundOffPaise).not.toBe(0);
  });
});
