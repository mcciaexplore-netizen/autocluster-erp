import { describe, expect, it } from "vitest";
import { missingForReview } from "./content";
import { annexureList, checklistOf, reportPageCount } from "./report";
import {
  choosableFields,
  cleanFieldChoices,
  coverFields,
  coverLabel,
  COVER_KEYS,
  DEFAULT_FORMAT,
  dotDate,
  formFields,
  isFieldOn,
  isFixedField,
  annexureHeading,
  asLayoutChoice,
  boldParts,
  equipmentRows,
  keepingText,
  minimalChoices,
  reportFormatFor,
  REPORT_FORMATS,
  SIGN_LABEL_DEFAULTS,
  SIGN_LINE_INDEX,
  SIGN_MIDDLE,
  signBlocks,
  testBoxGrid,
  type CoverKey,
} from "./report-format";
import { emptyReportContent, emptyReportTest, normaliseReportContent, type OtherAnnex, type ReportContent } from "./types";

const content = (patch: Partial<ReportContent> = {}): ReportContent => ({ ...emptyReportContent(), ...patch });

describe("the two layouts of a test report (Issue #52)", () => {
  it("a department nobody set up prints the consolidated layout", () => {
    expect(DEFAULT_FORMAT).toBe("CONSOLIDATED");
    expect(REPORT_FORMATS).toEqual(["SAMPLE_WISE", "CONSOLIDATED"]);
  });

  it("the sample-wise cover has the 14 rows of the form, numbered in its order", () => {
    const rows = coverFields("SAMPLE_WISE", {});
    expect(rows).toHaveLength(14);
    expect(rows.map((k) => coverLabel(k, "SAMPLE_WISE"))).toEqual([
      "Test Report No.",
      "Date of Report",
      "Invoice No.",
      "Customer's Name",
      "Customer's Address",
      "Customer's request ref. & date",
      "Kind Attention",
      "Sample Received on Date",
      "Sample Description",
      "Test Requested",
      "Sample Pre - Conditioning",
      "Environmental Condition",
      "Number of samples",
      "Number of pages",
    ]);
  });

  it("the consolidated first page has the 14 fields of the sheet, the date at the top right, and no Test Requested", () => {
    const rows = coverFields("CONSOLIDATED", {});
    expect(rows).toHaveLength(14);
    expect(rows.map((k) => coverLabel(k, "CONSOLIDATED"))).toEqual([
      "Test Report No",
      "ULR No",
      "Inward No",
      "Invoice No",
      "Customer Name",
      "Customer Address",
      "Kind Attention",
      "Customer Request ref. & Date",
      "Environmental Condition",
      "Test Name",
      "Test Standard",
      "Number of Test Samples",
      "Number of Test Report pages",
      "Test Conclusion",
    ]);
    expect(rows).not.toContain("testRequested");
    expect(rows).not.toContain("reportDate");
  });

  it("a department can switch a field off, or an optional one on (Test Requested on the consolidated form), and the rows are renumbered", () => {
    expect(coverFields("SAMPLE_WISE", { kindAttention: false })).toHaveLength(13);
    expect(coverFields("SAMPLE_WISE", { kindAttention: false })).not.toContain("kindAttention");
    const on = coverFields("CONSOLIDATED", { testRequested: true });
    expect(on).toHaveLength(15);
    expect(on.indexOf("testRequested")).toBe(on.indexOf("envCondition") + 1);
    expect(isFieldOn("testRequested", "CONSOLIDATED", {})).toBe(false);
    expect(isFieldOn("testRequested", "SAMPLE_WISE", {})).toBe(true);
  });

  it("the consolidated FORM has a date box right after the report number, though the printed rows have none; the sample-wise form is as it was (Issue #116)", () => {
    const printed = coverFields("CONSOLIDATED", {});
    expect(printed).not.toContain("reportDate");
    const form = formFields(printed);
    expect(form.indexOf("reportDate")).toBe(form.indexOf("reportNo") + 1);
    expect(form.filter((k) => k !== "reportDate")).toEqual(printed); // nothing else moves: the printed rows keep their order and numbers
    expect(formFields(coverFields("SAMPLE_WISE", {}))).toEqual(coverFields("SAMPLE_WISE", {})); // its date is already a row
    expect(formFields(coverFields("SAMPLE_WISE", {})).filter((k) => k === "reportDate")).toHaveLength(1);
  });

  it("everything 'send for review' asks for is on the form, for both layouts and whichever optional fields a department switches on or off (Issue #116)", () => {
    // The words missingForReview uses, and the field each one is about.
    const FIELD_OF: Record<string, CoverKey> = { "the report date": "reportDate", "the customer name": "customerName", "the test requested": "testRequested", "the test name": "testName", "the test conclusion": "conclusion" };
    for (const format of REPORT_FORMATS) {
      const optional = choosableFields(format);
      for (let mask = 0; mask < 1 << Math.min(optional.length, 8); mask++) {
        const choices = Object.fromEntries(optional.slice(0, 8).map((k, i) => [k, !!(mask & (1 << i))]));
        const onForm = formFields(coverFields(format, choices));
        // A new report has none of them filled in, so everything that can be asked for is asked for.
        const asked = missingForReview(content(), format, choices);
        for (const what of asked) {
          expect(FIELD_OF[what], `${what} is not a known question`).toBeTruthy();
          expect(onForm, `${format}: ${what} is asked for but the form has no box for it`).toContain(FIELD_OF[what]);
        }
      }
    }
  });

  it("the number, date, customer and page count cannot be switched off, and unknown keys are never kept", () => {
    for (const k of ["reportNo", "reportDate", "customerName", "customerAddress", "pageCount"]) expect(isFixedField(k)).toBe(true);
    expect(coverFields("SAMPLE_WISE", { reportNo: false, customerName: false, pageCount: false })).toEqual(expect.arrayContaining(["reportNo", "customerName", "pageCount"]));
    expect(cleanFieldChoices({ reportNo: false, nonsense: true, kindAttention: "no", envCondition: false })).toEqual({ envCondition: false });
    expect(cleanFieldChoices(null)).toEqual({});
    expect(choosableFields("SAMPLE_WISE").every((k) => !isFixedField(k))).toBe(true);
    // Every field has a label in both layouts.
    for (const k of COVER_KEYS) for (const f of REPORT_FORMATS) expect(coverLabel(k, f), `${k} ${f}`).toBeTruthy();
  });

  it("only a choice that differs from the layout's own is kept", () => {
    expect(minimalChoices("SAMPLE_WISE", { preConditioning: true, kindAttention: false, ulrNo: true })).toEqual({ kindAttention: false, ulrNo: true });
    expect(minimalChoices("CONSOLIDATED", { preConditioning: true, kindAttention: false })).toEqual({ preConditioning: true, kindAttention: false });
  });

  it("dates print as dd.mm.yyyy, and nothing when there is no date", () => {
    expect(dotDate("2026-12-21")).toBe("21.12.2026");
    expect(dotDate("2026-01-05T10:20:30.000Z")).toBe("05.01.2026");
    expect(dotDate(null)).toBe("");
    expect(dotDate("not a date")).toBe("");
  });

  it("the sample-keeping paragraph takes the number of months from the setting", () => {
    expect(keepingText("Samples are kept for {months} month(s).", 1)).toBe("Samples are kept for 1 month(s).");
    expect(keepingText("{months} and {months}", 3)).toBe("3 and 3");
    expect(keepingText("No placeholder.", 3)).toBe("No placeholder.");
  });

  it("words between two stars print bold, and a lone star is left as typed", () => {
    expect(boldParts("kept for **one month** from the date, and **three years** after")).toEqual([
      { text: "kept for ", bold: false },
      { text: "one month", bold: true },
      { text: " from the date, and ", bold: false },
      { text: "three years", bold: true },
      { text: " after", bold: false },
    ]);
    expect(boldParts("no marks")).toEqual([{ text: "no marks", bold: false }]);
    expect(boldParts("a lone ** star")).toEqual([{ text: "a lone ** star", bold: false }]);
    expect(boldParts("")).toEqual([]);
  });

  it("each layout has two signature blocks with their own default labels, taken from the stored Tested, Checked and Checked-and-approved lines", () => {
    expect(SIGN_LABEL_DEFAULTS.SAMPLE_WISE).toEqual({ left: "Reviewed By:", right: "Verified and Authorized By:" });
    expect(SIGN_LABEL_DEFAULTS.CONSOLIDATED).toEqual({ left: "Tested By", right: "Checked & Approved By" });
    expect(SIGN_LINE_INDEX.SAMPLE_WISE).toEqual({ left: 1, right: 2 });
    expect(SIGN_LINE_INDEX.CONSOLIDATED).toEqual({ left: 0, right: 2 });
    // Issue #106: a Consolidated report prints the reviewer too, between the other two; a sample-wise report already prints it on its left.
    expect(SIGN_MIDDLE.CONSOLIDATED).toEqual({ index: 1, label: "Reviewed By" });
    expect(SIGN_MIDDLE.SAMPLE_WISE).toBeUndefined();
    const lines = ["tested", "reviewed", "authorised"];
    const labels = { left: "Left", right: "Right" };
    expect(signBlocks("CONSOLIDATED", lines, labels)).toEqual([
      { line: "tested", label: "Left" },
      { line: "reviewed", label: "Reviewed By" },
      { line: "authorised", label: "Right" },
    ]);
    expect(signBlocks("SAMPLE_WISE", lines, labels)).toEqual([
      { line: "reviewed", label: "Left" },
      { line: "authorised", label: "Right" },
    ]);
    expect(signBlocks("CONSOLIDATED", ["tested"], labels).map((b) => b.line)).toEqual(["tested", undefined, undefined]); // a report not yet reviewed
  });
});

describe("what a report needs before review depends on what its form shows", () => {
  const filled = content({ reportDate: "2026-12-21", customerName: "Demo Customer", testName: "Demo test", testRequested: "Demo test", conclusion: "Passed." });
  it("the consolidated form asks for the date, the customer, the test name and the conclusion, as before", () => {
    expect(missingForReview(content())).toEqual(["the report date", "the customer name", "the test name", "the test conclusion"]);
    expect(missingForReview(filled)).toEqual([]);
  });
  it("the sample-wise form has no conclusion: it asks for the test requested instead", () => {
    expect(missingForReview(content({ reportDate: "2026-12-21", customerName: "Demo Customer" }), "SAMPLE_WISE")).toEqual(["the test requested"]);
    expect(missingForReview({ ...filled, conclusion: "", testName: "" }, "SAMPLE_WISE")).toEqual([]);
  });
  it("a field the department switched off is not asked for, and one it switched on is", () => {
    const bare = content({ reportDate: "2026-12-21", customerName: "Demo Customer", testName: "Demo test" });
    expect(missingForReview(bare, "CONSOLIDATED", { conclusion: false })).toEqual([]);
    expect(missingForReview(bare, "CONSOLIDATED", { testRequested: true })).toEqual(["the test requested", "the test conclusion"]);
  });
});

describe("pages and the checklist of the two layouts", () => {
  const annex = (kind: OtherAnnex["kind"], n: number): OtherAnnex => ({ title: "A", kind, included: true, photos: Array.from({ length: n }, (_, i) => ({ fileId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, caption: "" })), text: "" });

  it("a sample-wise report is a cover and a results page; two tests share a page, a third needs another", () => {
    expect(reportPageCount(content(), "SAMPLE_WISE")).toBe(2);
    expect(reportPageCount(content({ tests: [emptyReportTest(), emptyReportTest()] }), "SAMPLE_WISE")).toBe(2);
    expect(reportPageCount(content({ tests: [emptyReportTest(), emptyReportTest(), emptyReportTest()] }), "SAMPLE_WISE")).toBe(3);
  });

  it("the consolidated count is unchanged, and an annexure with text and photos takes a page for each four photos", () => {
    expect(reportPageCount(content({ annex1Included: false }))).toBe(1);
    expect(reportPageCount(content())).toBe(2);
    expect(reportPageCount(content({ annex1Included: false, annexures: [annex("BOTH", 0), annex("BOTH", 5), annex("TEXT", 0)] }), "CONSOLIDATED")).toBe(1 + 1 + 2 + 1);
  });

  it("the consolidated checklist always lists seven annexures, the ones nobody made without a tick", () => {
    const list = checklistOf(content({ annexures: [annex("PHOTOS", 1)] }));
    expect(list.map((a) => a.no)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(list.map((a) => a.included)).toEqual([true, true, false, false, false, false, false]);
    expect(list[6].title).toBe("Annexure 7");
    expect(annexureList(content()).map((a) => a.no)).toEqual([1]);
  });

  it("a report saved before these fields existed is read with them empty", () => {
    const old = { ...emptyReportContent() } as Partial<ReportContent>;
    delete old.tests;
    delete old.sampleDescription;
    const n = normaliseReportContent(old as ReportContent);
    expect(n.tests).toEqual([]);
    expect(n.sampleDescription).toBe("");
    expect(n.annex1.table).toEqual({ columns: [], rows: [] });
  });
});

// ---- The layout rules taken from ACDRI's sample (Issue #52) ----------------------------------------------------------------

const MACH = { name: "Demo machine", machineCode: "DEMO/01", calibrationDueOn: "2027-03-31", details: "50 kN" };

describe("the sample-wise test box grid", () => {
  it("puts the date beside the test's own setting, the machine beside its ID, and the calibration date beside Observation", () => {
    const g = testBoxGrid({ date: "2026-12-10", equipment: [MACH], settings: [{ parameter: "Speed of testing", value: "50 mm/min" }] });
    expect(g.rows).toEqual([
      [{ label: "Date of Testing", value: "10.12.2026" }, { label: "Speed of testing", value: "50 mm/min" }],
      [{ label: "Equipment Used", value: "Demo machine" }, { label: "Equipment ID", value: "DEMO/01" }],
    ]);
    expect(g.atObservation).toEqual({ label: "Calibration Due Date", value: "31.03.2027" });
  });

  it("a test with no setting of its own prints the calibration date beside the date and nothing beside Observation", () => {
    const g = testBoxGrid({ date: "2026-12-10", equipment: [MACH], settings: [] });
    expect(g.rows[0]).toEqual([{ label: "Date of Testing", value: "10.12.2026" }, { label: "Calibration Due Date", value: "31.03.2027" }]);
    expect(g.rows).toHaveLength(2);
    expect(g.atObservation).toBeNull();
  });

  it("more settings follow two to a row, and an odd one stands alone", () => {
    const s = (n: number) => ({ parameter: `P${n}`, value: `V${n}` });
    const g = testBoxGrid({ date: null, equipment: [MACH], settings: [s(1), s(2), s(3), s(4)] });
    expect(g.rows).toHaveLength(4);
    expect(g.rows[0][0].value).toBe("");
    expect(g.rows[2]).toEqual([{ label: "P2", value: "V2" }, { label: "P3", value: "V3" }]);
    expect(g.rows[3]).toEqual([{ label: "P4", value: "V4" }, null]);
  });

  it("several machines are one to a line in each cell, and a machine with no date says so", () => {
    const g = testBoxGrid({ date: null, equipment: [MACH, { name: "Second", machineCode: "DEMO/02", calibrationDueOn: null }], settings: [] });
    expect(g.rows[1][0].value).toBe("Demo machine\nSecond");
    expect(g.rows[1][1]?.value).toBe("DEMO/01\nDEMO/02");
    expect(g.rows[0][1]?.value).toBe("31.03.2027\nNot set");
  });
});

describe("Annexure 1 equipment rows", () => {
  it("are the three rows of the sheet with one column for each machine", () => {
    const rows = equipmentRows([MACH, { name: "Second", machineCode: "", calibrationDueOn: null, details: "" }]);
    expect(rows.map((r) => r.label)).toEqual(["Equipment Name", "Equipment Calibration Due Date", "Equipment Details"]);
    expect(rows[0].cells).toEqual(["Demo machine (DEMO/01)", "Second"]);
    expect(rows[1].cells).toEqual(["31.03.2027", "Not set"]);
    expect(rows[2].cells).toEqual(["50 kN", ""]);
  });

  it("with no machine there is still one empty column to write in", () => {
    const rows = equipmentRows([]);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.cells.length === 1 && r.cells[0] === "")).toBe(true);
  });
});

describe("the heading of an annexure page", () => {
  it("the sample photo prints 'Test Sample Photo:' under the annexure number, however it was typed", () => {
    for (const typed of ["Test sample photo", "TEST SAMPLE PHOTOS", "  test   sample photo "]) {
      expect(annexureHeading(2, typed)).toEqual({ title: "Annexure 2", heading: "Test Sample Photo:" });
    }
  });

  it("any other annexure keeps the title the department typed after its number", () => {
    expect(annexureHeading(3, "Functionality check")).toEqual({ title: "Annexure 3: Functionality check", heading: null });
    expect(annexureHeading(4, "")).toEqual({ title: "Annexure 4", heading: null });
    expect(annexureHeading(5, "Annexure 5")).toEqual({ title: "Annexure 5", heading: null });
  });
});

describe("the layout of one report (reportFormatFor)", () => {
  const dept = { format: "CONSOLIDATED" as const, choices: { conclusion: false } };

  it("an empty choice follows the department, with the department's own field choices", () => {
    expect(reportFormatFor(dept, "")).toEqual(dept);
    expect(reportFormatFor(dept, "CONSOLIDATED")).toEqual(dept); // the same as the department's: nothing changes
  });

  it("the other layout is used for this report, starting from that layout's own fields (the department's choices belong to its layout)", () => {
    expect(reportFormatFor(dept, "SAMPLE_WISE")).toEqual({ format: "SAMPLE_WISE", choices: {} });
    expect(reportFormatFor({ format: "SAMPLE_WISE", choices: {} }, "CONSOLIDATED")).toEqual({ format: "CONSOLIDATED", choices: {} });
  });

  it("anything that is not one of the two layouts means 'follow the department'", () => {
    expect(asLayoutChoice("SAMPLE_WISE")).toBe("SAMPLE_WISE");
    expect(asLayoutChoice("CONSOLIDATED")).toBe("CONSOLIDATED");
    for (const x of ["", "sample_wise", "A", null, undefined, 3, {}]) expect(asLayoutChoice(x)).toBe("");
  });
});
