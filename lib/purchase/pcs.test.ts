import { describe, expect, it } from "vitest";
import { cleanPcsInput, cleanQuoteInput, emptyPcsInput, emptyQuoteInput, hasOutsourced, landedCost, lowestIds, marginOf, MAX_QUOTES, otherCommercial, pcsProblem, type QuoteInput } from "./pcs";

const q = (over: Partial<QuoteInput> = {}): Partial<QuoteInput> => ({ ...emptyQuoteInput(), vendorId: "v1", base: "10000", ...over });
const amounts = (basePaise: number, freightPaise = 0, taxPaise = 0, packingPaise = 0) => ({ basePaise, freightPaise, taxPaise, packingPaise });

describe("landed cost", () => {
  it("is the base price plus freight, tax and packing", () => {
    expect(otherCommercial(amounts(1000, 100, 180, 20))).toBe(300);
    expect(landedCost(amounts(1000, 100, 180, 20))).toBe(1300);
    expect(landedCost(amounts(5000))).toBe(5000);
  });
  it("finds the lowest, and all of them when equal", () => {
    expect(lowestIds([{ id: "a", ...amounts(1000, 500) }, { id: "b", ...amounts(1300) }, { id: "c", ...amounts(1700) }])).toEqual(["b"]);
    expect(lowestIds([{ id: "a", ...amounts(1000) }, { id: "b", ...amounts(900, 100) }])).toEqual(["a", "b"]);
    expect(lowestIds([])).toEqual([]);
  });
  it("compares without GST: a vendor who charges no GST is not the lowest because of it", () => {
    // With GST: a 1180, b 1100. Without: a 1000, b 1100.
    expect(lowestIds([{ id: "a", ...amounts(1000, 0, 180) }, { id: "b", ...amounts(1100) }])).toEqual(["a"]);
    // Freight and packing still count, and the same price before GST is a tie whatever the GST.
    expect(lowestIds([{ id: "a", ...amounts(1000, 50, 0, 60) }, { id: "b", ...amounts(1100, 0, 198) }])).toEqual(["b"]);
    expect(lowestIds([{ id: "a", ...amounts(1000, 0, 180) }, { id: "b", ...amounts(1000, 0, 50) }])).toEqual(["a", "b"]);
  });
  it("a PCS compares up to three suppliers", () => expect(MAX_QUOTES).toBe(3));
});

describe("cleanQuoteInput", () => {
  it("turns what is typed into paise and whole numbers", () => {
    expect(cleanQuoteInput(q({ base: "1,25,000.50", freight: "1500", tax: "22,500", packing: "", paymentDays: "30", warrantyMonths: "12", leadWeeks: "4.5", remark: " fast " }))).toEqual({
      vendorId: "v1", basePaise: 12500050, freightPaise: 150000, taxPaise: 2250000, packingPaise: 0, paymentDays: 30, warrantyMonths: 12, leadWeeks: "4.5", remark: "fast", fileId: null,
    });
    expect(cleanQuoteInput(q({ leadWeeks: "3" })).leadWeeks).toBe("3.0");
    expect(cleanQuoteInput(q({ paymentDays: "", warrantyMonths: "", leadWeeks: "" }))).toMatchObject({ paymentDays: null, warrantyMonths: null, leadWeeks: null });
  });
  it("says what is wrong in plain words", () => {
    const bad = (over: Partial<QuoteInput>, re: RegExp) => expect(() => cleanQuoteInput(q(over))).toThrow(re);
    bad({ vendorId: "" }, /choose the vendor/);
    bad({ base: "" }, /base price/);
    bad({ base: "0" }, /more than 0/);
    bad({ base: "abc" }, /base price/);
    bad({ base: "-5" }, /base price/);
    bad({ freight: "x" }, /freight/);
    bad({ paymentDays: "30.5" }, /payment days/);
    bad({ paymentDays: "400" }, /payment days/);
    bad({ warrantyMonths: "-1" }, /warranty/);
    bad({ leadWeeks: "4.55" }, /lead time/);
    bad({ leadWeeks: "600" }, /lead time/);
    bad({ remark: "r".repeat(501) }, /under/);
  });
});

describe("the statement", () => {
  it("cleans the reasons and the outsourced-work figures", () => {
    const v = cleanPcsInput({ ...emptyPcsInput(), chosenQuoteId: "x", notLowestReason: " better warranty ", customerName: " Demo Customer ", projectCost: "100000", vendorCost: "60,000", acdriCost: "" });
    expect(v).toMatchObject({ chosenQuoteId: "x", notLowestReason: "better warranty", fewerReason: null, customerName: "Demo Customer", projectCostPaise: 10000000, vendorCostPaise: 6000000, acdriCostPaise: null });
    expect(hasOutsourced(v)).toBe(true);
    expect(hasOutsourced(cleanPcsInput(emptyPcsInput()))).toBe(false);
    expect(() => cleanPcsInput({ ...emptyPcsInput(), projectCost: "lots" })).toThrow(/project cost/);
    expect(() => cleanPcsInput({ ...emptyPcsInput(), customerName: "c".repeat(201) })).toThrow(/under/);
    expect(() => cleanPcsInput({ ...emptyPcsInput(), fewerReason: "r".repeat(501) })).toThrow(/under/);
  });
  it("the margin is (project cost minus vendor cost) divided by project cost", () => {
    expect(marginOf(10000000, 6000000)).toEqual({ paise: 4000000, percent: "40.0%" });
    expect(marginOf(30000, 10000)).toEqual({ paise: 20000, percent: "66.7%" });
    expect(marginOf(10000, 12500)).toEqual({ paise: -2500, percent: "-25.0%" });
    expect(marginOf(0, 100)).toBeNull();
    expect(marginOf(null, 100)).toBeNull();
    expect(marginOf(100, null)).toBeNull();
  });
});

describe("pcsProblem: what is missing before the statement is sent", () => {
  const quotes = [{ id: "a", ...amounts(1000) }, { id: "b", ...amounts(1200) }, { id: "c", ...amounts(900, 300) }];
  const base = { quotes, chosenQuoteId: "a", minSuppliers: 3, fewerReason: null, notLowestReason: null };
  it("is ready when the lowest is chosen from enough suppliers", () => expect(pcsProblem(base)).toBeNull());
  it("needs a quotation and a chosen supplier", () => {
    expect(pcsProblem({ ...base, quotes: [] })).toMatch(/at least one vendor quotation/);
    expect(pcsProblem({ ...base, chosenQuoteId: null })).toMatch(/choose the supplier/);
    expect(pcsProblem({ ...base, chosenQuoteId: "zzz" })).toMatch(/choose the supplier/);
  });
  it("needs a written reason for fewer suppliers than the minimum", () => {
    const two = { ...base, quotes: quotes.slice(0, 2) };
    expect(pcsProblem(two)).toMatch(/Only 2 suppliers are compared.*minimum is 3/);
    expect(pcsProblem({ ...two, fewerReason: "no" })).toMatch(/Only 2 suppliers/);
    expect(pcsProblem({ ...two, fewerReason: "Only two vendors make it." })).toBeNull();
    expect(pcsProblem({ ...base, quotes: quotes.slice(0, 1), chosenQuoteId: "a" })).toMatch(/Only 1 supplier is compared/);
    expect(pcsProblem({ ...base, quotes: quotes.slice(0, 1), chosenQuoteId: "a", minSuppliers: 1 })).toBeNull();
  });
  it("needs a written reason when the chosen supplier is not the lowest before GST", () => {
    expect(pcsProblem({ ...base, chosenQuoteId: "b" })).toMatch(/not the lowest price before GST/);
    expect(pcsProblem({ ...base, chosenQuoteId: "b", notLowestReason: "Longer warranty." })).toBeNull();
    // Equal lowest costs: either is fine.
    const tie = [{ id: "a", ...amounts(1000) }, { id: "b", ...amounts(700, 300) }, { id: "c", ...amounts(2000) }];
    expect(pcsProblem({ ...base, quotes: tie, chosenQuoteId: "b" })).toBeNull();
  });
});
