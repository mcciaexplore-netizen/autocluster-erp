import { describe, expect, it } from "vitest";
import {
  cleanOrderInput,
  describeChanges,
  emptyOrderInput,
  isOrderStatus,
  lineAmounts,
  orderEditable,
  orderTotals,
  parseTaxPct,
  pcsRule,
  readyToAsk,
  type OrderInput,
  type OrderLineInput,
  type OrderSnapshot,
} from "./orders";

const line = (o: Partial<OrderLineInput> = {}): OrderLineInput => ({ id: null, itemId: null, description: "Demo bolt", quantity: "10", unit: "nos", rate: "12.5", taxPct: "18", deliveryDate: "2027-01-15", ...o });
const input = (o: Partial<OrderInput> = {}): OrderInput => ({ ...emptyOrderInput(), vendorId: "v1", lines: [line()], ...o });
const money = (p: number) => `Rs ${p / 100}`;

describe("statuses", () => {
  it("knows the six statuses and only Draft and Rejected are editable", () => {
    expect(isOrderStatus("APPROVED")).toBe(true);
    expect(isOrderStatus("OPEN")).toBe(false);
    expect(orderEditable("DRAFT")).toBe(true);
    expect(orderEditable("REJECTED")).toBe(true);
    for (const s of ["ASKED", "APPROVED", "CLOSED", "CANCELLED"]) expect(orderEditable(s)).toBe(false);
  });
});

describe("parseTaxPct", () => {
  it("takes 0 to 100 with up to two decimals, an empty box is 0", () => {
    expect(parseTaxPct("")).toBe("0");
    expect(parseTaxPct("18%")).toBe("18");
    expect(parseTaxPct("2.5")).toBe("2.5");
    expect(parseTaxPct("100")).toBe("100");
  });
  it("refuses the rest", () => {
    for (const bad of ["101", "-1", "1.234", "abc", "1,5"]) expect(parseTaxPct(bad)).toBeNull();
  });
});

describe("cleanOrderInput", () => {
  it("cleans a good order and gives a line without a date the order's date", () => {
    const v = cleanOrderInput(input({ deliveryDate: "2027-02-01", lines: [line({ deliveryDate: "" }), line({ deliveryDate: "2027-03-01" })] }));
    expect(v.lines.map((l) => l.deliveryDate)).toEqual(["2027-02-01", "2027-03-01"]);
    expect(v.lines[0]).toMatchObject({ quantity: "10", rate: "12.5", taxPct: "18" });
  });
  it("asks for the vendor first", () => {
    expect(() => cleanOrderInput(input({ vendorId: " " }))).toThrow("Please choose the vendor.");
  });
  it("names the line that has the problem", () => {
    expect(() => cleanOrderInput(input({ lines: [line(), line({ quantity: "0" })] }))).toThrow(/line 2/);
    expect(() => cleanOrderInput(input({ lines: [line({ rate: "x" })] }))).toThrow(/rate on line 1/);
    expect(() => cleanOrderInput(input({ lines: [line({ taxPct: "150" })] }))).toThrow(/tax on line 1/);
    expect(() => cleanOrderInput(input({ lines: [line({ description: "", itemId: null })] }))).toThrow(/item on line 1/);
  });
  it("allows an empty description when the item is chosen, and an empty rate (checked when it is sent for approval)", () => {
    const v = cleanOrderInput(input({ lines: [line({ description: "", itemId: "i1", rate: "" })] }));
    expect(v.lines[0].itemId).toBe("i1");
    expect(v.lines[0].rate).toBe("0");
  });
  it("drops lines that are completely empty", () => {
    expect(cleanOrderInput(input({ lines: [line(), { ...line(), description: "", quantity: "", rate: "" }] })).lines).toHaveLength(1);
  });
  it("keeps every typed text within its limit", () => {
    expect(() => cleanOrderInput(input({ lines: [line({ description: "x".repeat(301) })] }))).toThrow();
    expect(() => cleanOrderInput(input({ paymentTerms: "x".repeat(5000) }))).toThrow();
    expect(() => cleanOrderInput(input({ notes: "x".repeat(50_000) }))).toThrow();
    expect(() => cleanOrderInput(input({ lines: Array.from({ length: 201 }, () => line()) }))).toThrow(/up to 200 lines/);
  });
  it("refuses a date that was not chosen from the calendar", () => {
    expect(() => cleanOrderInput(input({ deliveryDate: "15/01/2027" }))).toThrow(/calendar/);
  });
});

describe("totals", () => {
  it("rounds each line to whole paise and adds the tax of that rounded line", () => {
    // 3 x 33.333 = 99.999 -> 10000 paise; 18% of that is 1800.
    expect(lineAmounts({ quantity: "3", rate: "33.333", taxPct: "18" })).toEqual({ netPaise: 10000, taxPaise: 1800, totalPaise: 11800 });
    // Half a paisa rounds up.
    expect(lineAmounts({ quantity: "1", rate: "0.005", taxPct: "0" }).netPaise).toBe(1);
  });
  it("adds the lines up without floating-point drift", () => {
    // Each line is 10 paise; 5% of that is half a paisa, which rounds up to 1 on every line.
    const t = orderTotals(Array.from({ length: 10 }, () => ({ quantity: "1", rate: "0.1", taxPct: "5" })));
    expect(t).toEqual({ netPaise: 100, taxPaise: 10, totalPaise: 110 });
  });
  it("is zero for no lines and for empty boxes", () => {
    expect(orderTotals([])).toEqual({ netPaise: 0, taxPaise: 0, totalPaise: 0 });
    expect(lineAmounts({ quantity: "", rate: "", taxPct: "" }).totalPaise).toBe(0);
  });
});

describe("readyToAsk", () => {
  const ok = cleanOrderInput(input());
  it("is ready when every line has a rate and a date", () => {
    expect(readyToAsk(ok)).toBeNull();
  });
  it("says what is missing", () => {
    expect(readyToAsk({ lines: [] })).toMatch(/at least one line/);
    expect(readyToAsk({ lines: [{ ...ok.lines[0], rate: "0" }] })).toMatch(/rate on line 1/);
    expect(readyToAsk({ lines: [{ ...ok.lines[0], deliveryDate: null }] })).toMatch(/delivery date/);
  });
});

describe("pcsRule", () => {
  it("does nothing while the amount is empty in Settings", () => {
    expect(pcsRule(10_000_000, null, false, money)).toBeNull();
  });
  it("lets an order at or under the amount, or one with an approved PCS, go on", () => {
    expect(pcsRule(100_000, 100_000, false, money)).toBeNull();
    expect(pcsRule(900_000, 100_000, true, money)).toBeNull();
  });
  it("refuses an order above the amount with no approved PCS, in plain words", () => {
    expect(pcsRule(100_001, 100_000, false, money)).toMatch(/needs an approved PCS/);
  });
});

describe("describeChanges", () => {
  const before: OrderSnapshot = {
    vendorId: "v1",
    deliveryDate: "2027-01-15",
    paymentTerms: "30 days",
    deliveryTerms: "",
    notes: "",
    totalPaise: 14000,
    lines: [
      { id: "a", lineNo: 1, itemId: null, description: "Demo bolt", quantity: "10", unit: "nos", rate: "12.5", taxPct: "18", deliveryDate: "2027-01-15" },
      { id: "b", lineNo: 2, itemId: null, description: "Demo nut", quantity: "5", unit: "nos", rate: "2", taxPct: "18", deliveryDate: "2027-01-15" },
    ],
  };
  it("is empty when nothing changed (a number written another way is not a change)", () => {
    const same = structuredClone(before);
    same.lines[0].quantity = "10.000";
    expect(describeChanges(before, same, money)).toEqual([]);
  });
  it("lists quantity, rate, dates, new and removed lines and the total", () => {
    const after = structuredClone(before);
    after.deliveryDate = "2027-02-01";
    after.lines[0].quantity = "12";
    after.lines[0].rate = "13";
    after.lines = [after.lines[0], { id: null, lineNo: 2, itemId: null, description: "Demo washer", quantity: "4", unit: "nos", rate: "1", taxPct: "18", deliveryDate: "2027-02-01" }];
    after.totalPaise = 20000;
    const out = describeChanges(before, after, money);
    expect(out).toContain("Delivery date 2027-01-15 to 2027-02-01");
    expect(out).toContain("Demo bolt: quantity 10 to 12, rate 12.5 to 13");
    expect(out).toContain("New line 2: Demo washer, 4 nos");
    expect(out).toContain("Line removed: Demo nut");
    expect(out).toContain("Total Rs 140 to Rs 200");
  });
});
