import { describe, expect, it } from "vitest";
import { rangeFor } from "@/lib/date-ranges";
import { keepByDates, listRange, rangeAddress, rangeKey, rangeKeys, rangeQuery } from "./list-range";

const TODAY = "2026-12-21";

describe("the date range of an Invoicing list, kept in the page address", () => {
  it("no range in the address means all dates, and so does anything that is not a real range", () => {
    expect(listRange({}, TODAY)).toBeNull();
    expect(listRange({ range: "fortnight" }, TODAY)).toBeNull();
    expect(listRange({ range: "custom", from: "2026-12-01" }, TODAY)).toBeNull();
    expect(listRange({ range: ["month", "week"] }, TODAY)).toBeNull();
  });

  it("a month, a week and a custom range are read from the address", () => {
    expect(listRange({ range: "month", on: "2026-12-05" }, TODAY)).toMatchObject({ kind: "month", from: "2026-12-01", to: "2026-12-31" });
    expect(listRange({ range: "week" }, TODAY)).toMatchObject({ kind: "week", from: "2026-12-21", to: "2026-12-27" }); // no day given: this week
    expect(listRange({ range: "custom", from: "2026-12-10", to: "2026-12-02" }, TODAY)).toMatchObject({ kind: "custom", from: "2026-12-02", to: "2026-12-10" });
  });

  it("the due date has its own four fields, so both can be asked for together", () => {
    expect(rangeKeys()).toEqual(["range", "on", "from", "to"]);
    expect(rangeKeys("due")).toEqual(["dueRange", "dueOn", "dueFrom", "dueTo"]);
    expect(rangeKey("due", "range")).toBe("dueRange");
    const sp = { range: "month", on: "2026-11-10", dueRange: "custom", dueFrom: "2026-12-01", dueTo: "2026-12-31" };
    expect(listRange(sp, TODAY)).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(listRange(sp, TODAY, "due")).toMatchObject({ kind: "custom", from: "2026-12-01", to: "2026-12-31" });
  });

  it("the invoice date and the due date can both be in one address without clashing", () => {
    const link = { ...rangeQuery(rangeFor("month", "2026-12-05")), ...rangeQuery(rangeFor("week", "2026-12-21"), "due") };
    expect(Object.keys(link).sort()).toEqual(["dueOn", "dueRange", "on", "range"]);
    expect(listRange(link, TODAY)).toMatchObject({ kind: "month", from: "2026-12-01" });
    expect(listRange(link, TODAY, "due")).toMatchObject({ kind: "week", from: "2026-12-21", to: "2026-12-27" });
  });

  it("what is written in the address reads back as the same range, and none takes every field out", () => {
    const month = rangeFor("month", "2026-12-05");
    expect(listRange(rangeQuery(month), TODAY)).toEqual(month);
    expect(listRange(rangeQuery(month, "due"), TODAY, "due")).toEqual(month);
    expect(rangeAddress(null)).toEqual({ range: null, on: null, from: null, to: null });
    expect(rangeAddress(null, "due")).toEqual({ dueRange: null, dueOn: null, dueFrom: null, dueTo: null });
    expect(rangeQuery(null)).toEqual({});
    expect(rangeQuery(month)).toEqual({ range: "month", on: "2026-12-01" });
  });
});

describe("the dates of a customer's dues", () => {
  const rows = [
    { id: "a", docDate: "2026-10-05", dueDate: "2026-11-04" },
    { id: "b", docDate: "2026-11-20", dueDate: "2026-12-20" },
    { id: "c", docDate: "2026-12-10", dueDate: "2027-01-09" },
  ];
  const ids = (x: { id: string }[]) => x.map((r) => r.id);

  it("no range keeps every row", () => {
    expect(ids(keepByDates(rows, null, null))).toEqual(["a", "b", "c"]);
  });

  it("the invoice date range keeps the invoices made in it, both ends included", () => {
    expect(ids(keepByDates(rows, rangeFor("month", "2026-11-10"), null))).toEqual(["b"]);
    expect(ids(keepByDates(rows, { kind: "custom", from: "2026-10-05", to: "2026-11-20", label: "" }, null))).toEqual(["a", "b"]);
  });

  it("the due date range keeps the invoices that fall due in it, and the two ranges together keep what is in both", () => {
    expect(ids(keepByDates(rows, null, rangeFor("month", "2026-12-01")))).toEqual(["b"]);
    expect(ids(keepByDates(rows, rangeFor("month", "2026-12-01"), rangeFor("month", "2026-12-01")))).toEqual([]);
    expect(ids(keepByDates(rows, rangeFor("quarter", "2026-12-01"), rangeFor("month", "2027-01-01")))).toEqual(["c"]);
  });
});
