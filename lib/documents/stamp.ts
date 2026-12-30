/** Prints one line at the foot of every page of a PDF ("Uncontrolled copy when printed ..."). The stored file is never changed. */
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { latin } from "./rules";

export async function stampPdf(bytes: Uint8Array | ArrayBuffer, line: string, options: { superseded?: boolean } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const text = latin(line);
  for (const page of pdf.getPages()) {
    const box = page.getCropBox();
    const turn = ((page.getRotation().angle % 360) + 360) % 360;
    const side = turn === 90 || turn === 270;
    const [w, h] = side ? [box.height, box.width] : [box.width, box.height];
    // x along and y up from the bottom left corner as the reader sees the page, turned into the page's own directions.
    const put = (x: number, y: number) =>
      turn === 90 ? { x: box.x + box.width - y, y: box.y + x } : turn === 180 ? { x: box.x + box.width - x, y: box.y + box.height - y } : turn === 270 ? { x: box.x + y, y: box.y + box.height - x } : { x: box.x + x, y: box.y + y };
    const draw = (t: string, size: number, y: number, color: ReturnType<typeof rgb>) => {
      const fits = Math.min(size, (size * (w - 24)) / Math.max(1, font.widthOfTextAtSize(t, size)));
      const width = font.widthOfTextAtSize(t, fits);
      page.drawRectangle({ ...put((w - width) / 2 - 4, y - 3), width: width + 8, height: fits + 5, color: rgb(1, 1, 1), opacity: 0.85, rotate: degrees(turn) });
      page.drawText(t, { ...put((w - width) / 2, y), size: fits, font, color, rotate: degrees(turn) });
    };
    draw(text, 8, 10, rgb(0.7, 0.1, 0.1));
    if (options.superseded) draw("SUPERSEDED", 16, h - 26, rgb(0.8, 0.1, 0.1));
  }
  return pdf.save();
}
