import { renderToBuffer } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
import type { InvoicePdfModel } from "@/lib/invoicing/pdf-model";
import { FOOTER_STAMP, InvoicePdf } from "./invoicing-pdf";
import { stampPageNumbers } from "./page-numbers";

/**
 * The invoice (or note) as one PDF with a sheet per copy. Each copy is drawn and numbered on its own ("Page 1 of 1", or 1 of 2 when one
 * copy runs over to a second page) and then joined, so the footer never counts pages across the copies: the Duplicate is not "page 2 of 3".
 */
export async function renderInvoicePdf(model: InvoicePdfModel): Promise<Uint8Array> {
  const label = model.number || "Draft";
  const copies = model.copies.length ? model.copies : [""];
  const out = await PDFDocument.create();
  for (const copy of copies) {
    const one = await renderToBuffer(<InvoicePdf model={{ ...model, copies: [copy] }} />);
    const numbered = await PDFDocument.load(await stampPageNumbers(new Uint8Array(one), label, FOOTER_STAMP));
    for (const page of await out.copyPages(numbered, numbered.getPageIndices())) out.addPage(page);
  }
  out.setTitle(`${model.title} ${model.number}`.trim());
  return out.save();
}
