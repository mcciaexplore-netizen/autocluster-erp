import { describe, expect, it } from "vitest";
import { addMonths, amendmentText, annexPages, annexureList, disposalDue, isEditable, replacesText, reportPageCount, pdfDownloadHref, reportPdfHref, REPORT_STATUS_LABEL, REPORT_STATUSES, retentionDueOn, shownStatus, supersededText, withLayoutParts } from "./report";
import { emptyReportContent, emptyReportTest, type PhotoItem, type ReportContent } from "./types";

const photo = (n: number): PhotoItem => ({ fileId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, caption: "" });
const photos = (n: number) => Array.from({ length: n }, (_, i) => photo(i + 1));
const content = (patch: Partial<ReportContent> = {}): ReportContent => ({ ...emptyReportContent(), ...patch });

describe("test report status", () => {
  it("has a plain label for every status, and a stored status nobody knows shows as a draft", () => {
    for (const s of REPORT_STATUSES) expect(REPORT_STATUS_LABEL[s], s).toBeTruthy();
    expect(shownStatus("DRAFT", null)).toBe("DRAFT");
    expect(shownStatus("ISSUED", null)).toBe("ISSUED");
    expect(shownStatus("SOMETHING_ELSE", null)).toBe("DRAFT");
  });

  it("a report waiting for the HOD (the final step of the approval row) shows as Reviewed", () => {
    expect(shownStatus("IN_REVIEW", "FIRST")).toBe("IN_REVIEW");
    expect(shownStatus("IN_REVIEW", null)).toBe("IN_REVIEW");
    expect(shownStatus("IN_REVIEW", "FINAL")).toBe("REVIEWED");
    expect(shownStatus("ISSUED", "FINAL")).toBe("ISSUED");
  });

  it("only a draft, or a report being amended after an approved request, can be edited", () => {
    expect(REPORT_STATUSES.filter(isEditable)).toEqual(["DRAFT", "AMENDING"]);
  });

  it("an amended report says which amendment it is", () => {
    expect(amendmentText(0)).toBe("");
    expect(amendmentText(1)).toBe("Amendment 1");
    expect(amendmentText(3)).toBe("Amendment 3");
  });
});

describe("pages and annexures of a report", () => {
  it("one page when there are no annexures; the first annexure adds a page, and a page for each four of its set-up photos after the first four", () => {
    expect(reportPageCount(content({ annex1Included: false }))).toBe(1);
    expect(reportPageCount(content())).toBe(2);
    expect(reportPageCount(content({ annex1: { ...emptyReportContent().annex1, setupPhotos: photos(4) } }))).toBe(2);
    expect(reportPageCount(content({ annex1: { ...emptyReportContent().annex1, setupPhotos: photos(5) } }))).toBe(3);
  });

  it("photo annexures take four photos to a page, a text annexure one page, and one that is not part of the report none", () => {
    const a = (kind: "PHOTOS" | "TEXT", n: number, included = true) => ({ title: "A", kind, included, photos: photos(n), text: "" });
    expect(annexPages(a("PHOTOS", 0))).toBe(1);
    expect(annexPages(a("PHOTOS", 4))).toBe(1);
    expect(annexPages(a("PHOTOS", 9))).toBe(3);
    expect(annexPages(a("TEXT", 0))).toBe(1);
    expect(reportPageCount(content({ annex1Included: false, annexures: [a("PHOTOS", 9), a("TEXT", 0), a("PHOTOS", 2, false)] }))).toBe(1 + 3 + 1);
  });

  it("the list on the first page numbers the annexures from 1, names the unnamed ones, and carries each tick", () => {
    const list = annexureList(content({ annex1Included: false, annexures: [{ title: "Before and after the test", kind: "PHOTOS", included: true, photos: [], text: "" }, { title: "", kind: "TEXT", included: false, photos: [], text: "" }] }));
    expect(list.map((x) => x.no)).toEqual([1, 2, 3]);
    expect(list[0]).toMatchObject({ included: false });
    expect(list[1]).toMatchObject({ title: "Before and after the test", included: true });
    expect(list[2]).toMatchObject({ title: "Annexure 3", included: false });
  });
});

describe("sample retention: one month by default, a setting", () => {
  it("adds whole months, and a day that does not exist moves to the last day of the month", () => {
    expect(addMonths("2026-12-10", 1)).toBe("2027-01-10");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonths("2026-06-15", 12)).toBe("2027-06-15");
    expect(addMonths("2026-06-15", 0)).toBe("2026-06-15");
    expect(retentionDueOn("2026-12-10", -5)).toBe("2026-12-10"); // never earlier than the report date
  });

  it("a sample is due for disposal on the retention date or after, unless it was already recorded as disposed or there is no report date", () => {
    expect(disposalDue("2026-11-10", 1, "2026-12-09", false)).toBe(false);
    expect(disposalDue("2026-11-10", 1, "2026-12-10", false)).toBe(true);
    expect(disposalDue("2026-11-10", 1, "2027-03-01", false)).toBe(true);
    expect(disposalDue("2026-11-10", 1, "2027-03-01", true)).toBe(false);
    expect(disposalDue(null, 1, "2027-03-01", false)).toBe(false);
    expect(disposalDue("2026-11-10", 3, "2026-12-10", false)).toBe(false);
  });
});

describe("reportPdfHref", () => {
  it("is the one address of the report's PDF, for Preview, the Print button and the PDF button, with the amendment being viewed", () => {
    expect(reportPdfHref("abc", null)).toBe("/lab/reports/abc/pdf");
    expect(reportPdfHref("abc", 0)).toBe("/lab/reports/abc/pdf?version=0");
    expect(reportPdfHref("abc", 2)).toBe("/lab/reports/abc/pdf?version=2");
  });

  it("the download address is the same one with download=1 added, whether or not it already has a query", () => {
    expect(pdfDownloadHref(reportPdfHref("abc", null))).toBe("/lab/reports/abc/pdf?download=1");
    expect(pdfDownloadHref(reportPdfHref("abc", 2))).toBe("/lab/reports/abc/pdf?version=2&download=1");
  });

  it("Preview is the same address with preview=1: the report as it is saved now (the amendment under way), or the amendment being viewed", () => {
    expect(reportPdfHref("abc", null, true)).toBe("/lab/reports/abc/pdf?preview=1");
    expect(reportPdfHref("abc", 1, true)).toBe("/lab/reports/abc/pdf?version=1&preview=1");
  });
});

describe("withLayoutParts: what a report needs when it prints in the other layout", () => {
  const withTable = (c: ReportContent): ReportContent => ({
    ...c,
    annex1: { ...c.annex1, date: "2026-12-01", testName: "Salt spray", equipment: [{ facilityId: null, name: "Demo chamber", machineCode: "DC-1", calibrationDueOn: null } as never], table: { columns: [{ key: "hours", label: "Hours" } as never], rows: [{ hours: "24" }] } as never },
  });

  it("consolidated: the seven-line annexure checklist is added, and Annexure 1 is made from the first test box while it is empty", () => {
    const sampleWise: ReportContent = { ...emptyReportContent(), annexures: [], tests: [{ ...emptyReportTest(), name: "Compression set", date: "2026-12-02", equipment: [{ facilityId: null, name: "Demo press", machineCode: "DP-1", calibrationDueOn: null } as never], table: { columns: [{ key: "set", label: "Set" } as never], rows: [{ set: "18" }] } as never }] };
    const made = withLayoutParts(sampleWise, "CONSOLIDATED");
    expect(made.annexures).toHaveLength(6);
    expect(made.annexures[0]).toMatchObject({ title: "Test sample photo", included: true, kind: "PHOTOS" });
    expect(made.annex1).toMatchObject({ testName: "Compression set", date: "2026-12-02" });
    expect(made.annex1.equipment).toHaveLength(1);
    expect(made.annex1.table.rows).toHaveLength(1);
    expect(made.tests).toEqual(sampleWise.tests); // nothing typed is removed
  });

  it("consolidated, for a report only being shown (no checklist asked for): Annexure 1 is made, no annexure is added", () => {
    const sampleWise: ReportContent = { ...emptyReportContent(), annexures: [], tests: [{ ...emptyReportTest(), name: "Compression set" }] };
    const shown = withLayoutParts(sampleWise, "CONSOLIDATED", false);
    expect(shown.annexures).toEqual([]);
    expect(shown.annex1.testName).toBe("Compression set");
  });

  it("consolidated: an Annexure 1 and annexures somebody already filled in are kept as they are", () => {
    const own = withTable({ ...emptyReportContent(), annexures: [{ title: "Functionality check", kind: "BOTH", included: true, photos: [], text: "OK" }], tests: [{ ...emptyReportTest(), name: "Other" }] });
    const made = withLayoutParts(own, "CONSOLIDATED");
    expect(made.annexures).toEqual(own.annexures);
    expect(made.annex1).toEqual(own.annex1);
  });

  it("sample-wise: one test box is made from Annexure 1 when there are none, and boxes that exist are kept", () => {
    const consolidated = { ...withTable(emptyReportContent()), testStandard: "DEMO STD 1", tests: [] };
    const made = withLayoutParts(consolidated, "SAMPLE_WISE");
    expect(made.tests).toHaveLength(1);
    expect(made.tests[0]).toMatchObject({ name: "Salt spray", method: "DEMO STD 1", date: "2026-12-01" });
    expect(made.tests[0].table.rows).toHaveLength(1);
    expect(made.annex1).toEqual(consolidated.annex1); // Annexure 1 stays
    const boxed = { ...consolidated, tests: [{ ...emptyReportTest(), name: "Own box" }] };
    expect(withLayoutParts(boxed, "SAMPLE_WISE")).toBe(boxed);
  });

  it("sample-wise: a report with nothing in Annexure 1 and no test name is returned as it is (no empty box is invented)", () => {
    const c = emptyReportContent();
    expect(withLayoutParts(c, "SAMPLE_WISE")).toBe(c);
  });
});

describe("replacesText and supersededText (Issue #97)", () => {
  const d = (x: string) => x.split("-").reverse().join(".");
  it("names the issued version an amendment replaces, with its issue date", () => {
    expect(replacesText("ACDRI/ENV/1226/0003A", null, d)).toBe("");
    expect(replacesText("ACDRI/ENV/1226/0003A", { amendNo: 0, issuedOn: "2026-12-20" }, d)).toBe("This report replaces report no. ACDRI/ENV/1226/0003A, issued on 20.12.2026.");
    expect(replacesText("ACDRI/ENV/1226/0003A", { amendNo: 1, issuedOn: null }, d)).toBe("This report replaces report no. ACDRI/ENV/1226/0003A (Amendment 1).");
  });
  it("marks a superseded version only when it was superseded", () => {
    expect(supersededText(null, d)).toBe("");
    expect(supersededText("2026-12-23", d)).toMatch(/^Superseded on 23\.12\.2026: .*not sent any more/);
  });
});
