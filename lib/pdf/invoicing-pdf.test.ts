/**
 * The invoice PDF's heading: the box with the institute's name and details must be as tall as its lines. It once collapsed (to the
 * height of its padding) when no logo was set, so the name and details printed over the boxes below. react-pdf writes a box's outline as
 * a path in the page's content (one thin strip for each edge), so the test reads how far the right edge reaches.
 */
import { createElement } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { PdfOrg } from "@/lib/invoicing/pdf-model";
import { OrgHead } from "./invoicing-pdf";

const ORG = { name: "Demo Org", address: "Demo address line", letterhead: "", isoLine: "Demo ISO line", gstin: "27AAAAA0000A1Z5", pan: "", cin: "", homeStateName: "Demo State", phone: "020 0000 0000", email: "info@demo.example", website: "" } as PdfOrg;
/** A one-pixel PNG, as a data address: what the loader hands the heading. */
const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** The height (in points) of the box on the page: how far its right-hand edge runs. */
async function firstBoxHeight(logo: string | null): Promise<number> {
  const el = createElement(Document, null, createElement(Page, { size: "A4", style: { padding: 30 } }, createElement(OrgHead, { org: ORG, logo }), createElement(Text, null, "Next block")));
  const pdf = await PDFDocument.load(await renderToBuffer(el as Parameters<typeof renderToBuffer>[0]));
  const page = pdf.getPage(0);
  const contents = page.node.Contents();
  const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
  for (const r of refs) {
    const stream = page.doc.context.lookup(r);
    if (!(stream instanceof PDFRawStream)) continue;
    const text = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
    const points = [...text.matchAll(/^\s*([\d.]+) ([\d.]+) [ml]$/gm)].map((m) => [Number(m[1]), Number(m[2])] as const).filter(([x]) => x < 590);
    if (!points.length) continue;
    const right = Math.max(...points.map(([x]) => x));
    const ys = points.filter(([x]) => Math.abs(x - right) < 0.01).map(([, y]) => y);
    return Math.max(...ys) - Math.min(...ys);
  }
  throw new Error("no box outline found on the page");
}

describe("the invoice PDF heading", () => {
  it("is as tall as its lines with no logo (it used to collapse and print over the boxes below)", async () => {
    // six short lines at 7.5 to 12 points, plus padding: well over 50 points; the collapsed box was about 14
    expect(await firstBoxHeight(null)).toBeGreaterThan(50);
  }, 60_000);

  it("is as tall as its lines with a logo too", async () => {
    expect(await firstBoxHeight(TINY_PNG)).toBeGreaterThan(50);
  }, 60_000);
});
