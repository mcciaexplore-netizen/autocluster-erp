import { renderToBuffer } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";
import { coverFields, SIGN_LABEL_DEFAULTS, type ReportFormat } from "@/lib/lab/report-format";
import { emptyAnnex1, emptyReportContent, type ObsTable, type ReportEquipment } from "@/lib/lab/types";
import type { ReportView } from "@/lib/lab/views";
import { ReportPdf } from "./lab-report-pdf";
import { readPdf, toUnicodeMaps } from "./pdf-read";

/**
 * The test report PDF is drawn here without a database, from a report made up for the test (Issue #52). Only the parts of the view the PDF
 * reads are filled in. The page count is read from the drawn file: a page of its own for "End of Report" is exactly what this guards against.
 */
const table = (rows: number): ObsTable => ({
  columns: [
    { key: "a", label: "Specimen", unit: "" },
    { key: "b", label: "Thickness", unit: "mm" },
    { key: "c", label: "Result", unit: "MPa" },
  ],
  rows: Array.from({ length: rows }, (_, i) => ({ a: `S${i + 1}`, b: "2.0", c: String(18 + i) })),
});

const machine: ReportEquipment = { facilityId: null, name: "Demo testing machine", machineCode: "DEMO/MC/01", calibrationDueOn: "2027-03-31", details: "50 kN" };

function view(format: ReportFormat, over: { invoiceNos?: string; disclaimer?: string; keepingText?: string; tests?: number; settings?: number; machines?: ReportEquipment[]; sampleAnnexure?: boolean } = {}): ReportView {
  const content = emptyReportContent();
  content.reportDate = "2026-12-21";
  content.customerName = "Demo Customer Pvt Ltd";
  content.customerAddress = "1 Demo Road, Demo City";
  content.sampleDescription = "Demo strip\n25 mm wide\n2 mm thick";
  content.testRequested = "Tensile test, hardness test";
  content.sampleCondition = "Properly packed";
  content.sampleCount = "1 Nos";
  content.tests = Array.from({ length: over.tests ?? 2 }, (_, i) => ({
    name: `Demo test ${i + 1}`,
    method: "DEMO 123:2020",
    date: "2026-12-10",
    equipment: [machine],
    settings: Array.from({ length: over.settings ?? 1 }, (_, k) => ({ parameter: k ? `Setting ${k + 1}` : "Speed of testing", value: "50 mm/min" })),
    table: table(i === 0 ? 6 : 3),
    sheetId: null,
  }));
  if (format === "CONSOLIDATED") {
    content.annex1Included = true;
    content.annex1 = { ...emptyAnnex1(), testName: "Demo test", equipment: over.machines ?? [machine], spec: [{ parameter: "Duration", value: "96 h" }], table: table(3) };
    if (over.sampleAnnexure) content.annexures = [{ kind: "PHOTOS", title: "Test sample photo", included: true, text: "", photos: [] }];
  }
  const layout = {
    format,
    fields: coverFields(format, {}),
    orgName: "Demo Institute",
    isoLine: "ISO DEMO CERTIFIED",
    supportLine: "Supported by a demo body",
    website: "www.demo.example",
    email: "lab@demo.example",
    phoneLines: "Tel: 90001 03333",
    cin: "DEMO-CIN-0001",
    registeredOffice: "1 Demo Road, Demo City",
    disclaimer: over.disclaimer ?? "",
    keepingText: over.keepingText ?? "",
    sampleConditionDefault: "",
    trfDateLabel: "Request dated",
    signLabels: SIGN_LABEL_DEFAULTS[format],
    logoFileId: null,
    sealFileId: null,
  };
  return {
    number: "DEMO/LAB/1226/0001",
    inwardNo: "DEMO/IN/0001",
    invoiceNos: over.invoiceNos ?? "",
    materialIn: "2026-12-05",
    issuedOn: "2026-12-21",
    content,
    layout,
    control: { formNo: "DEMO/F-1", issueNo: null, issueDate: null, amendNo: null, amendDate: null },
    signs: [
      { label: "Tested by", name: "Demo Tester", signature: null, at: null, designation: "Technician" },
      { label: "Checked by", name: "Demo Reviewer", signature: null, at: null, designation: "Sr Technician" },
      { label: "Approved by", name: "Demo Manager", signature: null, at: null, designation: "Sr Manager" },
    ],
    calibrationNote: null,
  } as unknown as ReportView;
}

const pagesOf = (pdf: Uint8Array) => (Buffer.from(pdf).toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;

async function draw(r: ReportView, pages: number): Promise<Uint8Array> {
  return new Uint8Array(await renderToBuffer(ReportPdf({ r, photos: {}, images: { logo: null, seal: null }, pages })));
}

// A paragraph as long as the real disclaimer (about 1,400 characters), made up for the test.
const LONG_DISCLAIMER = Array.from({ length: 12 }, (_, i) => `This is demo sentence number ${i + 1} of a made-up disclaimer that only has to be as long as a real one.`).join(" ");

describe("the test report PDF", () => {
  it("never joins two t's into one (Issue #135)", async () => {
    const r = view("CONSOLIDATED");
    r.content.kindAttention = "Asha Demo, attention battery test";
    expect(await toUnicodeMaps(await draw(r, 2))).not.toContain("<0074 0074>");
  });

  it("says which test is not on the NABL scope and prints no mark; a covered report prints the mark and no sentence; without a scope nothing changes (Module 11)", async () => {
    const mark = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const print = async (format: ReportFormat, nabl: ReportView["nabl"]) => {
      const r = { ...view(format), nabl };
      const pdf = new Uint8Array(await renderToBuffer(ReportPdf({ r, photos: {}, images: { logo: null, seal: null, nabl: mark }, pages: 2 })));
      return { text: JSON.stringify(await readPdf(pdf)).replace(/\s+/g, " "), pictures: (Buffer.from(pdf).toString("latin1").match(/\/Subtype\s*\/Image/g) ?? []).length, pages: pagesOf(pdf) };
    };
    for (const format of ["SAMPLE_WISE", "CONSOLIDATED"] as const) {
      const plain = await print(format, null);
      const outside = await print(format, { covered: false, missing: ["Demo test 2"], certificateNos: [], text: "This test is not covered by the NABL scope." });
      const covered = await print(format, { covered: true, missing: [], certificateNos: ["TC-DEMO-77"], text: "This test is not covered by the NABL scope." });
      expect(plain.text).not.toContain("NABL");
      expect(plain.pictures).toBe(0);
      expect(outside.text).toContain("NABL");
      expect(outside.pictures).toBe(0);
      expect(covered.text).toContain("TC-DEMO-77");
      expect(covered.text).not.toContain("NABL");
      expect(covered.pictures).toBeGreaterThan(0);
      expect([outside.pages, covered.pages]).toEqual([plain.pages, plain.pages]);
    }
  });

  it("a sample-wise report with two tests is two pages: the sign-off and End of Report stay together on the results page", async () => {
    const pdf = await draw(view("SAMPLE_WISE"), 2);
    expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe("%PDF");
    expect(pagesOf(pdf)).toBe(2);
  });

  it("a full-length disclaimer and sample-keeping paragraph (with bold words) still fit on the cover page", async () => {
    const r = view("SAMPLE_WISE", { disclaimer: LONG_DISCLAIMER, keepingText: "Samples are kept for **one month**. Papers are kept for **three years** after the report." });
    expect(pagesOf(await draw(r, 2))).toBe(2);
  });

  it("three tests need a second results page, and the sign-off with End of Report moves there together (never End of Report alone)", async () => {
    const pdf = await draw(view("SAMPLE_WISE", { tests: 3 }), 3);
    expect(pagesOf(pdf)).toBe(3);
  });

  it("every page of both formats says Page x of N at the foot, with the real page count", async () => {
    for (const [format, over] of [["SAMPLE_WISE", { tests: 3 }], ["CONSOLIDATED", { sampleAnnexure: true }]] as const) {
      const pdf = await draw(view(format, over), 0);
      const read = await readPdf(pdf);
      expect(read.pages, format).toBeGreaterThanOrEqual(2);
      for (let p = 1; p <= read.pages; p++) {
        const foot = read.runs.filter((x) => x.page === p - 1 && /^Page \d+ of \d+$/.test(x.text.trim()));
        expect(foot.map((x) => x.text.trim()), `${format} page ${p}`).toEqual([`Page ${p} of ${read.pages}`]);
      }
    }
  }, 60_000);

  it("a Consolidated report prints Tested By, Reviewed By and Checked & Approved By side by side with their people; a sample-wise report keeps its two blocks (#106)", async () => {
    const find = (runs: { text: string; x: number; page: number }[], text: string) => runs.filter((r) => r.text.trim() === text);
    const cons = (await readPdf(await draw(view("CONSOLIDATED"), 0))).runs;
    const at = (t: string) => find(cons, t).at(-1);
    const [tested, reviewed, approved] = [at("Tested By"), at("Reviewed By"), at("Checked & Approved By")];
    expect(tested && reviewed && approved).toBeTruthy();
    expect(tested!.x).toBeLessThan(reviewed!.x);
    expect(reviewed!.x).toBeLessThan(approved!.x);
    // Each name stands under its own label (the made-up tester, reviewer and approver of view()).
    expect(Math.abs(at("Demo Reviewer")!.x - reviewed!.x)).toBeLessThan(2);
    expect(Math.abs(at("Demo Tester")!.x - tested!.x)).toBeLessThan(2);
    expect(Math.abs(at("Demo Manager")!.x - approved!.x)).toBeLessThan(2);
    const sample = (await readPdf(await draw(view("SAMPLE_WISE"), 2))).runs;
    expect(find(sample, "Reviewed By:").length).toBe(1);
    expect(find(sample, "Reviewed By").length).toBe(0);
    expect(find(sample, "Demo Tester").length).toBe(0); // the tester is not printed on a sample-wise report
  }, 60_000);

  it("the Invoice No. line prints the tax invoices raised for the job, comma-separated, and a dash until there is one (both formats)", async () => {
    for (const format of ["SAMPLE_WISE", "CONSOLIDATED"] as const) {
      const cover = async (invoiceNos: string) => (await readPdf(await draw(view(format, { invoiceNos }), 0))).runs.filter((x) => x.page === 0).map((x) => x.text.trim());
      expect(await cover("DEMO/INV/0001, DEMO/INV/0002"), format).toContain("DEMO/INV/0001, DEMO/INV/0002");
      const none = await cover("");
      const at = none.findIndex((t) => /Invoice No\.?$/.test(t));
      expect(at, `${format}: the label is there`).toBeGreaterThanOrEqual(0);
      expect(none[at + 1], `${format}: the value`).toBe("-");
    }
  }, 60_000);

  it("the logo is drawn at the top left of the first page of both formats when there is one, and nothing is drawn when there is none", async () => {
    // A 1 x 1 picture made up for the test: no real image is kept in the repository.
    const dot = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const images = (n: string) => (Buffer.from(n).toString("latin1").match(/\/Subtype\s*\/Image/g) ?? []).length;
    for (const format of ["SAMPLE_WISE", "CONSOLIDATED"] as const) {
      const without = new Uint8Array(await renderToBuffer(ReportPdf({ r: view(format), photos: {}, images: { logo: null, seal: null }, pages: 2 })));
      const withLogo = new Uint8Array(await renderToBuffer(ReportPdf({ r: view(format), photos: {}, images: { logo: dot, seal: null }, pages: 2 })));
      expect(images(Buffer.from(without).toString("latin1")), `${format} without a logo`).toBe(0);
      expect(images(Buffer.from(withLogo).toString("latin1")), `${format} with a logo`).toBeGreaterThan(0);
    }
  }, 60_000);

  it("the Document No. line is printed only when the format's form number is set", async () => {
    for (const format of ["SAMPLE_WISE", "CONSOLIDATED"] as const) {
      const withNo = view(format);
      const without = { ...view(format), control: { formNo: null, issueNo: null, issueDate: null, amendNo: null, amendDate: null } } as ReportView;
      const docNo = async (r: ReportView) => (await readPdf(await draw(r, 0))).runs.filter((x) => x.text.includes("Document No."));
      expect((await docNo(withNo)).length, `${format} with a number`).toBeGreaterThan(0);
      expect(await docNo(without), `${format} without a number`).toEqual([]);
    }
  }, 60_000);

  it("the consolidated report draws its first page and its annexure", async () => {
    const pdf = await draw(view("CONSOLIDATED"), 2);
    expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe("%PDF");
    expect(pagesOf(pdf)).toBeGreaterThanOrEqual(2);
  });

  it("a test box with no setting, one setting or three settings (so a lone pair in the last grid row) still draws its two pages", async () => {
    for (const settings of [0, 1, 3]) {
      expect(pagesOf(await draw(view("SAMPLE_WISE", { settings }), 2))).toBe(2);
    }
  });

  it("Annexure 1 draws with no machine, one machine and five machines in columns, and the sample photo annexure gets its own page", async () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...machine, name: `Demo machine ${i + 1}`, machineCode: `DEMO/MC/0${i + 1}` }));
    for (const machines of [[], [machine], many]) {
      const pdf = await draw(view("CONSOLIDATED", { machines, sampleAnnexure: true }), 3);
      expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe("%PDF");
      expect(pagesOf(pdf)).toBe(3);
    }
  });
});

describe("a report that is not issued (Preview, Print and PDF of a draft)", () => {
  const texts = async (r: ReportView) => (await readPdf(await draw(r, 0))).runs.filter((x) => x.text.trim() !== "Not issued").map((x) => x.text.trim()).filter(Boolean);
  const marks = (read: Awaited<ReturnType<typeof readPdf>>, page: number) => read.runs.filter((x) => x.page === page && x.text.trim() === "Not issued");

  it("carries a 'Not issued' mark on every page when the version is not issued, and on no page when it is", async () => {
    for (const [format, over] of [["SAMPLE_WISE", { tests: 3 }], ["CONSOLIDATED", { sampleAnnexure: true }]] as const) {
      const draft = await readPdf(await draw({ ...view(format, over), notIssued: true } as ReportView, 0));
      expect(draft.pages, format).toBeGreaterThanOrEqual(2);
      for (let p = 0; p < draft.pages; p++) expect(marks(draft, p), `${format} page ${p + 1}`).toHaveLength(1);
      const issued = await readPdf(await draw({ ...view(format, over), notIssued: false } as ReportView, 0));
      expect(issued.runs.filter((x) => /not issued/i.test(x.text)), format).toEqual([]);
      // The mark is only laid over the page: the number of pages is the same, and so is every word of the report.
      expect(issued.pages, format).toBe(draft.pages);
      expect(await texts({ ...view(format, over), notIssued: true } as ReportView), format).toEqual(await texts({ ...view(format, over), notIssued: false } as ReportView));
    }
  }, 120_000);

  it("a view that says nothing about it (an issued report) has no mark", async () => {
    expect((await readPdf(await draw(view("SAMPLE_WISE"), 2))).runs.filter((x) => /not issued/i.test(x.text))).toEqual([]);
  });
});

describe("a word longer than its column (as on the invoice, issue #68)", () => {
  // 114 characters with no space: wider than the cover table's value column (about 317 points at 9 pt), so it has to be cut.
  const LONG = "ACDRI-PN-0000123456789-REVISION-B-SERIAL-9876543210ABCDEF-ACDRI-PN-0000123456789-REVISION-B-SERIAL-9876543210ABCDEF";
  const PAGE_W = 595.28 - 72;
  const BOX_W = PAGE_W - 1.6;
  const pieces = (read: Awaited<ReturnType<typeof readPdf>>, page = 0) => read.runs.filter((x) => x.page === page && x.text.trim().length > 2 && LONG.includes(x.text.replace(/\s+/g, "")));
  const joined = (list: { text: string }[]) => list.map((x) => x.text).join("").replace(/\s+/g, "");

  it("the cover table's value stays inside its column, and every character is printed once, in order", async () => {
    const r = view("SAMPLE_WISE");
    r.content.customerName = `Demo ${LONG}`;
    const read = await readPdf(await draw(r, 2));
    const list = pieces(read);
    const left = 36 + 0.8 + 0.38 * BOX_W;
    const right = 36 + 0.8 + BOX_W;
    expect(list.length).toBeGreaterThan(1);
    for (const x of list) {
      expect(x.x).toBeGreaterThanOrEqual(left - 1);
      expect(x.x + x.w).toBeLessThanOrEqual(right);
    }
    expect(joined(list)).toBe(LONG);
  }, 60_000);

  it("a cell of the observation table stays inside its own column and does not run into the next one", async () => {
    const r = view("SAMPLE_WISE");
    r.content.tests[0].table.rows[0].a = LONG;
    const read = await readPdf(await draw(r, 2));
    const list = pieces(read, 1);
    const next = read.runs.find((x) => x.page === 1 && x.text.trim() === "Thickness");
    expect(list.length).toBeGreaterThan(1);
    expect(next).toBeTruthy();
    for (const x of list) expect(x.x + x.w).toBeLessThanOrEqual(next!.x); // the next column's heading starts where this column ends (its padding is inside)
    // Every piece of the cell, a lone hyphen included, found by where it is drawn: the word again, nothing added or lost.
    const [top, bottom, left] = [Math.min(...list.map((x) => x.y)) - 1, Math.max(...list.map((x) => x.y)) + 1, Math.min(...list.map((x) => x.x)) - 6];
    const cell = read.runs.filter((x) => x.page === 1 && x.y >= top && x.y <= bottom && x.x >= left && x.x < next!.x);
    expect(joined(cell)).toBe(LONG);
    // The numbers beside it are where they always are, printed once each.
    expect(read.runs.filter((x) => x.page === 1 && x.text.trim() === "18")).toHaveLength(2); // the first row of each of the two tests
  }, 60_000);

  it("a test-box value, an equipment cell and a specification value of a Consolidated report stay inside the page's table", async () => {
    const r = view("CONSOLIDATED", { sampleAnnexure: true });
    r.content.annex1.spec = [{ parameter: "Duration", value: LONG }];
    r.content.annex1.equipment = [{ ...machine, name: LONG }];
    const read = await readPdf(await draw(r, 0));
    const right = 36 + 0.8 + BOX_W;
    // Nothing in the tables (below the page's heading, above the foot) runs past the table's right edge.
    for (const x of read.runs.filter((y) => y.page === 1 && y.y > 150 && y.y < 700)) expect(x.x + x.w, x.text).toBeLessThanOrEqual(right);
    // The equipment name (its cell starts after 35% of the table) and the specification value (after 45%) each print whole, over several lines.
    const cellAt = (leftEdge: number) => read.runs.filter((x) => x.page === 1 && Math.abs(x.x - leftEdge) < 1.5 && /[A-Z0-9-]/.test(x.text));
    const equipment = cellAt(36 + 0.8 + 0.35 * BOX_W + 3.5);
    const spec = cellAt(36 + 0.8 + 0.45 * BOX_W + 3.5);
    expect(equipment.length).toBeGreaterThan(1);
    expect(joined(equipment)).toContain(LONG);
    expect(joined(spec)).toBe(LONG);
  }, 60_000);

  it("the header lines (organisation, support line, web and email line, ISO line, Document No.) stay inside their columns, every character printed once", async () => {
    const orgLeft = 36 + 86 + 10;
    const orgRight = 36 + PAGE_W - 86 - 10;
    // Every other header line is left empty, so what is read back in the header is the one long word, a lone hyphen included.
    const run = async (patch: (r: ReportView) => void, word = LONG) => {
      const r = view("SAMPLE_WISE");
      Object.assign(r.layout, { orgName: "", supportLine: "", website: "", email: "", isoLine: "" });
      Object.assign(r.control, { formNo: null });
      patch(r);
      const read = await readPdf(await draw(r, 2));
      // The header is what is above the title.
      const title = read.runs.find((x) => x.page === 0 && x.text.trim() === "TEST REPORT");
      expect(title).toBeTruthy();
      return read.runs.filter((x) => x.page === 0 && x.y < title!.y - 1 && word.includes(x.text.trim()));
    };
    for (const [name, patch] of [
      ["organisation name", (r: ReportView) => void (r.layout.orgName = LONG)],
      ["support line", (r: ReportView) => void (r.layout.supportLine = LONG)],
      ["web and email line", (r: ReportView) => void (r.layout.website = LONG)],
    ] as const) {
      const list = await run(patch);
      expect(list.length, name).toBeGreaterThan(1);
      for (const x of list) {
        expect(x.x, name).toBeGreaterThanOrEqual(orgLeft - 1);
        expect(x.x + x.w, name).toBeLessThanOrEqual(orgRight + 1);
      }
      expect(joined(list), name).toBe(LONG);
    }
    // The Document No. line is right-aligned across the page: it wraps inside the margins.
    // (Two long words in a row: one alone fits on the line, which is wide.)
    const DOC = `${LONG}-${LONG}`;
    const doc = await run((r) => void (r.control.formNo = DOC), DOC);
    expect(doc.length).toBeGreaterThan(1);
    for (const x of doc) {
      expect(x.x).toBeGreaterThanOrEqual(36 - 1);
      expect(x.x + x.w).toBeLessThanOrEqual(36 + PAGE_W + 1);
    }
    expect(joined(doc)).toBe(DOC);
    // The ISO line sits under the logo, in a column of 86 points.
    const iso = await run((r) => void (r.layout.isoLine = LONG));
    expect(iso.length).toBeGreaterThan(1);
    for (const x of iso) expect(x.x + x.w).toBeLessThanOrEqual(36 + 86 + 1);
    expect(joined(iso)).toBe(LONG);
  }, 120_000);

  it("a name or a designation on a signature line stays inside its block, and is printed once", async () => {
    // Sample-wise prints two blocks of 44% of the page, Consolidated three of 31%.
    for (const [format, share] of [["SAMPLE_WISE", 0.44], ["CONSOLIDATED", 0.31]] as const) {
      for (const field of ["name", "designation"] as const) {
        const r = view(format);
        for (const sign of r.signs) sign[field] = LONG;
        const read = await readPdf(await draw(r, 2));
        // The sign-off is between its first label and the foot ("Page x of N") of the page it is on.
        const top = read.runs.find((x) => /^(Reviewed By:|Tested By)$/.test(x.text.trim()));
        const last = top?.page ?? 0;
        const foot = read.runs.find((x) => x.page === last && /^Page \d+ of \d+$/.test(x.text.trim()));
        expect(top && foot, `${format} sign-off found`).toBeTruthy();
        const list = read.runs.filter((x) => x.page === last && x.y >= top!.y - 1 && x.y < foot!.y - 1 && LONG.includes(x.text.trim()));
        const label = `${format} ${field}`;
        expect(list.length, label).toBeGreaterThan(1);
        for (const x of list) {
          expect(x.w, label).toBeLessThanOrEqual(share * PAGE_W + 1);
          expect(x.x + x.w, label).toBeLessThanOrEqual(36 + PAGE_W + 1);
        }
        // The word is printed whole each time it is printed: nothing is added or lost.
        const all = joined(list);
        expect(all.length % LONG.length, label).toBe(0);
        expect(all.split(LONG).join(""), label).toBe("");
      }
    }
  }, 120_000);

  it("a test box of a Sample-wise report: a long test name and a long setting value stay inside the box", async () => {
    const r = view("SAMPLE_WISE");
    r.content.tests[0].name = LONG;
    r.content.tests[0].settings = [{ parameter: "Speed of testing", value: LONG }];
    const read = await readPdf(await draw(r, 2));
    const right = 36 + 0.8 + BOX_W;
    const list = read.runs.filter((x) => x.text.trim().length > 2 && LONG.includes(x.text.replace(/\s+/g, "")));
    expect(list.length).toBeGreaterThan(3);
    for (const x of list) expect(x.x + x.w).toBeLessThanOrEqual(right);
    // The name and the value are each printed whole: the word twice in all.
    expect(joined(list)).toBe(LONG + LONG);
  }, 120_000);

  it("leaves ordinary text alone: words wrap at spaces as before, and a long but normal part number stays in one piece", async () => {
    const r = view("SAMPLE_WISE");
    r.content.customerName = "Demo Customer with a long name Pvt Ltd, ref ABC-1234567";
    const read = await readPdf(await draw(r, 2));
    expect(read.runs.some((x) => x.text.includes("ABC-1234567"))).toBe(true);
    expect(pagesOf(await draw(r, 2))).toBe(2);
  }, 60_000);
});
