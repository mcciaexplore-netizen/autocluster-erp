import { describe, expect, it } from "vitest";
import { customerPlace, effectiveTaxRate, quoteTaxMode, splitTax, taxLines, taxStateProblem } from "./tax";

describe("the rate a quotation uses (Issue #100)", () => {
  it("is the tax rate in Settings > Quotations when it is filled in, else the standard GST rate; 0 means no tax", () => {
    expect(effectiveTaxRate(null, "18.00")).toBe(18);
    expect(effectiveTaxRate("", 18)).toBe(18);
    expect(effectiveTaxRate("12", "18")).toBe(12);
    expect(effectiveTaxRate("0", "18")).toBe(0);
    expect(effectiveTaxRate(null, null)).toBe(0);
    expect(effectiveTaxRate("abc", "18")).toBe(18);
  });
});

describe("where the customer is", () => {
  it("reads the company's state, else the first two digits of its GST number; another country is outside India", () => {
    expect(customerPlace({ stateCode: "29", gstin: "27AAAAA0000A1Z5", country: "India" })).toEqual({ stateCode: "29", outsideIndia: false });
    expect(customerPlace({ stateCode: null, gstin: "27AAAAA0000A1Z5" })).toEqual({ stateCode: "27", outsideIndia: false });
    expect(customerPlace({ stateCode: "", gstin: "" })).toEqual({ stateCode: null, outsideIndia: false });
    expect(customerPlace({ stateCode: null, gstin: "ABC" })).toEqual({ stateCode: null, outsideIndia: false });
    expect(customerPlace({ stateCode: "27", country: "Germany" })).toEqual({ stateCode: null, outsideIndia: true });
  });
});

describe("CGST + SGST or IGST", () => {
  const same = { stateCode: "27", outsideIndia: false };
  it("same state is CGST + SGST, another state or abroad is IGST, an unknown state is not guessed", () => {
    expect(quoteTaxMode("27", same)).toBe("CGST_SGST");
    expect(quoteTaxMode("27", { stateCode: "29", outsideIndia: false })).toBe("IGST");
    expect(quoteTaxMode("27", { stateCode: null, outsideIndia: true })).toBe("IGST");
    expect(quoteTaxMode("27", { stateCode: null, outsideIndia: false })).toBeNull();
    expect(quoteTaxMode("", same)).toBeNull();
  });

  it("a saved tax is split exactly; an odd paisa (only on a quotation saved before the equal halves) stays on SGST", () => {
    for (const tax of [0, 1, 2, 81_000, 18_001, 99_999_999]) {
      const s = splitTax(tax, "CGST_SGST");
      expect(s.cgstPaise + s.sgstPaise, String(tax)).toBe(tax);
      expect(s.sgstPaise - s.cgstPaise).toBe(tax % 2);
      expect(s.igstPaise).toBe(0);
    }
    expect(splitTax(81_000, "IGST")).toEqual({ mode: "IGST", cgstPaise: 0, sgstPaise: 0, igstPaise: 81_000 });
    expect(splitTax(81_000, null)).toEqual({ mode: null, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 });
  });

  it("the plain sentences: nothing to say when there is no tax or the state is known, else which state is missing", () => {
    expect(taxStateProblem({ taxPaise: 0, homeStateCode: "27", place: { stateCode: null, outsideIndia: false } })).toBeNull();
    expect(taxStateProblem({ taxPaise: 100, homeStateCode: "27", place: same })).toBeNull();
    expect(taxStateProblem({ taxPaise: 100, homeStateCode: "27", place: { stateCode: null, outsideIndia: false } })).toBe(
      "The customer's state is not known, so the GST cannot be split into CGST + SGST or IGST. Please add the state (or the GST number) on the company, then save again.",
    );
    expect(taxStateProblem({ taxPaise: 100, homeStateCode: "", place: same })).toMatch(/home state/);
  });

  it("the sheet rows: CGST and SGST at half the rate each, one IGST row, or the old single row; none without tax", () => {
    expect(taxLines({ taxPaise: 81_000, taxRate: 18, mode: "CGST_SGST" })).toEqual([{ label: "CGST @ 9%", paise: 40_500 }, { label: "SGST @ 9%", paise: 40_500 }]);
    expect(taxLines({ taxPaise: 5_001, taxRate: 12.5, mode: "CGST_SGST" }).map((l) => l.label)).toEqual(["CGST @ 6.25%", "SGST @ 6.25%"]);
    expect(taxLines({ taxPaise: 81_000, taxRate: 18, mode: "IGST" })).toEqual([{ label: "IGST @ 18%", paise: 81_000 }]);
    expect(taxLines({ taxPaise: 81_000, taxRate: 18, mode: undefined })).toEqual([{ label: "Tax at 18%", paise: 81_000 }]);
    expect(taxLines({ taxPaise: 0, taxRate: 18, mode: "IGST" })).toEqual([]);
    expect(taxLines({ taxPaise: 100, taxRate: null, mode: "IGST" })).toEqual([]);
  });
});
