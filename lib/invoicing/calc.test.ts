import { describe, expect, it } from "vitest";
import { sheetTotals } from "@/lib/quotes/lines";
import type { WitnessTerms } from "@/lib/quotes/witness";
import { calcDocument, calcLine, dueDateOf, gstOn, invoiceWords, roundTotal, shareOut, taxModeFor, taxSummary, toPaise, toRupeeString, type TaxMode } from "./calc";

describe("a line", () => {
  it("adds tax on top of the quoted rate: 2.5 hours x 1,000.00 less 10% at 18%", () => {
    const l = calcLine({ qty: "2.5", unitPricePaise: 100000, discountPct: 10, gstPct: 18 }, "CGST_SGST");
    expect(l.grossPaise).toBe(250000);
    expect(l.taxablePaise).toBe(225000);
    expect(l.discountPaise).toBe(25000);
    expect(l.taxPaise).toBe(40500);
    expect(l.cgstPaise).toBe(20250);
    expect(l.sgstPaise).toBe(20250);
    expect(l.igstPaise).toBe(0);
    expect(l.totalPaise).toBe(265500);
  });

  it("puts all the tax in IGST for another state", () => {
    const l = calcLine({ qty: 1, unitPricePaise: 100000, discountPct: 0, gstPct: 18 }, "IGST");
    expect(l).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: 18000, taxPaise: 18000 });
  });

  it("CGST and SGST are equal, each 9% of the taxable value rounded, and the tax is the two together", () => {
    // 1.05 x 9% = 0.0945 -> 0.09 each, so the tax is 0.18 (18% worked out once would be 0.19, which does not halve)
    expect(calcLine({ qty: 1, unitPricePaise: 105, discountPct: 0, gstPct: 18 }, "CGST_SGST")).toMatchObject({ cgstPaise: 9, sgstPaise: 9, taxPaise: 18, totalPaise: 123 });
    // half a paisa goes up: 1.50 x 9% = 0.135 -> 0.14 each
    expect(calcLine({ qty: 1, unitPricePaise: 150, discountPct: 0, gstPct: 18 }, "CGST_SGST")).toMatchObject({ cgstPaise: 14, sgstPaise: 14, taxPaise: 28 });
    // another state is not halved: 18% worked out once
    expect(calcLine({ qty: 1, unitPricePaise: 105, discountPct: 0, gstPct: 18 }, "IGST")).toMatchObject({ igstPaise: 19, taxPaise: 19 });
    for (const gstPct of [5, 12, 12.5, 18, 28]) {
      for (let p = 1; p <= 400; p++) {
        const l = calcLine({ qty: 1, unitPricePaise: p, discountPct: 0, gstPct }, "CGST_SGST");
        expect(l.cgstPaise, `${p} at ${gstPct}%`).toBe(l.sgstPaise);
        expect(l.cgstPaise, `${p} at ${gstPct}%`).toBe(Math.floor((p * gstPct * 10 + 1000) / 2000)); // half the rate, half up, in whole numbers
        expect(l.taxPaise).toBe(l.cgstPaise * 2);
      }
    }
  });

  it("rounds half a paisa up, and has no tax at 0%", () => {
    // the discount is rounded, as on the quotation (Issue #124): 50% of 1 paisa is 1, which leaves nothing
    expect(calcLine({ qty: 1, unitPricePaise: 1, discountPct: 50, gstPct: 0 }, "CGST_SGST")).toMatchObject({ discountPaise: 1, taxablePaise: 0 });
    expect(calcLine({ qty: 1, unitPricePaise: 5000, discountPct: 0, gstPct: 0 }, "CGST_SGST").taxPaise).toBe(0);
  });

  it("is not thrown by hours with decimals", () => {
    const l = calcLine({ qty: "0.333", unitPricePaise: 99999, discountPct: 0, gstPct: 12 }, "IGST");
    expect(l.grossPaise).toBe(33300);
  });
});

describe("a document", () => {
  const lines = [
    { qty: 2, unitPricePaise: 150000, discountPct: 5, gstPct: 18 },
    { qty: "1.5", unitPricePaise: 80000, discountPct: 5, gstPct: 12 },
  ];

  it("adds the lines up, and the tax of each line is on that line's rate", () => {
    const t = calcDocument(lines, "CGST_SGST", "NONE");
    expect(t.subtotalPaise).toBe(300000 + 120000);
    expect(t.taxablePaise).toBe(285000 + 114000);
    expect(t.discountPaise).toBe(21000);
    expect(t.taxPaise).toBe(51300 + 13680);
    expect(t.cgstPaise + t.sgstPaise).toBe(t.taxPaise);
    expect(t.igstPaise).toBe(0);
    expect(t.exactPaise).toBe(399000 + 64980);
    expect(t.grandPaise).toBe(t.exactPaise);
    expect(t.roundOffPaise).toBe(0);
  });

  it("applies the rounding choice once, to the grand total, and shows the difference", () => {
    // 463980 paise = 4,639.80 rupees
    expect(calcDocument(lines, "CGST_SGST", "NEAREST")).toMatchObject({ grandPaise: 464000, roundOffPaise: 20 });
    expect(calcDocument(lines, "CGST_SGST", "UP")).toMatchObject({ grandPaise: 464000, roundOffPaise: 20 });
    expect(calcDocument(lines, "CGST_SGST", "DOWN")).toMatchObject({ grandPaise: 463900, roundOffPaise: -80 });
    expect(calcDocument(lines, "CGST_SGST", "NONE")).toMatchObject({ grandPaise: 463980, roundOffPaise: 0 });
  });

  it("rounds a total of exactly 50 paise up to the next rupee only for NEAREST", () => {
    expect(roundTotal(10050, "NEAREST")).toBe(10100);
    expect(roundTotal(10049, "NEAREST")).toBe(10000);
    expect(roundTotal(10001, "UP")).toBe(10100);
    expect(roundTotal(10099, "DOWN")).toBe(10000);
    expect(roundTotal(10000, "UP")).toBe(10000);
    expect(roundTotal(10000, "DOWN")).toBe(10000);
  });

  it("has nothing in an empty document", () => {
    expect(calcDocument([], "IGST", "NEAREST")).toMatchObject({ grandPaise: 0, taxPaise: 0, roundOffPaise: 0 });
  });

  it("groups the tax by HSN/SAC code and rate", () => {
    const t = calcDocument(
      [
        { qty: 1, unitPricePaise: 100000, discountPct: 0, gstPct: 18 },
        { qty: 1, unitPricePaise: 50000, discountPct: 0, gstPct: 18 },
        { qty: 1, unitPricePaise: 20000, discountPct: 0, gstPct: 12 },
      ],
      "CGST_SGST",
      "NONE",
    );
    const rows = taxSummary(
      [
        { hsnSac: "998346", gstPct: 18 },
        { hsnSac: "998346", gstPct: 18 },
        { hsnSac: "998346", gstPct: 12 },
      ],
      t.lines,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ hsnSac: "998346", gstPct: 18, taxablePaise: 150000, cgstPaise: 13500, sgstPaise: 13500 });
    expect(rows[1]).toMatchObject({ gstPct: 12, taxablePaise: 20000, cgstPaise: 1200, sgstPaise: 1200 });
  });
});

describe("amount in words", () => {
  it("uses lakh and crore, writes Rupees once, and follows the Only setting", () => {
    expect(invoiceWords(12500000, true)).toBe("Rupees One Lakh Twenty-Five Thousand Only");
    expect(invoiceWords(12500000, false)).toBe("Rupees One Lakh Twenty-Five Thousand");
    expect(invoiceWords(30000000000, true)).toBe("Rupees Thirty Crore Only");
    expect(invoiceWords(12345, true)).toBe("Rupees One Hundred Twenty-Three and Forty-Five Paise Only");
    expect(invoiceWords(0, true)).toBe("Rupees Zero Only");
    expect(invoiceWords(101, true).match(/Rupees/g)).toHaveLength(1);
    expect(invoiceWords(1234567890, true)).toBe("Rupees One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight and Ninety Paise Only");
  });
});

describe("place of supply", () => {
  it("is CGST+SGST in the institute's own state and IGST elsewhere; unknown when either is missing", () => {
    expect(taxModeFor("27", "27")).toBe("CGST_SGST");
    expect(taxModeFor("27", "29")).toBe("IGST");
    expect(taxModeFor("27", "")).toBeNull();
    expect(taxModeFor("", "27")).toBeNull();
    expect(taxModeFor(null, undefined)).toBeNull();
  });
});

describe("money helpers", () => {
  it("converts rupees and paise", () => {
    expect(toPaise("1250.50")).toBe(125050);
    expect(toPaise("0.1")).toBe(10);
    expect(toPaise("")).toBe(0);
    expect(toRupeeString(125050)).toBe("1250.50");
    expect(toRupeeString(5)).toBe("0.05");
  });

  it("finds the due date: invoice date plus credit days, over month ends and leap years", () => {
    expect(dueDateOf("2026-12-20", 30)).toBe("2027-01-19");
    expect(dueDateOf("2028-02-28", 1)).toBe("2028-02-29");
    expect(dueDateOf("2027-03-31", 0)).toBe("2027-03-31");
    expect(dueDateOf("2027-03-31", -5)).toBe("2027-03-31");
  });
});

// Issue #124: an unchanged order, worked out from the quotation's lines, is the quotation to the paisa.
describe("a quotation and the order made from it", () => {
  it("agree on every figure, for thousands of made-up quotations, with and without a witness charge, in both tax modes", () => {
    let seed = 124;
    const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    for (let n = 0; n < 6000; n++) {
      const mode: TaxMode = next() < 0.5 ? "CGST_SGST" : "IGST";
      const lines = Array.from({ length: 1 + Math.floor(next() * 6) }, () => ({ ratePaise: 1 + Math.floor(next() * 500_000), hours: Math.max(1, Math.round(next() * 40_000)) / 1000 }));
      const pct = next() < 0.3 ? 0 : Math.round(next() * 6000) / 100;
      const witness: WitnessTerms | null = next() < 0.5 ? null : { pct: 1 + Math.round(next() * 2000) / 100, base: next() < 0.5 ? "AFTER_DISCOUNT" : "BEFORE_DISCOUNT" };
      const q = sheetTotals(lines, pct, 0, 18, witness, mode);
      const rows = [
        ...lines.map((l) => ({ qty: l.hours.toFixed(3), unitPricePaise: l.ratePaise, discountPct: pct, gstPct: 18 })),
        ...(q.witnessPaise > 0 ? [{ qty: "1", unitPricePaise: q.witnessPaise, discountPct: 0, gstPct: 18 }] : []),
      ];
      const o = calcDocument(rows, mode, "NONE");
      const halves = gstOn(q.taxablePaise, 18, mode);
      expect({ taxable: o.taxablePaise, discount: o.discountPaise, cgst: o.cgstPaise, sgst: o.sgstPaise, igst: o.igstPaise, total: o.grandPaise }, `quotation ${n}`).toEqual({ taxable: q.taxablePaise, discount: q.discountPaise, cgst: halves.cgstPaise, sgst: halves.sgstPaise, igst: halves.igstPaise, total: q.totalPaise });
      // the lines, and the tax summary, add up to the document
      expect(o.lines.reduce((a, l) => a + l.totalPaise, 0)).toBe(o.grandPaise);
      expect(o.lines.every((l) => l.taxablePaise >= 0 && l.discountPaise >= 0 && l.taxPaise >= 0)).toBe(true);
      const sum = taxSummary(rows.map(() => ({ hsnSac: "998346", gstPct: 18 })), o.lines);
      expect(sum.reduce((a, r) => a + r.cgstPaise + r.sgstPaise + r.igstPaise, 0)).toBe(o.cgstPaise + o.sgstPaise + o.igstPaise);
      if (mode === "CGST_SGST") expect(sum.every((r) => r.cgstPaise === r.sgstPaise)).toBe(true);
    }
  }, 60_000);

  it("rounds a discount exactly: 1.15% of 30.00 is 0.35", () => {
    expect(sheetTotals([{ ratePaise: 3000, hours: 1 }], 1.15, 0, 18, null, "CGST_SGST").discountPaise).toBe(35);
    expect(calcDocument([{ qty: "1", unitPricePaise: 3000, discountPct: 1.15, gstPct: 18 }], "CGST_SGST", "NONE").discountPaise).toBe(35);
  });

  it("shares paise out so that the parts add up, the larger remainder first and the earlier line on a tie", () => {
    expect(shareOut(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(shareOut(1, [1, 5])).toEqual([0, 1]);
    expect(shareOut(5, [0, 0])).toEqual([0, 0]);
    expect(shareOut(0, [3, 4])).toEqual([0, 0]);
  });
});
