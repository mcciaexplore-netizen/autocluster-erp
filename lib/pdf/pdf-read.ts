/**
 * Test support: reads back what a react-pdf page printed (text with its position and width, where the pictures went, the widths of the rules)
 * so a layout can be checked in a test. It understands only what react-pdf writes: one `Tm` and one `TJ` per line of text, hex strings in
 * two-byte codes, and a `ToUnicode` map in every font. Positions are in points from the TOP LEFT of the page (y grows downwards).
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream, type PDFObject } from "pdf-lib";

export interface TextRun {
  page: number;
  text: string;
  x: number;
  y: number;
  /** The width the line takes, from the font's own widths. */
  w: number;
  size: number;
}

export interface Picture {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfRead {
  pages: number;
  width: number;
  height: number;
  runs: TextRun[];
  pictures: Picture[];
  /** Every line width set by a `w` operator, in the order drawn (a border of width b is stroked at 2b and clipped to half). */
  ruleWidths: number[];
  /** Every point of every drawn path, so a frame or a box can be found by its corners. */
  points: { page: number; x: number; y: number }[];
}

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];

interface FontInfo {
  unicode: Map<number, string>;
  widths: Map<number, number>;
  dw: number;
}

/** UTF-16 hex to text. A ligature is several code units in one entry, written with a space between them: <0074 0074>. */
const utf16 = (hex: string): string => {
  const h = hex.replace(/\s/g, "");
  let out = "";
  for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
  return out;
};

function parseToUnicode(src: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of src.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F\s]+)>/g)) map.set(parseInt(m[1], 16), utf16(m[2]));
  for (const block of src.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F\s]+>)/g)) {
      const lo = parseInt(m[1], 16);
      const hi = parseInt(m[2], 16);
      if (m[3].startsWith("[")) [...m[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].forEach((d, i) => map.set(lo + i, utf16(d[1])));
      else for (let c = lo; c <= hi; c++) map.set(c, String.fromCharCode(parseInt(m[3].slice(1, -1).replace(/\s/g, ""), 16) + (c - lo)));
    }
  }
  return map;
}

function streamText(doc: PDFDocument, obj: PDFObject | undefined): string {
  const s = obj instanceof PDFRef ? doc.context.lookup(obj) : obj;
  return s instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(s).decode()).toString("latin1") : "";
}

function fontInfo(doc: PDFDocument, f: PDFDict): FontInfo {
  const info: FontInfo = { unicode: parseToUnicode(streamText(doc, f.get(PDFName.of("ToUnicode")))), widths: new Map(), dw: 1000 };
  const desc = f.lookup(PDFName.of("DescendantFonts"));
  const cid = desc instanceof PDFArray ? doc.context.lookup(desc.get(0), PDFDict) : null;
  if (cid) {
    const dw = cid.lookup(PDFName.of("DW"));
    if (dw instanceof PDFNumber) info.dw = dw.asNumber();
    const w = cid.lookup(PDFName.of("W"));
    if (w instanceof PDFArray) {
      const items = w.asArray().map((o) => (o instanceof PDFRef ? doc.context.lookup(o) : o));
      for (let i = 0; i < items.length; ) {
        const first = items[i];
        const second = items[i + 1];
        if (!(first instanceof PDFNumber)) break;
        if (second instanceof PDFArray) {
          second.asArray().forEach((n, k) => info.widths.set(first.asNumber() + k, (n as PDFNumber).asNumber()));
          i += 2;
        } else if (second instanceof PDFNumber && items[i + 2] instanceof PDFNumber) {
          for (let c = first.asNumber(); c <= second.asNumber(); c++) info.widths.set(c, (items[i + 2] as PDFNumber).asNumber());
          i += 3;
        } else break;
      }
    }
  }
  return info;
}

const TOKEN = /\[[^\]]*\]|<[0-9a-fA-F\s]*>|\/[^\s[\]<>/()]+|\([^)]*\)|[^\s[\]<>/()]+/g;

export async function readPdf(bytes: Uint8Array): Promise<PdfRead> {
  const doc = await PDFDocument.load(bytes);
  const out: PdfRead = { pages: doc.getPageCount(), width: doc.getPage(0).getWidth(), height: doc.getPage(0).getHeight(), runs: [], pictures: [], ruleWidths: [], points: [] };
  doc.getPages().forEach((page, pageNo) => {
    const H = page.getHeight();
    const res = page.node.Resources();
    const fontDict = res?.lookupMaybe(PDFName.of("Font"), PDFDict);
    const xobj = res?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const fonts = new Map<string, FontInfo>();
    if (fontDict) for (const [k, v] of fontDict.entries()) fonts.set(k.decodeText(), fontInfo(doc, doc.context.lookup(v, PDFDict)));
    const images = new Set<string>();
    if (xobj) for (const [k, v] of xobj.entries()) {
      const o = doc.context.lookup(v);
      if (o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype"))?.toString() === "/Image") images.add(k.decodeText());
    }
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    const src = refs.map((r) => streamText(doc, r)).join("\n");
    let gs = { ctm: [1, 0, 0, 1, 0, 0] as M, font: "", size: 0 };
    const stack: (typeof gs)[] = [];
    let tm: M = [1, 0, 0, 1, 0, 0];
    let operands: string[] = [];
    const at = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const top = (x: number, y: number): [number, number] => [x, H - y];
    for (const t of src.match(TOKEN) ?? []) {
      // An operator is a word (q, cm, Tf, TJ, T*); an operand is a number, a name, a string or an array.
      if (/^[A-Za-z'"*]/.test(t)) {
        const num = (i: number) => Number(operands[i]);
        switch (t) {
          case "q": stack.push({ ...gs }); break;
          case "Q": gs = stack.pop() ?? gs; break;
          case "cm": gs.ctm = mul([num(0), num(1), num(2), num(3), num(4), num(5)], gs.ctm); break;
          case "Tf": gs.font = operands[0].slice(1); gs.size = num(1); break;
          case "Tm": tm = [num(0), num(1), num(2), num(3), num(4), num(5)]; break;
          case "w": out.ruleWidths.push(num(0)); break;
          case "m": case "l": { const [x, y] = at(gs.ctm, num(0), num(1)); const [tx, ty] = top(x, y); out.points.push({ page: pageNo, x: tx, y: ty }); break; }
          case "Do": {
            if (images.has(operands[0].slice(1))) {
              const [x0, y0] = at(gs.ctm, 0, 0);
              const [x1, y1] = at(gs.ctm, 1, 1);
              const [ax, ay] = top(Math.min(x0, x1), Math.max(y0, y1));
              out.pictures.push({ page: pageNo, x: ax, y: ay, w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
            }
            break;
          }
          case "TJ": {
            const f = fonts.get(gs.font);
            if (!f) break;
            let text = "";
            let width = 0;
            for (const item of operands[0].matchAll(/<([0-9a-fA-F\s]*)>|(-?[\d.]+)/g)) {
              if (item[1] !== undefined) {
                const hex = item[1].replace(/\s/g, "");
                for (let i = 0; i + 3 < hex.length + 1; i += 4) {
                  const code = parseInt(hex.slice(i, i + 4), 16);
                  text += f.unicode.get(code) ?? "";
                  width += ((f.widths.get(code) ?? f.dw) / 1000) * gs.size;
                }
              } else width -= (Number(item[2]) / 1000) * gs.size;
            }
            const [px, py] = at(gs.ctm, tm[4], tm[5]);
            const [x, y] = top(px, py);
            out.runs.push({ page: pageNo, text, x, y, w: width, size: gs.size });
            break;
          }
          default: break;
        }
        operands = [];
      } else operands.push(t);
    }
  });
  return out;
}

/** Runs whose boxes overlap (the last pair found first). A run is as tall as its font size, standing on its baseline. */
export function overlapping(runs: TextRun[]): [TextRun, TextRun][] {
  const hits: [TextRun, TextRun][] = [];
  const box = (r: TextRun) => ({ l: r.x, r: r.x + r.w, t: r.y - r.size * 0.75, b: r.y + r.size * 0.2 });
  for (let i = 0; i < runs.length; i++)
    for (let j = i + 1; j < runs.length; j++) {
      if (runs[i].page !== runs[j].page || !runs[i].text.trim() || !runs[j].text.trim()) continue;
      const a = box(runs[i]);
      const b = box(runs[j]);
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) hits.push([runs[i], runs[j]]);
    }
  return hits;
}

/** Every font's ToUnicode map in the file, as text. A glyph that stands for two letters is written `<0074 0074>` (a joined "tt"). */
export async function toUnicodeMaps(pdf: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdf);
  let out = "";
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    try {
      const text = Buffer.from(decodePDFRawStream(obj).decode()).toString("latin1");
      if (text.includes("beginbfchar") || text.includes("beginbfrange")) out += text + "\n";
    } catch {
      /* not a stream we can read: not a font map */
    }
  }
  return out;
}
