import { describe, expect, it } from "vitest";
import { billableQuantity, quantityInWords, UNIT_LABELS, UNIT_SHORT } from "@/lib/pricing";
import { columnHeaders, DEFAULT_QUOTE_UNIT, hoursTimesSamples, isQuoteUnitCode, QUOTE_UNIT_CODES, QUOTE_UNITS, quantityText, qtyWordFor, unitOf } from "./units";

describe("the unit of each quotation line (Issues #111 and #114)", () => {
  it("has the Rate Card's four units and the five added with #111, each with its words", () => {
    expect(QUOTE_UNIT_CODES.sort()).toEqual(["FULL_CHAMBER", "PER_CC", "PER_DAY", "PER_HOUR", "PER_HOUR_3_SAMPLES", "PER_HOUR_SAMPLES", "PER_KG", "PER_MONTH", "PER_SAMPLE"]);
    expect(QUOTE_UNIT_CODES.map((c) => QUOTE_UNITS[c].per).sort()).toEqual(
      ["per cc", "per day", "per full chamber", "per hour", "per hour (up to 3 samples)", "per hour per sample", "per kg", "per month", "per sample"].sort(),
    );
    // The Rate Card's own word for each unit is the quotation's "per ..." (the hour-and-samples line keeps the Rate Card's wording of its own).
    for (const c of QUOTE_UNIT_CODES) if (c !== "PER_HOUR_SAMPLES" && c !== "FULL_CHAMBER") expect(QUOTE_UNITS[c].per, c).toBe(UNIT_LABELS[c]);
    expect(QUOTE_UNITS.FULL_CHAMBER.per).toBe("per full chamber");
    expect(UNIT_SHORT.PER_DAY).toBe("days");
  });

  it("a line with no unit, or an unknown one, was and is per hour", () => {
    expect(DEFAULT_QUOTE_UNIT).toBe("PER_HOUR");
    for (const v of [null, undefined, "", "PER_FORTNIGHT"]) expect(unitOf(v).code).toBe("PER_HOUR");
    expect(isQuoteUnitCode("PER_KG")).toBe(true);
    expect(isQuoteUnitCode("per kg")).toBe(false);
  });

  it("the column headings say the unit when every line has it, and 'Rate' and 'Quantity' when units are mixed; all per hour reads as it always did", () => {
    expect(columnHeaders([])).toEqual({ rate: "Rate per hour", qty: "Number of hours", mixed: false });
    expect(columnHeaders([null, "PER_HOUR", undefined])).toEqual({ rate: "Rate per hour", qty: "Number of hours", mixed: false });
    expect(columnHeaders(["PER_SAMPLE", "PER_SAMPLE"])).toEqual({ rate: "Rate per sample", qty: "Number of samples", mixed: false });
    expect(columnHeaders(["PER_CC"])).toEqual({ rate: "Rate per cc", qty: "Quantity in cc", mixed: false });
    expect(columnHeaders(["PER_HOUR", "PER_DAY"])).toEqual({ rate: "Rate", qty: "Quantity", mixed: true });
    // An unknown or empty unit counts as per hour: it does not make a per-hour quotation "mixed".
    expect(columnHeaders(["PER_HOUR", null, "PER_HOUR_3_SAMPLES"])).toEqual({ rate: "Rate", qty: "Quantity", mixed: true });
  });

  it("a quantity is written with its unit's word, singular for one", () => {
    expect(quantityText("PER_HOUR", 8)).toBe("8 hours");
    expect(quantityText("PER_HOUR", 1)).toBe("1 hour");
    expect(quantityText("PER_DAY", 1)).toBe("1 day");
    expect(quantityText("PER_KG", 1)).toBe("1 kg");
    expect(quantityText("PER_SAMPLE", 12)).toBe("12 samples");
    expect(quantityText(null, 2)).toBe("2 hours");
  });

  it("the unit word under a quantity is singular for one and plural otherwise, for every unit that has a plural (Issue #117)", () => {
    expect(qtyWordFor("FULL_CHAMBER", 1)).toBe("chamber");
    expect(qtyWordFor("FULL_CHAMBER", 2)).toBe("chambers");
    expect(qtyWordFor("PER_HOUR", 1)).toBe("hour");
    expect(qtyWordFor("PER_HOUR_3_SAMPLES", 1)).toBe("hour");
    expect(qtyWordFor("PER_SAMPLE", 1)).toBe("sample");
    expect(qtyWordFor("PER_MONTH", 1)).toBe("month");
    expect(qtyWordFor("PER_DAY", 0.5)).toBe("days"); // only exactly one is singular
    expect(qtyWordFor(null, 1)).toBe("hour");
    // Units whose word has no plural never change; the longer wording of hours x samples stays as it is.
    expect(qtyWordFor("PER_CC", 1)).toBe("cc");
    expect(qtyWordFor("PER_KG", 1)).toBe("kg");
    expect(qtyWordFor("PER_HOUR_SAMPLES", 1)).toBe("hours x samples");
    for (const code of QUOTE_UNIT_CODES) expect(`1 ${qtyWordFor(code, 1)}`, code).toBe(quantityText(code, 1));
  });

  it("hours x samples is the product, rounded to 3 decimals", () => {
    expect(hoursTimesSamples(2.5, 4)).toBe(10);
    expect(hoursTimesSamples(0.333, 3)).toBe(0.999);
    expect(hoursTimesSamples(1 / 3, 3)).toBe(1);
  });

  it("the sales order's unit of measure is the unit's own", () => {
    expect(QUOTE_UNITS.PER_SAMPLE.uom).toBe("Samples");
    expect(unitOf(null).uom).toBe("Hours");
    expect(QUOTE_UNITS.PER_CC.uom).toBe("Cc");
  });
});

describe("the Rate Card's billable quantity for the new units (Issue #111)", () => {
  it("per day, per kg, per month and a full chamber count their own number (or the plain quantity box)", () => {
    expect(billableQuantity("PER_DAY", { days: 3 })).toBe(3);
    expect(billableQuantity("PER_DAY", { quantity: 2 })).toBe(2);
    expect(billableQuantity("PER_KG", { kg: 2.5 })).toBe(2.5);
    expect(billableQuantity("PER_MONTH", { months: 2 })).toBe(2);
    expect(billableQuantity("FULL_CHAMBER", { chambers: 1 })).toBe(1);
    expect(billableQuantity("PER_DAY", {})).toBe(0);
    expect(billableQuantity("PER_KG", { kg: -1 })).toBe(0);
  });

  it("hours x samples is the product, and needs both", () => {
    expect(billableQuantity("PER_HOUR_SAMPLES", { hours: 2.5, samples: 4 })).toBe(10);
    expect(billableQuantity("PER_HOUR_SAMPLES", { hours: 2.5 })).toBe(0);
    expect(billableQuantity("PER_HOUR_SAMPLES", { samples: 4 })).toBe(0);
    // The older unit is unchanged: hours times the runs of up to three samples.
    expect(billableQuantity("PER_HOUR_3_SAMPLES", { hours: 8, samples: 7 })).toBe(24);
  });

  it("the words for each new unit", () => {
    expect(quantityInWords("PER_DAY", { days: 1 })).toBe("1 day");
    expect(quantityInWords("PER_DAY", { days: 3 })).toBe("3 days");
    expect(quantityInWords("PER_KG", { kg: 2.5 })).toBe("2.5 kg");
    expect(quantityInWords("PER_MONTH", { months: 1 })).toBe("1 month");
    expect(quantityInWords("FULL_CHAMBER", { chambers: 2 })).toBe("2 chambers");
    expect(quantityInWords("PER_HOUR_SAMPLES", { hours: 2.5, samples: 4 })).toBe("2.5 hours x 4 samples = 10 hours x samples");
  });
});
