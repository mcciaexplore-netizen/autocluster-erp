/**
 * A word that is longer than its column (a part number with no spaces) is not broken by react-pdf: it runs on into the next column
 * (issue #68). react-pdf can only add a hyphen at a break inside a word, and a hyphen in a part number reads as part of the number, so the
 * long word is cut here instead, onto lines of its own that fit, with no character added. The width of every character comes from the
 * embedded Outfit Regular font (lib/pdf/fonts.generated.ts outfit400), so the lines fit the column; kerning is ignored, which makes
 * each width a little more than the real one (never less), so nothing runs over. lib/pdf/break-long-words.test.ts checks the table
 * against what a PDF really prints, so a change of font is noticed. Free of Next.js and react-pdf imports.
 */

/** The advance width of each printable ASCII character (space to ~) in Outfit Regular, in thousandths of an em. */
const ADVANCE_1000: readonly number[] = [
  208, 261, 400, 640, 588, 660, 659, 237, 303, 302, 490, 542, 275, 461, 290, 390, 656, 347, 541, 538, 598, 541, 564, 525, 550, 564, 271, 269, 542, 542, 542, 505, 750, 696, 623, 688,
  740, 590, 566, 773, 706, 258, 495, 666, 552, 839, 710, 794, 606, 817, 630, 555, 625, 683, 688, 981, 691, 665, 583, 338, 390, 338, 453, 505, 281, 582, 582, 489, 582, 536, 399, 579,
  548, 224, 230, 498, 222, 855, 548, 566, 582, 583, 419, 427, 368, 516, 511, 750, 504, 514, 447, 323, 278, 323, 542,
];
/** A character the table does not have (another script, a symbol) is counted as a full em, which is wider than any letter here. */
const FULL_EM = 1000;

const widthUnits = (grapheme: string): number => {
  let units = 0;
  for (const ch of grapheme) {
    const c = ch.codePointAt(0) ?? 0;
    units += c >= 32 && c <= 126 ? ADVANCE_1000[c - 32] : c >= 0x300 && c <= 0x36f ? 0 : FULL_EM;
  }
  return units;
};

const SEGMENTER = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const graphemes = (text: string): string[] => (SEGMENTER ? [...SEGMENTER.segment(text)].map((x) => x.segment) : [...text]);

/** About how wide this text is when printed at this size, in points (a little more than the real width). */
export const textWidthPt = (text: string, size: number): number => (graphemes(text).reduce((sum, g) => sum + widthUnits(g), 0) * size) / 1000;

/**
 * The text, with every word that is wider than `maxWidth` points cut into lines that fit: each such word starts on a new line and its
 * pieces are separated by line breaks. Every other word, and every space and line break, is left exactly as it was. Nothing is added or
 * removed from the words themselves, so joining the lines back gives the same word; the only change outside them is that the space just
 * before a cut word is replaced by the line break.
 */
export function breakLongWords(text: string, size: number, maxWidth: number): string {
  if (!text || !(maxWidth > 0) || !(size > 0)) return text;
  const parts = text.split(/(\s+)/); // words at even places, the spaces between them at odd places
  let out = "";
  parts.forEach((part, i) => {
    if (i % 2 === 1 || !part || textWidthPt(part, size) <= maxWidth) {
      out += part;
      return;
    }
    const lines: string[] = [];
    let line = "";
    let width = 0;
    for (const g of graphemes(part)) {
      const w = (widthUnits(g) * size) / 1000;
      if (line && width + w > maxWidth) {
        lines.push(line);
        line = "";
        width = 0;
      }
      line += g;
      width += w;
    }
    if (line) lines.push(line);
    // The word starts on a line of its own (what came before it on the line is closed, without its trailing space).
    out = out.replace(/[ \t]+$/, "");
    if (out && !out.endsWith("\n")) out += "\n";
    out += lines.join("\n");
  });
  return out;
}
