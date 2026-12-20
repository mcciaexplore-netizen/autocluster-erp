import { describe, expect, it } from "vitest";
import { challanStatusLabel, daysLate, lineProblem, outStatusFrom, returnedByItem } from "./challan";

describe("returnable challans", () => {
  const items = [{ id: "a", quantity: 10 }, { id: "b", quantity: 2 }];

  it("a challan out is open until something comes back, partly returned, then all returned", () => {
    expect(outStatusFrom(items, returnedByItem([]))).toBe("OPEN");
    expect(outStatusFrom(items, returnedByItem([{ outItemId: "a", quantity: 4 }]))).toBe("PARTLY_RETURNED");
    expect(outStatusFrom(items, returnedByItem([{ outItemId: "a", quantity: 10 }]))).toBe("PARTLY_RETURNED");
    expect(outStatusFrom(items, returnedByItem([{ outItemId: "a", quantity: 6 }, { outItemId: "a", quantity: 4 }, { outItemId: "b", quantity: 2 }]))).toBe("RETURNED");
  });

  it("a line cannot make up for another: returning more of one item does not close the other", () => {
    expect(outStatusFrom(items, returnedByItem([{ outItemId: "a", quantity: 50 }]))).toBe("PARTLY_RETURNED");
  });

  it("a challan in that is not against a line of the challan out counts for nothing there", () => {
    expect(outStatusFrom(items, returnedByItem([{ outItemId: null, quantity: 99 }]))).toBe("OPEN");
  });

  it("checks lines in plain words", () => {
    expect(lineProblem({ description: "Fixture", quantity: 2 })).toBeNull();
    expect(lineProblem({ description: " ", quantity: 2 })).toMatch(/what the item is/);
    expect(lineProblem({ description: "Fixture", quantity: 0 })).toMatch(/above zero/);
    expect(lineProblem({ description: "Fixture", quantity: -1 })).toMatch(/above zero/);
    expect(lineProblem({ description: "Fixture", quantity: Number.NaN })).toMatch(/above zero/);
    expect(lineProblem({ description: "Fixture", quantity: 2_000_000 })).toMatch(/too large/);
    expect(lineProblem({ description: "Fixture", quantity: 1.2345 })).toMatch(/3 decimals/);
    expect(lineProblem({ description: "Fixture", quantity: 1.234 })).toBeNull();
  });

  it("counts the days past the expected return date, for open challans only", () => {
    expect(daysLate("2026-12-19", "2026-12-15", "OPEN")).toBe(4);
    expect(daysLate("2026-12-19", "2026-12-15", "PARTLY_RETURNED")).toBe(4);
    expect(daysLate("2026-12-19", "2026-12-15", "RETURNED")).toBe(0);
    expect(daysLate("2026-12-19", "2026-12-15", "CANCELLED")).toBe(0);
    expect(daysLate("2026-12-19", "2026-12-19", "OPEN")).toBe(0);
    expect(daysLate("2026-12-19", null, "OPEN")).toBe(0);
  });

  it("has plain words for every status", () => {
    expect(challanStatusLabel("OUT", "OPEN")).toBe("With the vendor");
    expect(challanStatusLabel("OUT", "RETURNED")).toBe("All returned");
    expect(challanStatusLabel("IN", "RECEIVED")).toBe("Received");
    expect(challanStatusLabel("IN", "CANCELLED")).toBe("Cancelled");
  });
});
