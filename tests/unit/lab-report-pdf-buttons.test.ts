/** The report page's Preview, Print and PDF buttons: what they are called, where they point and what they say, drawn on the server. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportPdfButtons, SAVE_FIRST } from "@/components/lab/report-pdf-buttons";
import { reportPdfHref } from "@/lib/lab/report";

const html = (over: Partial<Parameters<typeof ReportPdfButtons>[0]> = {}) =>
  renderToStaticMarkup(createElement(ReportPdfButtons, { pdfHref: reportPdfHref("r1", null), previewHref: reportPdfHref("r1", null, true), pdfNotIssued: false, previewDiffers: false, unsaved: false, ...over }));

describe("Preview as PDF, Print and PDF", () => {
  it("an issued report has the three buttons, Preview opening the file in a new tab, and says nothing more", () => {
    const out = html();
    expect(out).toContain("Preview as PDF");
    expect(out).toContain('href="/lab/reports/r1/pdf?preview=1"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain("Print");
    expect(out).toContain('href="/lab/reports/r1/pdf"');
    expect(out).not.toContain("Not issued");
    expect(out).not.toContain("amendment being prepared");
  });

  it("a report that is not issued says its PDF carries the mark, so nobody takes it for the issued report", () => {
    expect(html({ pdfNotIssued: true })).toContain("Not issued yet: the PDF carries a “Not issued” mark on every page.");
  });

  it("while an amendment is under way, it says Preview shows the amendment and Print and PDF the issued version", () => {
    const out = html({ previewDiffers: true });
    expect(out).toContain("Preview shows the amendment being prepared");
    expect(out).toContain("Print and PDF are the issued version the customer holds.");
  });

  it("the words said when the form has unsaved changes are plain: save first, the PDF shows what is saved", () => {
    expect(SAVE_FIRST).toBe("Please save the report first. The PDF shows what is saved, not what is still being typed.");
  });
});
