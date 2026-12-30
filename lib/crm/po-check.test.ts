import { describe, expect, it } from "vitest";
import { poQueryText } from "./po-check";

const q = { quoteNo: "DEMO/Q/1", taxablePaise: 1_000_000, totalPaise: 1_180_000 };
const po = (amountPaise: number) => ({ number: "PO-1", amountPaise });

describe("the customer's PO against the quotation", () => {
  it("matches with GST or before GST, and a rupee of rounding is not a difference", () => {
    for (const a of [1_180_000, 1_000_000, 1_180_100, 999_900]) expect(poQueryText(po(a), [q]), String(a)).toBeNull();
  });
  it("anything else is a query that names both amounts", () => {
    for (const a of [1_180_101, 999_899, 1_090_000, 0]) expect(poQueryText(po(a), [q]), String(a)).not.toBeNull();
    const text = poQueryText(po(900_000), [q])!;
    expect(text).toContain("PO-1");
    expect(text).toContain("DEMO/Q/1");
    expect(text).toContain("before GST");
  });
  it("matches any of the enquiry's quotations; without a quotation there is nothing to compare", () => {
    expect(poQueryText(po(500_000), [q, { quoteNo: "DEMO/Q/2", taxablePaise: 500_000, totalPaise: 590_000 }])).toBeNull();
    expect(poQueryText(po(500_000), [])).toBeNull();
  });
});
