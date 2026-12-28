import { renderToBuffer } from "@react-pdf/renderer";
import { PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { QuoteContent } from "@/db/schema";
import { buildSheet, type SheetOrg } from "@/lib/quotes/sheet";
import { AcdriQuotationPdf } from "./acdri-quotation-pdf";
import { readPdf } from "./pdf-read";

/**
 * ACDRI's quotation PDF is drawn without a database from a quotation made up for the test (Issues #113, #114 and #111): the column headings
 * follow the lines' units, a mixed quotation says each line's unit under its figures, and the sheet says which list rate was used.
 */
const org: SheetOrg = { isoLine: "ISO line", orgName: "Demo Institute", letterhead: "Letterhead", website: "www.example.org", registeredOffice: "1 Demo Road", cin: "U00000XX0000XXX000000", chequePayee: "Demo Institute" } as SheetOrg;

const base = (lines: QuoteContent["lines"], over: Partial<QuoteContent> = {}): QuoteContent => ({
  deptCode: "ENV",
  subject: "Demo test",
  quoteDate: "2026-12-19",
  validUntil: "2027-01-18",
  sacCode: "998346",
  leadTimeDays: 12,
  taxRate: "18",
  taxMode: "CGST_SGST",
  company: { name: "Demo Works Pvt Ltd", addressLines: ["Plot 5, Demo Estate"], gstin: null, city: "Pune", pincode: "411001" },
  contactId: null,
  kindAttention: "Demo Contact",
  contactDetails: "",
  contactEmail: "",
  refEmailSubject: "",
  refEmailDate: null,
  lines,
  discountKinds: [],
  discountPct: 0,
  specialDiscountPct: null,
  paymentTermId: null,
  paymentTermsText: "30 days",
  terms: "1) Demo terms.",
  termsOverridden: false,
  ...over,
});
const line = (over: Partial<QuoteContent["lines"][number]>): QuoteContent["lines"][number] => ({ testDetails: "Demo test", facility: "Demo facility", ratePaise: 10_000, hours: 2, authorisedRatePaise: null, rateSource: "TYPED", ...over });

const texts = async (c: QuoteContent) => {
  const sheet = buildSheet({ content: c, quoteNo: "DEMO/ENV/1226/001", revLabel: "", org, signs: [], discountLabels: {} });
  const pdf = new Uint8Array(await renderToBuffer(AcdriQuotationPdf({ sheet })));
  // The drawn pieces joined into one line of words: a long heading or tag wraps inside its column and comes out as several pieces.
  return (await readPdf(pdf)).runs.map((r) => r.text.trim()).filter(Boolean).join(" ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s+/g, " ");
};
const has = (t: string, words: string) => new RegExp(`(^| )${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`).test(t);

/** Every font's ToUnicode map in the file, as text. A glyph that stands for two letters is written `<0074 0074>` (a joined "tt"). */
async function toUnicodeMaps(pdf: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdf);
  let out = "";
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    try {
      const text = Buffer.from(decodePDFRawStream(obj).decode()).toString("latin1");
      if (text.includes("beginbfchar") || text.includes("beginbfrange")) out += text + "\n";
    } catch {
      /* not a stream we can read: not a font map */
    }
  }
  return out;
}

describe("ACDRI's quotation PDF", () => {
  it("draws 'attention' with two separate t's, never the font's joined tt (it read as 'Kind atention')", async () => {
    const sheet = buildSheet({ content: base([line({})]), quoteNo: "DEMO/ENV/1226/001", revLabel: "", org, signs: [], discountLabels: {} });
    const pdf = new Uint8Array(await renderToBuffer(AcdriQuotationPdf({ sheet })));
    const text = (await readPdf(pdf)).runs.map((r) => r.text.trim()).join(" ");
    expect(text).toContain("Kind attention");
    const maps = await toUnicodeMaps(pdf);
    expect(maps).toContain("<0074>"); // the single t is there
    expect(maps).not.toContain("<0074 0074>"); // the joined tt is not
  });

  it("a quotation of one unit heads its columns with it; per hour (and an older quotation with no unit) reads as it always did", async () => {
    const hours = await texts(base([line({}), line({ unitCode: "PER_HOUR" })]));
    expect(has(hours, "Rate per hour")).toBe(true);
    expect(has(hours, "Number of hours")).toBe(true);
    const samples = await texts(base([line({ unitCode: "PER_SAMPLE", hours: 6 })]));
    expect(has(samples, "Rate per sample")).toBe(true);
    expect(has(samples, "Number of samples")).toBe(true);
    expect(has(samples, "Rate per hour")).toBe(false);
  });

  it("a quotation that mixes units heads them 'Rate' and 'Quantity' and says each line's unit under its figures", async () => {
    const t = await texts(base([line({ unitCode: "PER_SAMPLE", hours: 6 }), line({ unitCode: "PER_KG", hours: 2.5 }), line({ unitCode: "PER_HOUR", hours: 8 })]));
    expect(has(t, "Rate")).toBe(true);
    expect(has(t, "Quantity")).toBe(true);
    for (const w of ["per sample", "samples", "per kg", "kg", "per hour", "hours"]) expect(has(t, w), w).toBe(true);
    expect(has(t, "Rate per hour")).toBe(false);
  });

  it("the sheet says which list rate was used, and marks a special or customer rate", async () => {
    const msme = await texts(base([line({ rateSource: "LIST", authorisedRatePaise: 10_000 })], { rateKind: "MSME" }));
    expect(has(msme, "Facility list rates used: MSME rate.")).toBe(true);
    const oem = await texts(base([line({ rateSource: "LIST", authorisedRatePaise: 10_000 })], { rateKind: "OEM" }));
    expect(has(oem, "Facility list rates used: OEM rate.")).toBe(true);
    const older = await texts(base([line({})]));
    expect(older.includes("Facility list rates used")).toBe(false);
    const special = await texts(base([line({ rateSource: "SPECIAL" }), line({ rateSource: "CARD" })]));
    expect(has(special, "(special rate)")).toBe(true);
    expect(has(special, "(customer rate card)")).toBe(true);
  });
});
