import { describe, expect, it } from "vitest";
import { grnAcceptedNotice } from "./notice-text";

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
