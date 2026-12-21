import { describe, expect, it } from "vitest";
import { contractEndingNotice, contractWarning, grnAcceptedNotice, inspectionNotice } from "./notice-text";

describe("the notice to Accounts when goods are accepted", () => {
  it("names the receipt, the vendor, the value before tax and the order", () => {
    expect(grnAcceptedNotice({ grnNo: "GRN/0001", vendor: "Demo Supplies", valuePaise: 1_234_500, poNo: "PO/0007" })).toEqual({
      title: "Goods received: GRN/0001",
      body: "Goods from Demo Supplies worth ₹12,345.00 before tax were accepted against purchase order PO/0007. The vendor's bill can now be checked for payment.",
    });
  });

  it("an emergency receipt says there is no purchase order", () => {
    expect(grnAcceptedNotice({ grnNo: "GRN/0002", vendor: "Demo Supplies", valuePaise: 50_000, poNo: null }).body).toContain("(an emergency receipt, with no purchase order)");
  });
});

describe("the notice when an inspection fails", () => {
  it("a failed one says so and keeps the remark", () => {
    expect(inspectionNotice({ grnNo: "GRN/0003", vendor: "Demo Supplies", result: "FAILED", remark: " Cracked. " })).toEqual({
      title: "Inspection failed: GRN/0003",
      body: "The goods did not pass inspection (goods from Demo Supplies). Remark: Cracked.",
    });
  });

  it("a partly failed one says some of the goods, and no remark is no 'Remark:'", () => {
    const n = inspectionNotice({ grnNo: "GRN/0004", vendor: "Demo Supplies", result: "PARTLY", remark: "" });
    expect(n.title).toBe("Inspection partly failed: GRN/0004");
    expect(n.body).toBe("Some of the goods did not pass inspection (goods from Demo Supplies).");
  });

  it("a very long remark is cut so the notice fits the bell", () => {
    expect(inspectionNotice({ grnNo: "G", vendor: "V", result: "FAILED", remark: "x".repeat(2000) }).body.length).toBeLessThanOrEqual(480);
  });
});

describe("the notice before a vendor agreement ends", () => {
  it("says how many days are left, and today and tomorrow in words", () => {
    const n = (daysLeft: number) => contractEndingNotice({ vendor: "Demo Supplies", title: "Yearly service", daysLeft, endsOnText: "18 Jan 2027" });
    expect(n(28).title).toBe("Agreement ending: Demo Supplies");
    expect(n(28).body).toBe('The agreement "Yearly service" with Demo Supplies ends in 28 days (18 Jan 2027). Renew it or look for another vendor before then.');
    expect(n(1).body).toContain("ends tomorrow");
    expect(n(0).body).toContain("ends today");
  });

  it("is told at 30 days and again at 7 days: the warning an agreement is at", () => {
    expect([31, 40].map(contractWarning)).toEqual([null, null]);
    expect([30, 29, 8].map(contractWarning)).toEqual([30, 30, 30]);
    expect([7, 6, 1, 0].map(contractWarning)).toEqual([7, 7, 7, 7]);
    expect(contractWarning(-1)).toBeNull();
  });
});
