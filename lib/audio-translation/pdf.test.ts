/** The original app's test/pdf.test.js, run here with the same assertions. */
import { describe, expect, it } from "vitest";
import { createDocumentPdf } from "./pdf";

describe("PDF (from the original app)", () => {
  it("createDocumentPdf creates a multilingual PDF", async () => {
    const pdf: Buffer = await createDocumentPdf(`MCCIA MEETING MINUTES

Meeting Title: मराठी आणि English बैठक

1. ACTION ITEMS
| # | Action | Owner / Organisation | Deadline | Priority |
| --- | --- | --- | --- | --- |
| 1 | निमंत्रण पाठवा | Priya | Friday | High |`, "MCCIA Meeting Minutes");

    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(10_000);
  });
});
