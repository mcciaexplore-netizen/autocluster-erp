/** The long-word breaker for the invoice PDF (issue #68): what it cuts, what it leaves, and that its width table is the real font's. */
import { createElement } from "react";
import { Document, Page, renderToBuffer, Text, View } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";
import { breakLongWords, textWidthPt } from "./break-long-words";
import { readPdf } from "./pdf-read";
import { registerFonts } from "./quotation-pdf";

const SIZE = 8;
const LONG = "ACDRI-PN-0000123456789-REVISION-B-SERIAL-9876543210ABCDEF";

describe("breakLongWords", () => {
  it("leaves text alone when every word fits, spaces and line breaks included", () => {
    for (const text of ["", "Calibration of a gauge", "two  spaces and\na line break\tand a tab", "ABC-1234567"]) expect(breakLongWords(text, SIZE, 180)).toBe(text);
  });

  it("cuts a word that is too wide into lines that fit, with nothing added and nothing lost", () => {
    const out = breakLongWords(LONG, SIZE, 100);
    const lines = out.split("\n");
    expect(lines.length).toBeGreaterThan(2);
    for (const l of lines) expect(textWidthPt(l, SIZE)).toBeLessThanOrEqual(100);
    expect(lines.join("")).toBe(LONG);
    // Greedy: every line but the last is as full as it can be (the next character would not fit).
    for (let i = 0; i < lines.length - 1; i++) expect(textWidthPt(lines[i] + lines[i + 1][0], SIZE)).toBeGreaterThan(100);
  });

  it("starts a long word on its own line and lets the words after it carry on, keeping the other words as they were", () => {
    expect(breakLongWords(`Calibration of part ${"Q".repeat(40)} for the lab`, SIZE, 100)).toMatch(/^Calibration of part\nQ+\nQ+\nQ+ for the lab$/);
    const two = breakLongWords(`${"A".repeat(30)} and ${"B".repeat(30)}`, SIZE, 90);
    expect(two.replace(/\s+/g, "")).toBe(`${"A".repeat(30)}and${"B".repeat(30)}`);
    // The pieces of each long word fit (the short word after a piece wraps by itself at its space, as any word does).
    expect(two.split("\n").map((l) => l.split(" ")[0]).every((piece) => textWidthPt(piece, SIZE) <= 90)).toBe(true);
  });

  it("counts a character it has no width for as a full em, and never splits a letter from its accent", () => {
    const marathi = "अ".repeat(30);
    expect(textWidthPt(marathi, SIZE)).toBe(30 * SIZE);
    const out = breakLongWords("e\u0301".repeat(40), SIZE, 40).split("\n");
    for (const l of out) expect(l.startsWith("\u0301")).toBe(false);
  });

  it("does nothing when there is no width to fit into", () => {
    expect(breakLongWords(LONG, SIZE, 0)).toBe(LONG);
    expect(breakLongWords(LONG, 0, 100)).toBe(LONG);
  });
});

describe("the width table is the embedded font's", () => {
  it("is never less than what the PDF prints, and within 4% of it", async () => {
    registerFonts();
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 -/.,()&%#@:;+=_";
    const texts = [LONG, alphabet, "WWWWWWWWWWMMMMMMMMMM", "iiiiiiiiiillllllllll1111111111", "Rs 1,000.00 (Demo) ABC-12/34"];
    const doc = createElement(
      Document,
      null,
      createElement(
        Page,
        { size: "A4", style: { padding: 20 } },
        ...texts.map((x, i) => createElement(View, { key: i, style: { width: 900 } }, createElement(Text, { style: { fontFamily: "Outfit", fontSize: SIZE } }, x))),
      ),
    );
    const r = await readPdf(new Uint8Array(await renderToBuffer(doc as Parameters<typeof renderToBuffer>[0])));
    // One line per text, in order down the page.
    const lines = [...new Set(r.runs.map((q) => q.y))].sort((a, b) => a - b).map((y) => r.runs.filter((q) => q.y === y));
    expect(lines).toHaveLength(texts.length);
    texts.forEach((text, i) => {
      const printed = lines[i].reduce((sum, q) => sum + q.w, 0);
      const estimate = textWidthPt(text, SIZE);
      expect(estimate, text).toBeGreaterThanOrEqual(printed * 0.999);
      expect(estimate, text).toBeLessThanOrEqual(printed * 1.04);
    });
  }, 60_000);
});
