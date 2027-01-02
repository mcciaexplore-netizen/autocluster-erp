import { describe, expect, it } from "vitest";
import { describeExpenseChange, expensePeriod, expenseTotals, periodChoices, WHOLE_BUILDING, type ExpenseLine } from "./expenses";

const L = (spaceId: string | null, spaceName: string, headId: string, headName: string, amountPaise: number): ExpenseLine => ({ spaceId, spaceName, headId, headName, amountPaise });

describe("the totals of a period", () => {
  const lines = [L("s1", "Demo Shop 1", "h1", "Repairs", 100_000), L("s1", "Demo Shop 1", "h2", "Cleaning", 25_000), L("s1", "Demo Shop 1", "h1", "Repairs", 50_000), L("s2", "Demo Hall A", "h1", "Repairs", 70_000), L(null, "", "h3", "Lift", 900_000)];

  it("adds up per space and head, per space, per head, and the whole", () => {
    const t = expenseTotals(lines);
    expect(t.grandPaise).toBe(1_145_000);
    expect(t.byHead).toEqual([
      { headId: "h2", name: "Cleaning", totalPaise: 25_000 },
      { headId: "h3", name: "Lift", totalPaise: 900_000 },
      { headId: "h1", name: "Repairs", totalPaise: 220_000 },
    ]);
    const shop = t.bySpace.find((s) => s.spaceId === "s1");
    expect(shop).toMatchObject({ name: "Demo Shop 1", totalPaise: 175_000 });
    expect(shop?.heads).toEqual([
      { headId: "h2", name: "Cleaning", totalPaise: 25_000 },
      { headId: "h1", name: "Repairs", totalPaise: 150_000 },
    ]);
  });

  it("lists spaces by name and the whole building last, as its own line that is not split between spaces", () => {
    const t = expenseTotals(lines);
    expect(t.bySpace.map((s) => s.name)).toEqual(["Demo Hall A", "Demo Shop 1", WHOLE_BUILDING]);
    expect(t.bySpace[2]).toMatchObject({ spaceId: null, totalPaise: 900_000 });
    // what the spaces and the building come to is exactly the whole: nothing is counted twice or shared out
    expect(t.bySpace.reduce((n, s) => n + s.totalPaise, 0)).toBe(t.grandPaise);
  });

  it("nothing recorded: zero, and no lines", () => {
    expect(expenseTotals([])).toEqual({ grandPaise: 0, bySpace: [], byHead: [] });
  });
});

describe("which period a page shows", () => {
  const today = "2026-12-31";
  it("a month, from its first day to the first day of the next", () => {
    expect(expensePeriod({ month: "2026-10-01" }, today)).toEqual({ kind: "month", value: "2026-10-01", label: "October 2026", start: "2026-10-01", end: "2026-11-01" });
    expect(expensePeriod({ month: "2026-12-01" }, today).end).toBe("2027-01-01");
  });
  it("a financial year, April to March", () => {
    expect(expensePeriod({ year: "2026" }, today)).toEqual({ kind: "year", value: "2026", label: "Financial year 2026-27", detail: "April 2026 to March 2027", start: "2026-04-01", end: "2027-04-01" });
    expect(expensePeriod({ year: "2025" }, today).start).toBe("2025-04-01");
  });
  it("this month when nothing sensible is asked: a month that has not started, a year to come, text that is not a period", () => {
    for (const p of [{}, { month: "2027-01-01" }, { month: "2026-10-15" }, { month: "nonsense" }, { year: "2027" }, { year: "26" }, { year: "1999" }]) {
      expect(expensePeriod(p, today)).toMatchObject({ kind: "month", value: "2026-12-01" });
    }
  });
  it("the choices: the last 18 months, and the financial years from the first expense to this one", () => {
    const c = periodChoices(today, "2024-06-15");
    expect(c.months).toHaveLength(18);
    expect(c.months[0]).toEqual({ value: "2026-12-01", label: "December 2026" });
    expect(c.months[17].value).toBe("2025-07-01");
    expect(c.years.map((y) => y.label)).toEqual(["Financial year 2026-27", "Financial year 2025-26", "Financial year 2024-25"]);
    expect(periodChoices(today, null).years.map((y) => y.value)).toEqual(["2026"]);
  });
});

describe("what a change says", () => {
  const before = { spaceName: "Demo Shop 1", headName: "Repairs", spentOn: "2026-12-01", amountPaise: 50_000, narration: "Tap", fileId: null };
  it("names only what changed, with the old and the new value", () => {
    expect(describeExpenseChange(before, { ...before, amountPaise: 60_000 })).toEqual(["amount ₹500.00 to ₹600.00"]);
    expect(describeExpenseChange(before, { ...before, spaceName: "Whole building", spentOn: "2026-12-02" })).toEqual(["space Demo Shop 1 to Whole building", "date 2026-12-01 to 2026-12-02"]);
    expect(describeExpenseChange(before, { ...before, fileId: "f1" })).toEqual(["bill attached"]);
    expect(describeExpenseChange({ ...before, fileId: "f1" }, { ...before, fileId: "f2" })).toEqual(["bill replaced (the old bill stays in History)"]);
    expect(describeExpenseChange({ ...before, fileId: "f1" }, before)).toEqual(["bill removed (the old bill stays in History)"]);
  });
  it("keeps the old and the new narration, not just that it changed (Issue #189)", () => {
    expect(describeExpenseChange(before, { ...before, narration: "Tap and washer" })).toEqual(['narration changed from "Tap" to "Tap and washer"']);
    expect(describeExpenseChange(before, { ...before, narration: "" })).toEqual(['narration removed (it was "Tap")']);
    expect(describeExpenseChange({ ...before, narration: "" }, before)).toEqual(['narration added: "Tap"']);
  });
  it("nothing changed: nothing said", () => {
    expect(describeExpenseChange(before, { ...before })).toEqual([]);
  });
});
