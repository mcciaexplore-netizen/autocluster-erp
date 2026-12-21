import { describe, expect, it } from "vitest";
import { addMonths, amendmentText, annexPages, annexureList, disposalDue, isEditable, pdfAllowed, reportPageCount, reportPdfHref, REPORT_STATUS_LABEL, REPORT_STATUSES, retentionDueOn, shownStatus } from "./report";
import { emptyReportContent, type PhotoItem, type ReportContent } from "./types";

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

  it("the PDF is downloadable only once the report is issued", () => {
    expect(REPORT_STATUSES.filter(pdfAllowed)).toEqual(["ISSUED"]);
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
  it("is the one address of the report's PDF, for the Print button and the PDF button, with the amendment being viewed", () => {
    expect(reportPdfHref("abc", null)).toBe("/lab/reports/abc/pdf");
    expect(reportPdfHref("abc", 0)).toBe("/lab/reports/abc/pdf?version=0");
    expect(reportPdfHref("abc", 2)).toBe("/lab/reports/abc/pdf?version=2");
  });
});
