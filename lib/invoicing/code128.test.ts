import { describe, expect, it } from "vitest";
import { code128Bars, code128Problem, code128Values, code128Widths, decodeWidths, MAX_CODE128_CHARS, PATTERNS, START_B, STOP } from "./code128";

/**
 * Known encodings: these width strings were made by an independent Code 128 encoder (the bwip-js library, run once outside this project)
 * for the same texts, and the table was also checked against it for 600 random texts that use every one of the 103 data symbols.
 */
const KNOWN: [string, string][] = [
  ["A", "2112141113231311232331112"],
  ["PJJ123C", "2112143131211121331121331232212232112211321313213113212331112"],
  ["Hello 123", "2112142311131122142211142211141341112122221232212232112211324113112331112"],
];

describe("Code 128 table", () => {
  it("has 107 different patterns of 11 modules (13 for the stop symbol)", () => {
    expect(PATTERNS).toHaveLength(107);
    expect(new Set(PATTERNS).size).toBe(107);
    PATTERNS.slice(0, 106).forEach((p) => {
      expect(p).toHaveLength(6);
      expect([...p].reduce((s, d) => s + Number(d), 0), p).toBe(11);
    });
    expect(PATTERNS[STOP]).toBe("2331112");
    expect([...PATTERNS[STOP]].reduce((s, d) => s + Number(d), 0)).toBe(13);
  });

  it("follows the parity rule of the standard: the bars of a symbol add up to an even number of modules", () => {
    PATTERNS.slice(0, 106).forEach((p, v) => {
      const bars = Number(p[0]) + Number(p[2]) + Number(p[4]);
      expect(bars % 2, `symbol ${v} (${p})`).toBe(0);
    });
  });

  it("has the start symbols of the standard", () => {
    expect(PATTERNS[103]).toBe("211412");
    expect(PATTERNS[104]).toBe("211214");
    expect(PATTERNS[105]).toBe("211232");
    expect(START_B).toBe(104);
  });
});

describe("Code 128 encoding", () => {
  it("encodes 'A' as start B, 'A', the check symbol and the stop symbol", () => {
    // 'A' is value 33; the check symbol is (104 + 1 x 33) mod 103 = 34.
    expect(code128Values("A")).toEqual([104, 33, 34, 106]);
    expect(code128Widths("A").join("")).toBe(PATTERNS[104] + PATTERNS[33] + PATTERNS[34] + PATTERNS[106]);
  });

  it.each(KNOWN)("gives the same widths as the independent encoder for %s", (text, widths) => {
    expect(code128Widths(text).join("")).toBe(widths);
  });

  it("can be read back: what is drawn decodes to the same text with a correct check symbol", () => {
    const texts = ["A", "PJJ123C", "Hello 123", " ~!", "2c3e8a1f0b9d47e5a6c1d2e3f405162738495a6b7c8d9e0f1a2b3c4d5e6f7081", "x".repeat(MAX_CODE128_CHARS)];
    for (const t of texts) {
      const d = decodeWidths(code128Widths(t));
      expect(d.text).toBe(t);
      expect(d.checkOk).toBe(true);
    }
  });

  it("notices a damaged code: a wrong check symbol is reported", () => {
    const values = code128Values("INVOICE-1");
    const bad = code128Widths("INVOICE-1");
    // Every symbol before the stop symbol is 6 widths wide; swap the check symbol for the pattern of the next value.
    const other = [...PATTERNS[(values[values.length - 2] + 1) % 103]].map(Number);
    bad.splice(6 * (values.length - 2), 6, ...other);
    expect(decodeWidths(bad).checkOk).toBe(false);
  });

  it("makes the bars as [position, width] and a total width of 11 modules per symbol and 13 for the stop", () => {
    const { bars, modules } = code128Bars("A");
    expect(modules).toBe(11 * 3 + 13);
    expect(bars[0]).toEqual([0, 2]);
    expect(bars.at(-1)![0] + bars.at(-1)![1]).toBe(modules);
    expect(bars.every(([x, w]) => x >= 0 && w >= 1)).toBe(true);
  });
});

describe("Code 128 limits", () => {
  it("refuses empty text, text that is too long and signs it cannot hold", () => {
    expect(code128Problem("")).toMatch(/nothing/);
    expect(code128Problem("x".repeat(MAX_CODE128_CHARS + 1))).toMatch(/up to 80/);
    expect(code128Problem("a\tb")).toMatch(/letters, digits/);
    expect(code128Problem("é")).toMatch(/letters, digits/);
    expect(code128Problem("Ok 1-2/3")).toBeNull();
    expect(() => code128Widths("é")).toThrow();
  });
});
