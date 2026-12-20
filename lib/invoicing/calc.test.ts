import { describe, expect, it } from "vitest";
import { calcDocument, calcLine, dueDateOf, invoiceWords, roundTotal, taxModeFor, taxSummary, toPaise, toRupeeString } from "./calc";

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

  it("splits an odd paisa so that CGST + SGST is always exactly the tax", () => {
    // 1.05 x 18% = 0.189 -> 0.19, which does not halve evenly into paise
    const l = calcLine({ qty: 1, unitPricePaise: 105, discountPct: 0, gstPct: 18 }, "CGST_SGST");
    expect(l.taxPaise).toBe(19);
    expect(l.cgstPaise + l.sgstPaise).toBe(19);
    expect(l.cgstPaise).toBe(9);
    expect(l.sgstPaise).toBe(10);
  });

  it("rounds half a paisa up, and has no tax at 0%", () => {
    expect(calcLine({ qty: 1, unitPricePaise: 1, discountPct: 50, gstPct: 0 }, "CGST_SGST").taxablePaise).toBe(1);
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
