/**
 * Helpers for the PDF tests and for scripts/payadv-render-test-pdf.tsx. Not used by the app.
 *
 * Reading a PDF back: react-pdf writes one Flate-compressed content stream per page, and its built-in
 * Helvetica emits text as hexadecimal TJ operands. This is the same technique the original app's render
 * tests use; it is not a general PDF parser.
 */
import { deflateSync, inflateSync } from "node:zlib";
import type { PdfOrg } from "./types";

function contentStreams(buffer: Buffer): string[] {
  const out: string[] = [];
  for (const match of buffer.toString("latin1").matchAll(/<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    if (match[1].includes("/FlateDecode")) {
      try {
        out.push(inflateSync(Buffer.from(match[2], "latin1")).toString("latin1"));
      } catch {
        // Not a zlib stream we can read (a font or image): not a page.
      }
    }
  }
  return out;
}

/** The text of each page that has any, in reading order, whitespace collapsed. */
export function pageTexts(buffer: Buffer): string[] {
  return contentStreams(buffer)
    .map((stream) =>
      Array.from(stream.matchAll(/\[([^\]]*)\]\s*TJ/g), (operation) =>
        Array.from(operation[1].matchAll(/<([\da-f]+)>/gi), (text) => Buffer.from(text[1], "hex").toString("latin1")).join(""),
      )
        .join("\n")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

/** Every font size (Tf operand) used anywhere in the document. */
export function fontSizes(buffer: Buffer): Set<number> {
  const sizes = new Set<number>();
  for (const stream of contentStreams(buffer)) for (const match of stream.matchAll(/\/F\d+\s+([\d.]+)\s+Tf/g)) sizes.add(Number(match[1]));
  return sizes;
}

/** Number of pages in the document. */
export function pageCount(buffer: Buffer): number {
  return (buffer.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

/** Number of images drawn in the document (a logo). */
export function imageCount(buffer: Buffer): number {
  return (buffer.toString("latin1").match(/\/Subtype\s*\/Image\b/g) ?? []).length;
}

let crcTable: Uint32Array | null = null;
function crc32(bytes: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * A small valid PNG wordmark-like logo (a solid block with a few light bars), wide like a real wordmark.
 * Different colours give different organisations different logos.
 */
export function makeTestLogoPng(color: [number, number, number] = [11, 31, 58], width = 252, height = 60): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3); // filter byte 0 + RGB
    for (let x = 0; x < width; x += 1) {
      const bar = y > height * 0.35 && y < height * 0.65 && (x % 36) < 24 && x > 12 && x < width - 12;
      const [r, g, b] = bar ? [235, 240, 245] : color;
      row[1 + x * 3] = r;
      row[2 + x * 3] = g;
      row[3 + x * 3] = b;
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Two fake organisations for tests and the sample script. Nothing here is a real organisation. */
export const ORG_ALPHA: PdfOrg = {
  name: "Alpha Traders Association",
  letterheadTitle: "Alpha Traders Association of Commerce and Industry",
  address: "12 Market Road, Alphaville 400 001.",
  formNumber: "ATA / FIN / PAD / 007",
  logo: { data: makeTestLogoPng([11, 31, 58]), format: "png" },
};

export const ORG_BETA: PdfOrg = {
  name: "Beta Welfare Society",
  letterheadTitle: null,
  address: "44 Lake View Lane, Betapur 500 002.",
  formNumber: null,
  logo: { data: makeTestLogoPng([120, 40, 20]), format: "png" },
};
