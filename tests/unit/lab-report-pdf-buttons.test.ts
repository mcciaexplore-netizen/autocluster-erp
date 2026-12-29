/** The report page's Preview, Print and Download buttons: what they are called, where they point, which are switched off and what is said. Drawn on the server. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportPdfButtons, SAVE_AMENDMENT_FIRST, SAVE_FIRST } from "@/components/lab/report-pdf-buttons";
import { reportPdfHref } from "@/lib/lab/report";

type P = Parameters<typeof ReportPdfButtons>[0];
const html = (over: Partial<P> = {}) => renderToStaticMarkup(createElement(ReportPdfButtons, { pdfHref: reportPdfHref("r1", null), previewHref: reportPdfHref("r1", null, true), pdfNotIssued: false, previewDiffers: false, unsaved: false, ...over }));
/** The opening tag of the button or link that holds a label. */
const tagOf = (out: string, label: string) => {
  const at = out.indexOf(label);
  expect(at, label).toBeGreaterThan(-1);
  return out.slice(Math.max(out.lastIndexOf("<button", at), out.lastIndexOf("<a ", at)), at);
};
const off = (out: string, label: string) => /\sdisabled(=|\s|>)/.test(tagOf(out, label));
const AMENDING = { previewDiffers: true, pdfHref: reportPdfHref("r1", null), previewHref: reportPdfHref("r1", null, true) };

describe("an issued report, or a saved draft", () => {
  it("has Preview (a new tab), Print and Download, all working, and says nothing more", () => {
    const out = html();
    expect(tagOf(out, "Preview as PDF")).toContain('href="/lab/reports/r1/pdf?preview=1"');
    expect(tagOf(out, "Preview as PDF")).toContain('target="_blank"');
    expect(tagOf(out, "Download PDF")).toContain('href="/lab/reports/r1/pdf?download=1"');
    expect(tagOf(out, "Download PDF")).toContain("download");
    for (const l of ["Preview as PDF", "Print", "Download PDF"]) expect(off(out, l), l).toBe(false);
    expect(out).not.toContain("Not issued");
    expect(out).not.toContain("issued version");
  });

  it("a report that is not issued says its PDF carries the mark, so nobody takes it for the issued report", () => {
    expect(html({ pdfNotIssued: true })).toContain("Not issued yet: the PDF carries a “Not issued” mark on every page.");
  });

  it("with changes not yet saved, all three are switched off and the plain sentence is on the screen", () => {
    const out = html({ unsaved: true });
    for (const l of ["Preview as PDF", "Print", "Download PDF"]) expect(off(out, l), l).toBe(true);
    expect(out).not.toContain("href=");
    expect(out).toContain(SAVE_FIRST);
    expect(SAVE_FIRST).toBe("Please save the report first. The PDF shows what is saved, not what is still being typed.");
  });
});

describe("an amendment under way (the customer holds the issued version)", () => {
  it("labels Preview as the amendment, and Print and Download as the issued version, in plain words", () => {
    const out = html(AMENDING);
    expect(out).toContain("Preview amendment (not issued)");
    expect(out).toContain("Print issued version");
    expect(out).toContain("Download issued version");
    expect(tagOf(out, "Preview amendment (not issued)")).toContain('href="/lab/reports/r1/pdf?preview=1"');
    expect(tagOf(out, "Download issued version")).toContain('href="/lab/reports/r1/pdf?download=1"');
    expect(out).toContain("Print and Download are the issued version the customer holds. Preview shows the amendment being prepared, marked “Not issued”.");
    for (const l of ["Preview amendment (not issued)", "Print issued version", "Download issued version"]) expect(off(out, l), l).toBe(false);
  });

  it("with unsaved changes ONLY Preview is switched off: Print and Download are the issued version and keep working", () => {
    const out = html({ ...AMENDING, unsaved: true });
    expect(off(out, "Preview amendment (not issued)")).toBe(true);
    expect(tagOf(out, "Preview amendment (not issued)")).not.toContain("href=");
    expect(off(out, "Print issued version")).toBe(false);
    expect(off(out, "Download issued version")).toBe(false);
    expect(tagOf(out, "Download issued version")).toContain('href="/lab/reports/r1/pdf?download=1"');
    expect(out).toContain(SAVE_AMENDMENT_FIRST);
    expect(SAVE_AMENDMENT_FIRST).toBe("Please save the amendment first. The preview shows what is saved, not what is still being typed.");
  });

  it("an earlier amendment being looked at keeps its own version in every address", () => {
    const out = html({ pdfHref: reportPdfHref("r1", 1), previewHref: reportPdfHref("r1", 1, true) });
    expect(tagOf(out, "Preview as PDF")).toContain('href="/lab/reports/r1/pdf?version=1&amp;preview=1"');
    expect(tagOf(out, "Download PDF")).toContain('href="/lab/reports/r1/pdf?version=1&amp;download=1"');
  });
});
