import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cleanRate } from "@/db/invoicing-settings-writer";
import { parseReading, parseUnitRate } from "@/lib/admin/electricity";
import { parseQty as invQty, parseRate as invRate } from "@/lib/inventory/numbers";
import { parsePct, parseQty as docQty, parseRupees as docRupees } from "@/lib/invoicing/docs";
import { parseRupees } from "@/lib/money-input";
import { parsePaymentAdviceFormData } from "@/lib/payadv/validation/form-data";
import { parseRefundEditableFields } from "@/lib/payadv/refund/form-data";
import { cleanVendorInput } from "@/lib/purchase/vendors";
import { cleanAmount } from "@/db/maintenance-amc-writer";
import { parseArea } from "@/lib/admin/rules";
import { parseINR } from "@/lib/approvals/format";
import { rupeesToPaiseStrict } from "@/lib/dashboard/figures";
import { priceFromForm } from "@/lib/events/rules";
import { cleanDefinition, rangeState, readingNumber } from "@/lib/lab/sheet";
import { emergencyLimitFromText } from "@/lib/org/limits";
import { challanInInput, challanOutInput, MATERIAL_NAMES } from "@/lib/projects/material-schemas";
import { parsePlain } from "@/lib/plain-zod";
import { lineProblem } from "@/lib/quotes/lines";
import { quantityProblem, typedNumber, typedSigned } from "@/lib/quotes/strict-number";

vi.mock("server-only", () => ({}));

// Issue #118: "0x10" is not 16 and "1e1" is not 10, in any money, percentage or quantity box. Every figure here is made up.
const BAD = ["0x10", "1e1", "1E3", "0b1", "+5", "9,5", "1,5"];
const readers: [string, (t: string) => unknown][] = [
  ["money (halls, meals, events)", parseRupees],
  ["electricity rate", parseUnitRate],
  ["meter reading", parseReading],
  ["order and invoice quantity", docQty],
  ["order and invoice rate", docRupees],
  ["order and invoice percentage", parsePct],
  ["stock quantity", invQty],
  ["stock rate", invRate],
  ["AMC amount", cleanAmount],
  ["hall area", parseArea],
  ["approval amount", parseINR],
  ["dashboard figure", rupeesToPaiseStrict],
  ["event fee", (t) => priceFromForm("paid", t)],
  ["emergency receipt limit", emergencyLimitFromText],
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
    for (const t of ["0x10", "1e1", "1,5"]) expect(() => cleanVendorInput({ name: "Demo Vendor", postAuditScore: t } as never), t).toThrow(/score/);
  });
});

describe("Pratham's retest of #118 at f3d3b8b", () => {
  it("commas between thousands still work", () => {
    expect([cleanAmount("1,20,000.50"), parseArea("1,250"), parseINR("₹ 12,34,567.00"), rupeesToPaiseStrict("1,000"), priceFromForm("paid", "4,000"), emergencyLimitFromText("5,000")]).toEqual(["120000.50", "1250.00", 123456700, 100000, 4000, 5000]);
    expect(cleanAmount("")).toBeNull();
    expect(parseArea(" ")).toBeNull();
  });
  it("quotation hours and samples are refused in words, never read as another number", () => {
    for (const t of ["1,5", "0x10", "1e1", "-1", "1.5.2", "1.2345"]) expect(quantityProblem(t, "The hours"), t).toMatch(/^The hours must be digits/);
    for (const t of ["1,5", "2.5", "0x10"]) expect(quantityProblem(t, "The number of samples", 0), t).toMatch(/whole number/);
    for (const t of ["", "1", "1.5", "0.125"]) expect(quantityProblem(t, "The hours"), t).toBeNull();
    const line = { testDetails: "Demo test", facility: "Demo chamber", ratePaise: 10000, hours: 2, unitCode: "PER_HOUR_SAMPLES" };
    expect(lineProblem({ ...line, samples: 2.5 } as never)).toMatch(/whole number/);
    expect(lineProblem({ ...line, samples: 3 } as never)).toBeNull();
  });
  it("a challan quantity that is not digits comes back as a sentence", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const day = "2026-12-30";
    for (const t of ["0x10", "9,5", "1e1"]) {
      const quantity = typedNumber(t, 3);
      expect(() => parsePlain(challanOutInput, { projectId: id, vendorId: id, challanDate: day, purpose: "", expectedReturnOn: null, note: "", items: [{ description: "Demo fixture", quantity, unit: "Nos" }] }, MATERIAL_NAMES), t).toThrow(/Item 1.*quantity/);
      expect(() => parsePlain(challanInInput, { outChallanId: id, challanDate: day, note: "", items: [{ outItemId: id, quantity }] }, MATERIAL_NAMES), t).toThrow(/Item 1.*quantity/);
    }
    expect(typedNumber("9.5", 3)).toBe(9.5);
  });
  it("a leave adjustment may be below zero and in halves", () => {
    expect([typedSigned("-2", 1), typedSigned("0.5", 1), typedSigned("3", 1), typedSigned(-1.5, 1)]).toEqual([-2, 0.5, 3, -1.5]);
    for (const t of ["0x10", "1e1", "--2", "- 2", "+2", "1,5", "", "-", null]) expect(typedSigned(t, 1), String(t)).toBeNaN();
    expect(Object.is(typedSigned("-0", 1), 0)).toBe(true);
  });
  it("a lab reading and its limits", () => {
    expect(rangeState("0x10", 10, 20)).toBe("notNumber");
    expect(rangeState("1,5", 10, 20)).toBe("notNumber");
    expect([readingNumber("-12.5"), readingNumber("+3"), readingNumber(".5"), readingNumber("1,250"), readingNumber("1.2E+9")]).toEqual([-12.5, 3, 0.5, 1250, 1.2e9]);
    const def = (min: unknown) => cleanDefinition({ headerFields: [{ label: "Demo reading", type: "number", min }], testFields: [], tables: [] });
    for (const t of ["0x10", "1,5", Number.NaN]) expect(() => def(t), String(t)).toThrow(/Demo reading.*digits/);
    expect(def("-10").headerFields[0].min).toBe(-10);
  });
  it("the boxes themselves neither strip characters nor use Number() on what is typed", () => {
    const src = (p: string) => readFileSync(p, "utf8");
    expect(src("components/quotations/acdri/builder.tsx")).not.toMatch(/e\.target\.value\.replace\(/);
    expect(src("components/quotations/rates-view.tsx")).not.toMatch(/target\.value\.replace\(/);
    expect(src("components/approvals/FormFields.tsx")).not.toMatch(/onChange\(e\.target\.value\.replace\(/);
    expect(src("components/projects/project-material-panel.tsx")).not.toMatch(/replace\(",", "\."\)/);
    expect(src("components/planning/book-time.tsx")).not.toMatch(/Number\(hours\)/);
    expect(src("components/invoicing/invoice-view.tsx")).not.toMatch(/ Number\(creditDays\)/);
    expect(src("components/maintenance/settings-view.tsx")).not.toMatch(/ Number\(v\)/);
  });
});
