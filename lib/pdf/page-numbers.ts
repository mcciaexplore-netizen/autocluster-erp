import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

/**
 * Writes "<label> · Page X of N" at the bottom right of every page: 40 points from the right edge and 26 up from the bottom unless `at`
 * says otherwise (a framed page puts it inside its footer band).
 */
export async function stampPageNumbers(pdf: Uint8Array, label: string, at: { fromRight: number; fromBottom: number } = { fromRight: 40, fromBottom: 26 }): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const size = 7.5;
  pages.forEach((page, i) => {
    const text = `${label} · Page ${i + 1} of ${pages.length}`;
    const width = font.widthOfTextAtSize(text, size);
    // The default matches the footer line the other PDF layouts draw: 40pt side margin, 24pt from the bottom.
    page.drawText(text, { x: page.getWidth() - at.fromRight - width, y: at.fromBottom, size, font, color: rgb(0.39, 0.45, 0.55) });
  });
  return doc.save();
}
