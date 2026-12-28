import { describe, expect, it } from "vitest";
import type { QuoteContent } from "@/db/schema";
import { buildSheet, MIN_SHEET_LINES, type SheetOrg } from "./sheet";

const org: SheetOrg = { isoLine: "ISO line", orgName: "Test Institute", letterhead: "Letterhead", website: "www.example.org", registeredOffice: "1 Demo Road", cin: "U00000XX0000XXX000000", chequePayee: "Test Institute" };

const content = (over: Partial<QuoteContent> = {}): QuoteContent => ({
  deptCode: "ENV",
  subject: "Quotation for salt spray testing",
  quoteDate: "2026-12-19",
  validUntil: "2027-01-18",
  sacCode: "998346",
  leadTimeDays: 12,
  taxRate: "18",
  company: { name: "Demo Auto Lights Pvt Ltd", addressLines: ["Plot 5, Demo Estate"], gstin: "27AAAAA0000A1Z5", city: "Pune", pincode: "411001" },
  contactId: null,
  kindAttention: "Asha Demo",
  contactDetails: "9000000001",
  contactEmail: "asha@demolights.example",
  refEmailSubject: "Enquiry for salt spray",
  refEmailDate: "2026-12-10",
  lines: [{ testDetails: "Salt spray, 96 hours", facility: "Salt spray chamber", ratePaise: 45_000, hours: 96, authorisedRatePaise: null, rateSource: "TYPED" }],
  discountKinds: ["MCCIA"],
  discountPct: 10,
  specialDiscountPct: null,
  paymentTermId: null,
  paymentTermsText: "30 days",
  terms: "1) Lead time: 12 days.\n\n2) Tax at 18% extra.\n",
  termsOverridden: false,
  ...over,
});

const signs = [{ label: "Created by", name: "A Person", signature: null }];

describe("the unit word under a quantity (Issue #117)", () => {
  it("reads singular for a quantity of 1 on the sheet, and plural for the others", () => {
    const line = (hours: number, unitCode: string) => ({ testDetails: "T", facility: "F", ratePaise: 1_000, hours, unitCode, authorisedRatePaise: null, rateSource: "TYPED" });
    const s = buildSheet({ content: content({ lines: [line(1, "FULL_CHAMBER"), line(2, "FULL_CHAMBER"), line(1, "PER_HOUR"), line(8, "PER_HOUR")] }), quoteNo: "Q/1", revLabel: "", org, signs, discountLabels: {} });
    expect(s.lines.slice(0, 4).map((l) => [l.hours, l.qtyUnit])).toEqual([[1, "chamber"], [2, "chambers"], [1, "hour"], [8, "hours"]]);
  });
});

describe("the quotation sheet model (what the screen, the print page and the PDF all draw)", () => {
  const sheet = buildSheet({ content: content(), quoteNo: "ACDRI/ENV/1226/111", revLabel: "R1", org, signs, discountLabels: { MCCIA: "MCCIA member" } });

  it("shows the number with its revision, the date and the customer as saved", () => {
    expect(sheet.refNo).toBe("ACDRI/ENV/1226/111 R1");
    expect(sheet.date).toBe("2026-12-19");
    expect(sheet.to.name).toBe("Demo Auto Lights Pvt Ltd");
    expect(sheet.to.addressLines).toEqual(["Plot 5, Demo Estate", "Pune 411001"]);
    expect(sheet.to.gstin).toBe("27AAAAA0000A1Z5");
    expect(sheet.refEmail).toBe("Enquiry for salt spray dated 2026-12-10");
  });

  it("the original has no revision text, and the header and footer come only from Settings", () => {
    const first = buildSheet({ content: content(), quoteNo: "ACDRI/ENV/1226/111", revLabel: "", org, signs, discountLabels: {} });
    expect(first.refNo).toBe("ACDRI/ENV/1226/111");
    expect(first.org).toBe(org);
  });

  it("always has at least five numbered lines; the empty ones carry no money", () => {
    expect(sheet.lines).toHaveLength(MIN_SHEET_LINES);
    expect(sheet.lines.map((l) => l.sr)).toEqual([1, 2, 3, 4, 5]);
    expect(sheet.lines[0]).toMatchObject({ valuePaise: 4_320_000, hours: 96, ratePaise: 45_000 });
    expect(sheet.lines[1]).toMatchObject({ testDetails: "", ratePaise: null, hours: null, valuePaise: null });
    const six = buildSheet({ content: content({ lines: Array.from({ length: 7 }, (_, i) => ({ testDetails: `T${i}`, facility: "F", ratePaise: 100, hours: 1, authorisedRatePaise: null, rateSource: "TYPED" })) }), quoteNo: "X", revLabel: "", org, signs, discountLabels: {} });
    expect(six.lines).toHaveLength(7);
  });

  it("totals use the saved discount and tax: 10% off, then 18% tax", () => {
    expect(sheet.totals.subtotalPaise).toBe(4_320_000);
    expect(sheet.totals.discountPaise).toBe(432_000);
    expect(sheet.totals.taxPaise).toBe(699_840);
    expect(sheet.totals.totalPaise).toBe(4_587_840);
    expect(sheet.discounts).toEqual([{ label: "MCCIA member", pct: 0 }]);
  });

  it("no tax rate saved means no tax is added", () => {
    const s = buildSheet({ content: content({ taxRate: null }), quoteNo: "X", revLabel: "", org, signs, discountLabels: {} });
    expect(s.taxRate).toBeNull();
    expect(s.totals.taxPaise).toBe(0);
  });

  it("the tax rows follow how the tax was split when it was saved (Issue #100); an older quotation keeps its single row", () => {
    const labels = (c: Partial<QuoteContent>) => buildSheet({ content: content(c), quoteNo: "X", revLabel: "", org, signs, discountLabels: {} }).taxLines.map((t) => `${t.label}: ${t.paise}`);
    expect(labels({ taxMode: "CGST_SGST" })).toEqual(["CGST @ 9%: 349920", "SGST @ 9%: 349920"]);
    expect(labels({ taxMode: "IGST" })).toEqual(["IGST @ 18%: 699840"]);
    expect(labels({})).toEqual(["Tax at 18%: 699840"]);
    expect(labels({ taxRate: null })).toEqual([]);
  });

  it("the terms are one line each, with blank lines dropped", () => {
    expect(sheet.terms).toEqual(["1) Lead time: 12 days.", "2) Tax at 18% extra."]);
  });

  it("keeps the sign-off lines it is given", () => {
    expect(sheet.signs).toEqual(signs);
  });
});
