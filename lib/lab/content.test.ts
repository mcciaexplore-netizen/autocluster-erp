import { describe, expect, it } from "vitest";
import { cleanReportContent, ContentError, missingForReview, photoIdsOf } from "./content";
import { LIMIT, cleanText, tooLong } from "./limits";
import { emptyReportContent } from "./types";

const ID1 = "00000000-0000-4000-8000-000000000001";
const ID2 = "00000000-0000-4000-8000-000000000002";

describe("what a test report holds is tidied and checked before it is saved", () => {
  it("an empty report is accepted as it is: every part has its place and nothing is invented", () => {
    expect(cleanReportContent({})).toEqual(emptyReportContent());
    expect(cleanReportContent(null)).toEqual(emptyReportContent());
  });

  it("trims the texts and keeps the ULR number as free text (any prefix is optional and comes from Settings)", () => {
    const c = cleanReportContent({ ulrNo: "  TC1234-26-0001F  ", customerName: " Demo Customer ", conclusion: "Passed.\r\nNo rust." });
    expect(c.ulrNo).toBe("TC1234-26-0001F");
    expect(c.customerName).toBe("Demo Customer");
    expect(c.conclusion).toBe("Passed.\nNo rust.");
  });

  it("every text has a length limit and says it in plain words when it is too long", () => {
    const long = (n: number) => "x".repeat(n + 1);
    expect(() => cleanReportContent({ customerName: long(LIMIT.short) })).toThrow(ContentError);
    expect(() => cleanReportContent({ customerName: long(LIMIT.short) })).toThrow(/Please keep the customer name under 200 characters/);
    expect(() => cleanReportContent({ conclusion: long(LIMIT.text) })).toThrow(/test conclusion under 4,000 characters/);
    expect(() => cleanReportContent({ customerAddress: long(LIMIT.line) })).toThrow(/under 500 characters/);
    expect(() => cleanReportContent({ ulrNo: long(100) })).toThrow(/ULR number/);
    expect(() => cleanReportContent({ annex1: { observation: long(LIMIT.text) } })).toThrow(/test observation/);
    expect(() => cleanReportContent({ annex1: { spec: [{ parameter: long(LIMIT.short), value: "" }] } })).toThrow(/a parameter/);
    expect(() => cleanReportContent({ annexures: [{ title: long(100), kind: "TEXT" }] })).toThrow(/annexure title/);
    expect(() => cleanReportContent({ annexures: [{ title: "T", kind: "TEXT", text: long(LIMIT.text) }] })).toThrow(/annexure text/);
    // Exactly the limit is fine.
    expect(cleanReportContent({ customerName: "x".repeat(LIMIT.short) }).customerName).toHaveLength(LIMIT.short);
  });

  it("dates must be real dates", () => {
    expect(() => cleanReportContent({ reportDate: "10/12/2026" })).toThrow(/choose a date for the report/);
    expect(() => cleanReportContent({ annex1: { date: "tomorrow" } })).toThrow(/Annexure 1/);
    expect(cleanReportContent({ reportDate: "2026-12-10" }).reportDate).toBe("2026-12-10");
    // A day that is not on the calendar is refused, not stored as another day (Issue #116).
    for (const bad of ["2026-02-30", "2026-02-29", "2026-13-01", "2026-04-31", "2026-00-10"]) expect(() => cleanReportContent({ reportDate: bad }), bad).toThrow(/choose a date for the report/);
    expect(cleanReportContent({ reportDate: "2028-02-29" }).reportDate).toBe("2028-02-29");
    expect(() => cleanReportContent({ annex1: { date: "2026-02-30" } })).toThrow(/choose a date/);
    expect(cleanReportContent({ reportDate: "" }).reportDate).toBeNull();
  });

  it("lists have a size limit, so one save cannot hold thousands of rows or photos", () => {
    expect(() => cleanReportContent({ annex1: { equipment: Array.from({ length: 21 }, () => ({ name: "m" })) } })).toThrow(/20 machines/);
    expect(() => cleanReportContent({ annex1: { spec: Array.from({ length: 61 }, () => ({ parameter: "p", value: "v" })) } })).toThrow(/60 rows/);
    expect(() => cleanReportContent({ annex1: { setupPhotos: Array.from({ length: 41 }, () => ({ fileId: ID1 })) } })).toThrow(/40 photos/);
    expect(() => cleanReportContent({ annexures: Array.from({ length: 21 }, () => ({ title: "A", kind: "TEXT" })) })).toThrow(/20 more annexures/);
  });

  it("a photo must point at an uploaded file, and its caption is limited", () => {
    expect(() => cleanReportContent({ annex1: { setupPhotos: [{ fileId: "not-an-id" }] } })).toThrow(/photo could not be found/);
    expect(() => cleanReportContent({ annex1: { setupPhotos: [{ fileId: ID1, caption: "c".repeat(201) }] } })).toThrow(/photo caption/);
    const c = cleanReportContent({ annex1: { setupPhotos: [{ fileId: ID1, caption: " Set-up " }] }, annexures: [{ title: "Before and after", kind: "PHOTOS", photos: [{ fileId: ID2 }] }] });
    expect(c.annex1.setupPhotos).toEqual([{ fileId: ID1, caption: "Set-up" }]);
    expect(photoIdsOf(c)).toEqual([ID1, ID2]);
  });

  it("empty rows of the specification are dropped, and a photo annexure keeps no text (and the other way round)", () => {
    const c = cleanReportContent({
      annex1: { spec: [{ parameter: "", value: "" }, { parameter: "Duration", value: "96 h" }] },
      annexures: [{ title: "", kind: "PHOTOS", photos: [{ fileId: ID1 }], text: "ignored" }, { title: "Notes", kind: "TEXT", text: "Seen", photos: [{ fileId: ID1 }] }],
    });
    expect(c.annex1.spec).toEqual([{ parameter: "Duration", value: "96 h" }]);
    expect(c.annexures[0]).toMatchObject({ title: "Annexure 2", kind: "PHOTOS", text: "" });
    expect(c.annexures[1]).toMatchObject({ kind: "TEXT", text: "Seen", photos: [] });
    expect(c.annexures.every((a) => a.included)).toBe(true);
  });

  it("equipment keeps the machine ID and its calibration due date, and a machine typed by hand has no facility", () => {
    const c = cleanReportContent({ annex1: { equipment: [{ facilityId: ID1, name: "Salt spray chamber", machineCode: "SSC-01", calibrationDueOn: "2027-01-01" }, { facilityId: "x", name: "Hand-typed", calibrationDueOn: "" }] } });
    expect(c.annex1.equipment[0]).toMatchObject({ facilityId: ID1, machineCode: "SSC-01", calibrationDueOn: "2027-01-01" });
    expect(c.annex1.equipment[1]).toMatchObject({ facilityId: null, calibrationDueOn: null });
    expect(() => cleanReportContent({ annex1: { equipment: [{ name: "m", calibrationDueOn: "soon" }] } })).toThrow(/calibration due date/);
  });

  it("says what is missing before a report goes for review", () => {
    expect(missingForReview(emptyReportContent())).toEqual(["the report date", "the customer name", "the test name", "the test conclusion"]);
    expect(missingForReview(cleanReportContent({ reportDate: "2026-12-10", customerName: "A", testName: "B", conclusion: "C" }))).toEqual([]);
  });
});

describe("text limits shared by Lab work", () => {
  it("cleanText trims, joins lines the same way everywhere, and checks the length", () => {
    expect(cleanText("  hello  \r\nworld  ", 50, "a note")).toBe("hello\nworld");
    expect(() => cleanText("x".repeat(11), 10, "a note")).toThrow(tooLong("a note", 10));
    expect(cleanText(undefined, 10, "a note")).toBe("");
    expect(tooLong("a reason", LIMIT.reason)).toBe("Please keep a reason under 500 characters.");
  });
});

describe("the new parts of a report (Issue #52): cover texts, tests and observation tables", () => {
  it("keeps the sample description with its line breaks, and every new text has a limit in plain words", () => {
    const c = cleanReportContent({ sampleDescription: " Demo strip\r\n25 mm wide\n2 mm thick ", testRequested: "Tensile", preConditioning: "23 °C", sampleCondition: "Properly packed" });
    expect(c.sampleDescription).toBe("Demo strip\n25 mm wide\n2 mm thick");
    expect(c.testRequested).toBe("Tensile");
    expect(() => cleanReportContent({ sampleDescription: "x".repeat(1001) })).toThrow(/sample description under 1,000 characters/);
    expect(() => cleanReportContent({ testRequested: "x".repeat(LIMIT.line + 1) })).toThrow(/test requested/);
    expect(() => cleanReportContent({ preConditioning: "x".repeat(LIMIT.line + 1) })).toThrow(/pre-conditioning/);
    expect(() => cleanReportContent({ sampleCondition: "x".repeat(LIMIT.short + 1) })).toThrow(/sample condition/);
  });

  it("tests: up to ten, each with a name, method, date, machines, own lines and a table; a bad date or an unknown sheet id is not kept", () => {
    const c = cleanReportContent({
      tests: [{ name: " Tensile ", method: " DEMO 1234, 2020 ", date: "2026-12-10", equipment: [{ name: "Demo machine", machineCode: "DM-1", calibrationDueOn: "2027-01-01" }], settings: [{ parameter: "Speed of testing", value: "50 mm/min" }, { parameter: "", value: "" }], table: { columns: [{ key: "width", label: "Width", unit: "mm" }], rows: [{ width: "25.1", other: "dropped" }] }, sheetId: "not-an-id" }],
    });
    expect(c.tests[0]).toMatchObject({ name: "Tensile", method: "DEMO 1234, 2020", date: "2026-12-10", sheetId: null });
    expect(c.tests[0].settings).toEqual([{ parameter: "Speed of testing", value: "50 mm/min" }]);
    expect(c.tests[0].table).toEqual({ columns: [{ key: "width", label: "Width", unit: "mm" }], rows: [{ width: "25.1" }] });
    expect(() => cleanReportContent({ tests: Array.from({ length: 11 }, () => ({})) })).toThrow(/10 tests or fewer/);
    expect(() => cleanReportContent({ tests: [{ date: "yesterday" }] })).toThrow(/choose a date/);
    expect(() => cleanReportContent({ tests: [{ name: "x".repeat(LIMIT.short + 1) }] })).toThrow(/test name/);
    expect(cleanReportContent({ tests: [{ sheetId: ID1 }] }).tests[0].sheetId).toBe(ID1);
  });

  it("observation tables: at most 20 columns and the row limit, a key is made for a column without one, a cell is limited", () => {
    const cols = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `C${i}` }));
    expect(cleanReportContent({ annex1: { table: { columns: cols(3), rows: [] } } }).annex1.table.columns.map((c) => c.key)).toEqual(["c1", "c2", "c3"]);
    expect(cleanReportContent({ annex1: { table: { columns: [{ key: "a", label: "A" }, { key: "a", label: "B" }], rows: [] } } }).annex1.table.columns.map((c) => c.key)).toEqual(["a", "c2_2"]);
    expect(() => cleanReportContent({ annex1: { table: { columns: cols(21), rows: [] } } })).toThrow(/20 columns or fewer/);
    expect(() => cleanReportContent({ annex1: { table: { columns: cols(1), rows: Array.from({ length: LIMIT.rows + 1 }, () => ({})) } } })).toThrow(/rows or fewer/);
    expect(() => cleanReportContent({ annex1: { table: { columns: [{ key: "a", label: "A" }], rows: [{ a: "x".repeat(LIMIT.cell + 1) }] } } })).toThrow(/a table value/);
    expect(() => cleanReportContent({ tests: [{ table: { columns: [{ key: "a", label: "x".repeat(101) }], rows: [] } }] })).toThrow(/column heading/);
  });

  it("an annexure of the kind text-and-photos keeps both; the older kinds still keep only their own part", () => {
    const both = cleanReportContent({ annexures: [{ title: "T", kind: "BOTH", text: "Seen", photos: [{ fileId: ID1 }] }] }).annexures[0];
    expect(both).toMatchObject({ kind: "BOTH", text: "Seen" });
    expect(both.photos).toHaveLength(1);
  });
});
