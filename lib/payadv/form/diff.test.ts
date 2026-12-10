import { describe, expect, it } from "vitest";
import { changedFieldLabels, itemsChanged } from "./diff";

describe("changedFieldLabels", () => {
  const before = { payeeName: "Acme", amount: "1000.00", billNo: "B-1", payeeEmail: null, bankIfsc: "HDFC0001234" };

  it("lists only what changed", () => {
    expect(changedFieldLabels(before, { ...before, billNo: "B-2" })).toEqual(["Bill number"]);
  });
  it("treats blank, missing and null as the same", () => {
    expect(changedFieldLabels(before, { ...before, payeeEmail: "" })).toEqual([]);
    expect(changedFieldLabels(before, { ...before, payeeEmail: undefined })).toEqual([]);
  });
  it("compares money as a number, not as text", () => {
    expect(changedFieldLabels(before, { ...before, amount: "1000" })).toEqual([]);
    expect(changedFieldLabels(before, { ...before, amount: "1000.50" })).toEqual(["Amount"]);
  });
  it("ignores surrounding spaces", () => {
    expect(changedFieldLabels(before, { ...before, payeeName: " Acme " })).toEqual([]);
  });
});

describe("itemsChanged", () => {
  const rows = [{ description: "Taxi", amount: "250.00", billNo: "T1", billDate: "2026-04-01" }];
  it("is false for the same rows", () => {
    expect(itemsChanged(rows, [{ description: "Taxi", amount: 250, billNo: "T1", billDate: "2026-04-01" }])).toBe(false);
  });
  it("is true when a row, an amount or the row count changes", () => {
    expect(itemsChanged(rows, [{ ...rows[0], amount: "300.00" }])).toBe(true);
    expect(itemsChanged(rows, [{ ...rows[0], description: "Bus" }])).toBe(true);
    expect(itemsChanged(rows, [])).toBe(true);
  });
});
