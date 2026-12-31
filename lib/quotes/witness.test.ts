import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import type { QuoteContent } from "@/db/schema";
import { sheetTotals } from "./lines";
import { buildSheet, type SheetOrg } from "./sheet";
import { splitTax, taxLines } from "./tax";
import { isWitnessBase, pctText, witnessChargePaise, witnessOf, witnessPctProblem, witnessRowLabel, witnessTickLabel } from "./witness";

// Every figure here is made up. One line of 45,000 paise x 96 = 4,320,000 paise; a 10% discount is 432,000.
const lines = [{ ratePaise: 45_000, hours: 96 }];
const after = { pct: 10, base: "AFTER_DISCOUNT" } as const;
const before = { pct: 10, base: "BEFORE_DISCOUNT" } as const;

describe("the witness charge amount (Issue #112)", () => {
  it("is the percentage of the amount after discounts", () => {
    expect(witnessChargePaise(4_320_000, 432_000, after)).toBe(388_800);
  });

  it("is the percentage of the amount before discounts when Settings say so", () => {
    expect(witnessChargePaise(4_320_000, 432_000, before)).toBe(432_000);
  });

  it("is rounded to the paisa and is never negative", () => {
    expect(witnessChargePaise(1_001, 0, { pct: 12.5, base: "AFTER_DISCOUNT" })).toBe(125); // 125.125
    expect(witnessChargePaise(1_000, 2_000, after)).toBe(0); // more discount than amount: nothing to take it on
  });

  it("is nothing without terms, or with a percentage of 0", () => {
    expect(witnessChargePaise(4_320_000, 0, null)).toBe(0);
    expect(witnessChargePaise(4_320_000, 0, undefined)).toBe(0);
    expect(witnessChargePaise(4_320_000, 0, { pct: 0, base: "AFTER_DISCOUNT" })).toBe(0);
  });

  it("a full discount leaves nothing to take it on after discounts, but the basic amount is still there before", () => {
    expect(witnessChargePaise(4_320_000, 4_320_000, after)).toBe(0);
    expect(witnessChargePaise(4_320_000, 4_320_000, before)).toBe(432_000);
  });
});

describe("the totals with a witness charge", () => {
  it("adds the charge after discounts to the taxable value, and the tax is worked out on it", () => {
    const t = sheetTotals(lines, 10, null, 18, after);
    expect(t).toMatchObject({ subtotalPaise: 4_320_000, discountPaise: 432_000, witnessPaise: 388_800, taxablePaise: 4_276_800, taxPaise: 769_824, totalPaise: 5_046_624 });
  });

  it("takes it on the amount before discounts when Settings say so", () => {
    const t = sheetTotals(lines, 10, null, 18, before);
    expect(t).toMatchObject({ discountPaise: 432_000, witnessPaise: 432_000, taxablePaise: 4_320_000, taxPaise: 777_600, totalPaise: 5_097_600 });
  });

  it("without the charge the totals are exactly what they were before (unticked, or an older quotation)", () => {
    const t = sheetTotals(lines, 10, null, 18);
    expect(t).toMatchObject({ witnessPaise: 0, taxablePaise: 3_888_000, taxPaise: 699_840, totalPaise: 4_587_840 });
    expect(sheetTotals(lines, 10, null, 18, null)).toEqual(t);
  });

  it("the discount is taken off first: a special discount lowers the charge after discounts, not before", () => {
    const a = sheetTotals(lines, 10, 5, 18, after);
    const b = sheetTotals(lines, 10, 5, 18, before);
    expect(a.witnessPaise).toBe(Math.round(((4_320_000 - 648_000) * 10) / 100)); // 15% off, then 10%
    expect(b.witnessPaise).toBe(432_000);
  });

  it("splits the GST on the taxable value including the charge: CGST + SGST in the home state, IGST elsewhere", () => {
    const t = sheetTotals(lines, 10, null, 18, after);
    const home = splitTax(t.taxPaise, "CGST_SGST");
    expect(home).toMatchObject({ cgstPaise: 384_912, sgstPaise: 384_912, igstPaise: 0 });
    expect(home.cgstPaise + home.sgstPaise).toBe(t.taxPaise);
    const away = splitTax(t.taxPaise, "IGST");
    expect(away).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: 769_824 });
    // The tax rows on the sheet add up to the same tax, and the sheet total is taxable value + those rows.
    const rows = taxLines({ taxPaise: t.taxPaise, taxRate: 18, mode: "CGST_SGST" });
    expect(rows.reduce((s, r) => s + r.paise, 0)).toBe(t.taxPaise);
    expect(t.taxablePaise + rows.reduce((s, r) => s + r.paise, 0)).toBe(t.totalPaise);
  });
});

describe("the words and the saved values", () => {
  it("names the tick box and the sheet row from the percentage and what it is taken on", () => {
    // The tick box follows the "taken on" setting (Issue #112, retest): it no longer says "basic amount" whichever way it is taken.
    expect(witnessTickLabel(after)).toBe("Witness charges: 10% of the amount after discounts");
    expect(witnessTickLabel(before)).toBe("Witness charges: 10% of the amount before discounts");
    expect(witnessTickLabel({ pct: 12.5, base: "AFTER_DISCOUNT" })).toBe("Witness charges: 12.5% of the amount after discounts");
    expect(witnessRowLabel(after)).toBe("Witness charges (10% of the amount after discounts)");
    expect(witnessRowLabel(before)).toBe("Witness charges (10% of the amount before discounts)");
    expect(pctText(10)).toBe("10");
  });

  it("reads what a quotation was saved with, and nothing for one saved without (or before) it", () => {
    expect(witnessOf("10.00", "AFTER_DISCOUNT")).toEqual({ pct: 10, base: "AFTER_DISCOUNT" });
    expect(witnessOf(null, null)).toBeNull();
    expect(witnessOf("10", null)).toBeNull();
    expect(witnessOf("0", "AFTER_DISCOUNT")).toBeNull();
    expect(witnessOf("10", "SOMETHING_ELSE")).toBeNull();
    expect(isWitnessBase("AFTER_DISCOUNT")).toBe(true);
    expect(isWitnessBase("x")).toBe(false);
  });

  it("checks a percentage typed in Settings in plain words; empty is allowed", () => {
    expect(witnessPctProblem("")).toBeNull();
    expect(witnessPctProblem(" 12.5 ")).toBeNull();
    expect(witnessPctProblem("0")).toMatch(/above 0/);
    expect(witnessPctProblem("101")).toMatch(/up to 100/);
    expect(witnessPctProblem("abc")).toMatch(/digits with up to two decimals/);
    expect(witnessPctProblem("1.234")).toMatch(/two decimals/);
  });
});

const org: SheetOrg = { isoLine: "", orgName: "Test Institute", letterhead: "", website: "", registeredOffice: "", cin: "", chequePayee: "" };
const content = (over: Partial<QuoteContent> = {}): QuoteContent => ({
  deptCode: "ENV",
  subject: "Demo",
  quoteDate: "2026-12-19",
  validUntil: "2027-01-18",
  sacCode: "000000",
  leadTimeDays: 12,
  taxRate: "18",
  taxMode: "CGST_SGST",
  company: { name: "Demo Auto Lights Pvt Ltd", addressLines: [], gstin: null, city: "Pune", pincode: "411001" },
  contactId: null,
  kindAttention: "",
  contactDetails: "",
  contactEmail: "",
  refEmailSubject: "",
  refEmailDate: null,
  lines: [{ testDetails: "Salt spray, 96 hours", facility: "Salt spray chamber", ratePaise: 45_000, hours: 96, authorisedRatePaise: null, rateSource: "TYPED" }],
  discountKinds: ["MCCIA"],
  discountPct: 10,
  specialDiscountPct: null,
  paymentTermId: null,
  paymentTermsText: "",
  terms: "",
  termsOverridden: false,
  ...over,
});
const sheetOf = (c: QuoteContent) => buildSheet({ content: c, quoteNo: "Q/1", revLabel: "", org, signs: [], discountLabels: { MCCIA: "MCCIA member" } });

describe("the sheet with a witness charge", () => {
  it("has the charge as its own row, in the taxable value, with the GST split on it", () => {
    const s = sheetOf(content({ witness: after }));
    expect(s.witness).toEqual({ label: "Witness charges (10% of the amount after discounts)", paise: 388_800 });
    expect(s.totals.taxablePaise).toBe(4_276_800);
    expect(s.taxLines.map((t) => t.paise)).toEqual([384_912, 384_912]);
    expect(s.totals.totalPaise).toBe(5_046_624);
  });

  it("an unticked or older quotation has no row and the figures it always had", () => {
    for (const c of [content(), content({ witness: null })]) {
      const s = sheetOf(c);
      expect(s.witness).toBeNull();
      expect(s.totals.witnessPaise).toBe(0);
      expect(s.totals.totalPaise).toBe(4_587_840);
    }
  });

  it("a saved quotation is drawn with what it was saved with, whatever Settings say now", () => {
    // The content holds 10% after discounts; nothing about Settings reaches buildSheet, so a later change cannot move it.
    const saved = content({ witness: { pct: 10, base: "AFTER_DISCOUNT" } });
    expect(sheetOf(saved).witness?.paise).toBe(388_800);
    const other = content({ witness: { pct: 25, base: "BEFORE_DISCOUNT" } });
    expect(sheetOf(other).witness).toEqual({ label: "Witness charges (25% of the amount before discounts)", paise: 1_080_000 });
  });
});

describe("the witness charge is worked out in whole numbers (basis points), half up (Issue #112, retest)", () => {
  const terms = (pct: number, base: "AFTER_DISCOUNT" | "BEFORE_DISCOUNT" = "AFTER_DISCOUNT") => ({ pct, base });

  it("1.15% of 30.00 is 0.35 (the old decimal arithmetic gave 0.34)", () => {
    expect(witnessChargePaise(3000, 0, terms(1.15))).toBe(35);
    expect(witnessChargePaise(3000, 0, terms(1.15, "BEFORE_DISCOUNT"))).toBe(35);
  });

  it("an exact half always goes up, and the other sizes round as a person would", () => {
    expect(witnessChargePaise(50, 0, terms(1))).toBe(1); // 0.5 paisa -> 1
    expect(witnessChargePaise(149, 0, terms(1))).toBe(1); // 1.49 -> 1
    expect(witnessChargePaise(150, 0, terms(1))).toBe(2); // 1.50 -> 2
    expect(witnessChargePaise(10_000, 0, terms(12.5))).toBe(1250);
    expect(witnessChargePaise(0, 0, terms(10))).toBe(0);
    expect(witnessChargePaise(1000, 2000, terms(10))).toBe(0); // a discount larger than the amount never gives a negative charge
  });

  it("matches a decimal reference for every percentage from 0.01 to 100.00 (both ways of taking it) on many amounts", () => {
    let seed = 20261228;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const amounts = [1, 5, 50, 99, 100, 149, 150, 999, 3000, 12_345, 99_999, 1_000_000, 12_345_678, 987_654_321, ...Array.from({ length: 12 }, () => 1 + Math.floor(rnd() * 5_000_000))];
    let checked = 0;
    for (let bp = 1; bp <= 10_000; bp++) {
      const pct = bp / 100; // the percentage as typed: two decimals at most
      for (const base of amounts) {
        const expected = new Decimal(base).times(bp).dividedBy(10_000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
        const discount = Math.floor(base / 10);
        const got = witnessChargePaise(base, 0, terms(pct, "AFTER_DISCOUNT"));
        if (got !== expected) throw new Error(`${pct}% of ${base} paise: expected ${expected}, got ${got}`);
        const before = witnessChargePaise(base, discount, terms(pct, "BEFORE_DISCOUNT"));
        if (before !== expected) throw new Error(`before discounts ${pct}% of ${base} paise: expected ${expected}, got ${before}`);
        const afterD = new Decimal(base - discount).times(bp).dividedBy(10_000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
        const after = witnessChargePaise(base, discount, terms(pct, "AFTER_DISCOUNT"));
        if (after !== afterD) throw new Error(`after discounts ${pct}% of ${base - discount} paise: expected ${afterD}, got ${after}`);
        checked += 3;
      }
    }
    expect(checked).toBeGreaterThan(700_000);
  }, 30_000); // about a second alone; the usual 5 can be too few while the whole project runs on a busy or slower computer

  it("a very large amount does not lose a paisa", () => {
    // Rs 9,99,99,99,999.99 (about 10 crore) at 12.34%: the product is far above what a decimal float holds exactly
    expect(witnessChargePaise(99_999_999_999, 0, terms(12.34))).toBe(new Decimal(99_999_999_999).times(1234).dividedBy(10_000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber());
  });
});
