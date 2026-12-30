import { describe, expect, it } from "vitest";
import { afterDiscount, belowVendorPrice, outsourcedNeedsApproval, outsourcedPrice, untouchedLine } from "./outsourced";
import { quantityText, QUOTE_UNIT_CODES, unitOf } from "./units";

describe("outsourced work on a quotation", () => {
  it("adds ACDRI's amount to the vendor's price, in rupees or percent", () => {
    expect(outsourcedPrice(1_000_000, "RS", "1,500.50")).toBe(1_150_050);
    expect(outsourcedPrice(1_000_000, "PCT", "12.5")).toBe(1_125_000);
    expect(outsourcedPrice(1_000_000, "PCT", "150")).toBe(2_500_000); // a margin may be above 100%
    expect(outsourcedPrice(1_000_000, "RS", " ")).toBe(1_000_000);
    for (const bad of ["1,5", "0x10", "-5", "1e3", "ten"]) for (const k of ["RS", "PCT"] as const) expect(outsourcedPrice(1_000_000, k, bad), `${k} ${bad}`).toBeNull();
    expect(outsourcedPrice(1_000_000, "PCT", "1001")).toBeNull();
  });
  it("is below the vendor's price only after the discounts", () => {
    const l = { pcsId: "a", vendorPaise: 1_000_000, ratePaise: 1_100_000 };
    expect(afterDiscount(1_100_000, 10)).toBe(990_000);
    expect(belowVendorPrice(l, 5)).toBe(false);
    expect(belowVendorPrice(l, 10)).toBe(true);
    expect(belowVendorPrice({ ...l, pcsId: null }, 10)).toBe(false);
  });
  it("a revision asks for approval when the price goes down or below the vendor's, not when it stays", () => {
    const live = [{ pcsId: "a", vendorPaise: 1_000_000, ratePaise: 1_100_000 }];
    const now = (over: object, pct = 0, before = 0) => outsourcedNeedsApproval({ ...live[0], ...over }, pct, live, before);
    expect(now({})).toBe(false);
    expect(now({ ratePaise: 1_200_000 })).toBe(false);
    expect(now({ ratePaise: 1_090_000 })).toBe(true);
    expect(now({}, 10)).toBe(true); // the discount is new
    expect(now({}, 10, 10)).toBe(false); // approved then
    expect(now({ vendorPaise: 1_050_000 }, 10, 10)).toBe(true); // the vendor's price went up since
    expect(outsourcedNeedsApproval({ pcsId: "b", vendorPaise: 500, ratePaise: 400 }, 0, live, 0)).toBe(true);
  });
  it("is priced for the job, a unit nobody can pick for a facility", () => {
    expect(unitOf("PER_JOB").per).toBe("for the job");
    expect(quantityText("PER_JOB", 1)).toBe("1 job");
    expect(QUOTE_UNIT_CODES as string[]).not.toContain("PER_JOB");
  });
});

describe("the line copied from the enquiry, when the vendor's line is added", () => {
  const copied = { testDetails: "Vibration test (2 samples)", facility: "", rate: "" };
  it("goes when the whole job is with a vendor, and stays when a part is done in the lab", () => {
    expect(untouchedLine(copied, true)).toBe(true);
    expect(untouchedLine(copied, false)).toBe(false);
  });
  it("an empty line always goes; a line with a facility or a rate never does", () => {
    expect(untouchedLine({ testDetails: " ", facility: "", rate: "" }, false)).toBe(true);
    expect(untouchedLine({ ...copied, facility: "Salt spray chamber" }, true)).toBe(false);
    expect(untouchedLine({ ...copied, rate: "100" }, true)).toBe(false);
  });
});
