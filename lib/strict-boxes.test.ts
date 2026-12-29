import { describe, expect, it, vi } from "vitest";
import { cleanRate } from "@/db/invoicing-settings-writer";
import { parseReading, parseUnitRate } from "@/lib/admin/electricity";
import { parseQty as invQty, parseRate as invRate } from "@/lib/inventory/numbers";
import { parsePct, parseQty as docQty, parseRupees as docRupees } from "@/lib/invoicing/docs";
import { parseRupees } from "@/lib/money-input";
import { parsePaymentAdviceFormData } from "@/lib/payadv/validation/form-data";
import { parseRefundEditableFields } from "@/lib/payadv/refund/form-data";
import { cleanVendorInput } from "@/lib/purchase/vendors";

vi.mock("server-only", () => ({}));

// Issue #118: "0x10" is not 16 and "1e1" is not 10, in any money, percentage or quantity box. Every figure here is made up.
const BAD = ["0x10", "1e1", "1E3", "+5", "9,5"];
const readers: [string, (t: string) => unknown][] = [
  ["money (halls, meals, events)", parseRupees],
  ["electricity rate", parseUnitRate],
  ["meter reading", parseReading],
  ["order and invoice quantity", docQty],
  ["order and invoice rate", docRupees],
  ["order and invoice percentage", parsePct],
  ["stock quantity", invQty],
  ["stock rate", invRate],
];

describe("every number reader refuses text that is not a plain number", () => {
  it.each(readers)("%s", (_name, read) => {
    // some readers answer null, others refuse with a plain sentence
    const refused = (t: string) => {
      try {
        return read(t) == null;
      } catch {
        return true;
      }
    };
    for (const t of BAD) expect(refused(t), t).toBe(true);
    expect(refused("12")).toBe(false);
  });
  it("the GST rate of an SAC code", () => {
    for (const t of BAD) expect(() => cleanRate(t), t).toThrow();
    expect(cleanRate("18")).toBe("18.00");
    expect(cleanRate("")).toBeNull();
  });
  it("a refund's amounts", () => {
    for (const t of BAD) {
      const f = new FormData();
      f.set("basicAmount", t);
      f.set("gstAmount", t);
      const r = parseRefundEditableFields(f);
      expect([r.basicAmount, r.gstAmount], t).toEqual([NaN, NaN]);
    }
  });
  it("a payment request's amounts go on as the text they are, so an optional one is refused and not dropped", () => {
    for (const t of BAD) {
      const f = new FormData();
      for (const k of ["amount", "basicAmount", "gstAmount"]) f.set(k, t);
      expect(parsePaymentAdviceFormData(f), t).toMatchObject({ amount: t, basicAmount: t, gstAmount: t });
    }
    const ok = new FormData();
    ok.set("amount", "1180.50");
    expect(parsePaymentAdviceFormData(ok)).toMatchObject({ amount: 1180.5, basicAmount: undefined });
  });
  it("a vendor's audit score", () => {
    for (const t of ["0x10", "1e1"]) expect(() => cleanVendorInput({ name: "Demo Vendor", postAuditScore: t } as never), t).toThrow(/score/);
  });
});
