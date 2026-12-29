import { describe, expect, it } from "vitest";
import { combinedTickedPct, halvesMode, lineProblem, lineValuePaise, paiseToRupees, rupeesToPaise, sheetTotals } from "./lines";

describe("the money on the quotation sheet", () => {
  it("value = rate per hour x hours, in paise, with half hours and rounding", () => {
    expect(lineValuePaise({ ratePaise: 45000, hours: 96 })).toBe(4_320_000);
    expect(lineValuePaise({ ratePaise: 45000, hours: 2.5 })).toBe(112_500);
    expect(lineValuePaise({ ratePaise: 33333, hours: 0.333 })).toBe(Math.round(33333 * 0.333));
  });

  it("totals add the lines, take the discounts off, then add tax when a rate is set", () => {
    const lines = [{ ratePaise: 100_000, hours: 10 }, { ratePaise: 50_000, hours: 4 }]; // 10,000 + 2,000
    expect(sheetTotals(lines, 0, null, null)).toMatchObject({ subtotalPaise: 1_200_000, discountPaise: 0, taxPaise: 0, totalPaise: 1_200_000 });
    expect(sheetTotals(lines, 10, null, null)).toMatchObject({ discountPaise: 120_000, totalPaise: 1_080_000 });
    expect(sheetTotals(lines, 10, 5, null)).toMatchObject({ discountPaise: 180_000, totalPaise: 1_020_000 });
    expect(sheetTotals(lines, 10, null, 18)).toMatchObject({ taxPaise: 194_400, totalPaise: 1_274_400 });
  });

  it("no tax rate set means no tax line (the sheet says tax as applicable)", () => {
    expect(sheetTotals([{ ratePaise: 100, hours: 1 }], 0, null, null).taxPaise).toBe(0);
    expect(sheetTotals([{ ratePaise: 100, hours: 1 }], 0, null, 0).taxPaise).toBe(0);
    expect(sheetTotals([{ ratePaise: 100, hours: 1 }], 0, null, 0, null, "CGST_SGST").taxPaise).toBe(0);
  });

  it("in the home state the tax is two equal halves; a quotation saved before that keeps its figures", () => {
    const one = [{ ratePaise: 105, hours: 1 }];
    expect(sheetTotals(one, 0, null, 18, null, "CGST_SGST")).toMatchObject({ taxablePaise: 105, taxPaise: 18, totalPaise: 123 });
    expect(sheetTotals(one, 0, null, 18, null, "IGST")).toMatchObject({ taxPaise: 19, totalPaise: 124 });
    expect(sheetTotals(one, 0, null, 18, null, halvesMode({ taxMode: "CGST_SGST" }))).toMatchObject({ taxPaise: 19, totalPaise: 124 });
    expect(sheetTotals(one, 0, null, 18, null, halvesMode({ taxMode: "CGST_SGST", equalHalves: true }))).toMatchObject({ taxPaise: 18, totalPaise: 123 });
  });

  it("the discount can never be more than 100%", () => {
    expect(sheetTotals([{ ratePaise: 1000, hours: 1 }], 80, 80, null).totalPaise).toBe(0);
  });

  it("ticked discounts combine; empty percentages give nothing; the maximum cuts the total (empty = no limit)", () => {
    const values = { MCCIA: 10, MSME: 5, STARTUP: null, INCUBATEE: undefined };
    expect(combinedTickedPct(["MCCIA", "MSME"], values, null)).toBe(15);
    expect(combinedTickedPct(["MCCIA", "MSME"], values, 12)).toBe(12);
    expect(combinedTickedPct(["STARTUP", "INCUBATEE"], values, null)).toBe(0);
    expect(combinedTickedPct([], values, 5)).toBe(0);
  });

  it("reads rupees as people type them", () => {
    expect(rupeesToPaise("1,250.50")).toBe(125_050);
    expect(rupeesToPaise("₹ 450")).toBe(45_000);
    expect(rupeesToPaise("")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
    expect(rupeesToPaise("-5")).toBeNull();
    expect(paiseToRupees(45_050)).toBe("450.50");
  });

  it("checks each line in plain words", () => {
    const ok = { testDetails: "Salt spray", facility: "Salt spray chamber", ratePaise: 45_000, hours: 96 };
    expect(lineProblem(ok)).toBeNull();
    expect(lineProblem({ ...ok, testDetails: " " })).toMatch(/test details/);
    expect(lineProblem({ ...ok, facility: "" })).toMatch(/facility/);
    expect(lineProblem({ ...ok, hours: 0 })).toMatch(/hours/);
    expect(lineProblem({ ...ok, ratePaise: 0 })).toMatch(/rate/);
  });
});
