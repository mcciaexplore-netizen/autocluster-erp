/**
 * Code 128 (code set B), drawn by ourselves: the invoice PDF prints the e-invoice number (IRN) as a barcode and there is no barcode
 * library in the project. Code set B covers every letter, digit and sign of a normal text (space to "~"), which is all an IRN has.
 *
 * A symbol is 11 modules wide: 3 bars and 3 spaces (the stop symbol is 13 modules, 4 bars and 3 spaces). `PATTERNS[v]` lists the widths
 * in modules, bar first, then space, bar, space ... The whole code is: start B (value 104), the characters (value = ASCII code - 32),
 * a check symbol ((104 + sum of position x value) mod 103), the stop symbol, and a quiet zone of at least 10 modules on both sides.
 */

/** The 107 patterns of the Code 128 standard: values 0 to 102, then start A (103), start B (104), start C (105) and the stop symbol (106). */
export const PATTERNS: readonly string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

export const START_B = 104;
export const STOP = 106;

/** The most an IRN-sized text may be (an IRN is 64 characters); longer texts are refused, not cut. */
export const MAX_CODE128_CHARS = 80;

/** Whether this text can be drawn: 1 to 80 characters, each from space to "~". */
export function code128Problem(text: string): string | null {
  if (!text) return "There is nothing to draw as a barcode.";
  if (text.length > MAX_CODE128_CHARS) return `A barcode can hold up to ${MAX_CODE128_CHARS} characters.`;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) return "A barcode can only hold letters, digits and the usual signs.";
  }
  return null;
}

/** The symbol values of a text: start B, one value per character, the check symbol, the stop symbol. */
export function code128Values(text: string): number[] {
  const problem = code128Problem(text);
  if (problem) throw new Error(problem);
  const values = [...text].map((ch) => ch.charCodeAt(0) - 32);
  let sum = START_B;
  values.forEach((v, i) => (sum += (i + 1) * v));
  return [START_B, ...values, sum % 103, STOP];
}

/** The widths, in modules, of every bar and space of the code (bar first), without the quiet zone. */
export function code128Widths(text: string): number[] {
  return code128Values(text).flatMap((v) => [...PATTERNS[v]].map(Number));
}

/** The bars as [x, width] pairs in modules from the left edge of the code (the quiet zone is not included), and the total width in modules. */
export function code128Bars(text: string): { bars: [number, number][]; modules: number } {
  const widths = code128Widths(text);
  const bars: [number, number][] = [];
  let x = 0;
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push([x, w]);
    x += w;
  });
  return { bars, modules: x };
}

/** Reads the symbol values back from widths (used by the tests to prove that what is drawn can be read, and by nothing else). */
export function decodeWidths(widths: readonly number[]): { text: string; checkOk: boolean } {
  const symbols: number[] = [];
  let i = 0;
  while (i < widths.length) {
    const len = widths.length - i === 7 ? 7 : 6;
    const chunk = widths.slice(i, i + len).join("");
    const v = PATTERNS.indexOf(chunk);
    if (v < 0) throw new Error(`Not a Code 128 symbol: ${chunk}`);
    symbols.push(v);
    i += len;
  }
  if (symbols[0] !== START_B || symbols[symbols.length - 1] !== STOP) throw new Error("This is not code set B.");
  const data = symbols.slice(1, -2);
  const check = symbols[symbols.length - 2];
  let sum = START_B;
  data.forEach((v, k) => (sum += (k + 1) * v));
  return { text: data.map((v) => String.fromCharCode(v + 32)).join(""), checkOk: sum % 103 === check };
}
