/** The plain rules of Documents and NABL (Module 11): reminder days, the words on a copy, and whether a test is on the scope. */
import { degrees, PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { emptyReportContent } from "@/lib/lab/types";
import { checkScope, notCoveredLine, testsOfReport, type ScopeTest } from "./nabl";
import { dueReminder, latin, reminderDays, stampLine } from "./rules";
import { stampPdf } from "./stamp";

describe("reminder days", () => {
  it("reads whole numbers with commas, and refuses anything else", () => {
    expect(reminderDays("30, 90,60,90")).toEqual({ ok: true, days: [90, 60, 30] });
    for (const bad of ["", "0", "366", "1.5", "0x10", "ten", "1,2,3,4,5,6,7"]) expect(reminderDays(bad).ok, bad).toBe(false);
  });
  it("gives the closest day reached, and 0 once it has ended", () => {
    const days = [90, 60, 30];
    expect([91, 90, 61, 60, 31, 30, 0, -1].map((n) => dueReminder(n, days))).toEqual([null, 90, 90, 60, 60, 30, 30, 0]);
  });
});

describe("the NABL scope", () => {
  const scope: ScopeTest[] = [
    { testName: "Tensile Strength", standard: "IS 1608 : 2005", certificateNo: "TC-DEMO-1", validFrom: "2026-01-01", validUntil: "2026-12-31" },
    { testName: "Hardness", standard: "", certificateNo: "TC-DEMO-1", validFrom: null, validUntil: "2026-12-31" },
  ];
  const T = "This test is not covered by the NABL scope.";
  const on = (name: string, standard = "", day = "2026-06-01") => checkScope([{ name, standard }], scope, day, T);
  it("covers a listed test, whatever its capitals, spaces and dots", () => {
    expect(on("tensile  strength", "IS 1608:2005")).toMatchObject({ covered: true, certificateNos: ["TC-DEMO-1"] });
    expect(on("Hardness", "ASTM D2240")?.covered).toBe(true);
    expect(on("Tensile strength", "ISO 527, IS 1608:2005")?.covered).toBe(true);
  });
  it("does not cover another test, another standard, or a day outside the certificate", () => {
    expect(on("Salt spray")).toMatchObject({ covered: false, missing: ["Salt spray"], certificateNos: [] });
    expect(on("Tensile strength", "IS 1608:2018")?.covered).toBe(false);
    expect(on("Tensile strength", "")?.covered).toBe(false);
    expect(on("Hardness", "", "2027-01-01")?.covered).toBe(false);
    expect(on("Tensile strength", "IS 1608:2005", "2025-12-31")?.covered).toBe(false);
    expect(on("Hardness", "", "2026-12-31")?.covered).toBe(true);
  });
  it("a box with several tests needs each one; the sentence names only what is missing", () => {
    const r = on("Hardness, Salt spray")!;
    expect(r.missing).toEqual(["Salt spray"]);
    expect(notCoveredLine(r)).toBe("This test is not covered by the NABL scope: Salt spray.");
    expect(notCoveredLine(on("Hardness")!)).toBe("");
  });
  it("says nothing without a scope or a test", () => {
    expect(checkScope([{ name: "Hardness", standard: "" }], [], "2026-06-01", T)).toBeNull();
    expect(checkScope([], scope, "2026-06-01", T)).toBeNull();
  });
  it("reads the tests from the layout the report prints in", () => {
    const c = { ...emptyReportContent(), testName: "Hardness", testStandard: "X", tests: [{ name: "Tensile Strength", method: "Y", date: null, equipment: [], settings: [], table: { columns: [], rows: [] }, sheetId: null }] };
    expect(testsOfReport(c, "CONSOLIDATED")).toEqual([{ name: "Hardness", standard: "X" }]);
    expect(testsOfReport(c, "SAMPLE_WISE")).toEqual([{ name: "Tensile Strength", standard: "Y" }]);
  });
});

describe("the words at the foot of a copy", () => {
  it("names the document, the version and, when it is not the current one, its state", () => {
    expect(stampLine("Uncontrolled copy when printed", "QM/01", "2", "CURRENT", "30 Dec 2026")).toBe("Uncontrolled copy when printed  |  QM/01, version 2  |  Copy taken on 30 Dec 2026");
    expect(stampLine("X", "QM/01", "1", "SUPERSEDED", "d")).toContain("version 1 (Superseded)");
    expect(latin("Ünit – “काम”")).toBe('Ünit - "---"');
  });
  it("is added to every page, whichever way the page is turned, and leaves the pages as they were", async () => {
    const doc = await PDFDocument.create();
    for (const a of [0, 90, 180, 270]) doc.addPage([300, 500]).setRotation(degrees(a));
    const plain = await doc.save();
    const out = await stampPdf(plain, "Uncontrolled copy when printed | दस्तऐवज", { superseded: true });
    const back = await PDFDocument.load(out);
    expect(back.getPages().map((p) => [p.getRotation().angle, p.getWidth(), p.getHeight()])).toEqual([0, 90, 180, 270].map((a) => [a, 300, 500]));
    expect(back.getPages().every((p) => p.node.Contents() !== undefined)).toBe(true);
    await expect(stampPdf(new TextEncoder().encode("not a pdf"), "x")).rejects.toThrow();
  });
});
