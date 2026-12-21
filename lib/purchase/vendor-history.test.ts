import { describe, expect, it } from "vitest";
import { vendorFlags, type VendorStats } from "./vendor-history";

const clean: VendorStats = { orders: 4, ordersNotCompleted: 0, receipts: 3, lateReceipts: 0, failedInspections: 0, receivedQty: 100, rejectedQty: 0, reversed: 0, isActive: true, inactiveReason: null, postAuditScore: null };

describe("a vendor's history flags (Pratik's answer 5)", () => {
  it("has no flag for a vendor with nothing wrong", () => {
    expect(vendorFlags(clean)).toEqual([]);
  });

  it("flags each thing that went wrong, worst first, as plain facts", () => {
    const flags = vendorFlags({ ...clean, isActive: false, inactiveReason: "Quality problems", failedInspections: 2, rejectedQty: 5, reversed: 1, lateReceipts: 1, ordersNotCompleted: 2 });
    expect(flags.map((f) => f.key)).toEqual(["inactive", "inspection", "rejected", "reversed", "late", "incomplete"]);
    expect(flags[0].text).toBe("Inactive: Quality problems");
    expect(flags[1].text).toMatch(/2 receipts/);
    expect(flags[2].text).toMatch(/^5\.0% of the quantity received was rejected/);
  });

  it("says singular and plural correctly", () => {
    expect(vendorFlags({ ...clean, failedInspections: 1 })[0].text).toMatch(/1 receipt$/);
    expect(vendorFlags({ ...clean, reversed: 1 })[0].text).toMatch(/^1 receipt was reversed/);
    expect(vendorFlags({ ...clean, reversed: 3 })[0].text).toMatch(/^3 receipts were reversed/);
  });
});
