/**
 * Turning a sheet (a grid of text, from Excel or CSV) into rows with known columns. Pure.
 * Shared by the staff and vendor imports.
 */
import { ImportFileError } from "./errors";

export interface ImportColumn<K extends string = string> {
  key: K;
  header: string;
  required: boolean;
  width: number;
  /** What the template's example row shows. */
  example: string;
  /** Other headings people use for the same thing (compared without case, spaces, punctuation). */
  aliases?: string[];
}

export type RawRow<K extends string = string> = Partial<Record<K, string>>;
export interface SheetRow<K extends string = string> {
  /** The row number in the file (the header is row 1). */
  rowNo: number;
  raw: RawRow<K>;
}

/** Kept under the 1 MB limit for uploads to the server. */
export const MAX_IMPORT_BYTES = 900 * 1024;
export const IMPORT_TOO_BIG = "The file is larger than 900 KB. Please remove any pictures or extra sheets, or split it into smaller files.";

const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)|\*/g, "").replace(/[^a-z0-9]/g, "");

/** Matches a header cell to a column, ignoring case, spaces, "*" and brackets. */
export function columnForHeader<K extends string>(header: string, columns: readonly ImportColumn<K>[]): K | null {
  const h = norm(header);
  if (!h) return null;
  for (const c of columns) {
    if (norm(c.header) === h || norm(c.key) === h || c.aliases?.some((a) => norm(a) === h)) return c.key;
  }
  return null;
}

/**
 * Reads a grid: row 1 is the header. Blank rows are skipped, row numbers stay the file's own.
 * The template's example row (when `isExample` says so) is skipped and reported.
 */
export function rowsFromGrid<K extends string>(
  grid: string[][],
  columns: readonly ImportColumn<K>[],
  opts: { isExample: (raw: RawRow<K>) => boolean; max: number; what: string; sheetHint: string },
): { rows: SheetRow<K>[]; skippedExample: boolean } {
  if (!grid.length) throw new ImportFileError("The file is empty. Please use the template.");
  const map = new Map<number, K>();
  grid[0].forEach((cell, col) => {
    const key = columnForHeader(cell, columns);
    if (key && ![...map.values()].includes(key)) map.set(col, key);
  });
  const missing = columns.filter((c) => c.required && ![...map.values()].includes(c.key)).map((c) => c.header);
  if (missing.length) throw new ImportFileError(`Some required columns are missing: ${missing.join(", ")}. Please use the template.`);

  const rows: SheetRow<K>[] = [];
  let skippedExample = false;
  for (let i = 1; i < grid.length; i++) {
    const raw: RawRow<K> = {};
    for (const [col, key] of map) {
      const t = (grid[i][col] ?? "").trim();
      if (t) raw[key] = t;
    }
    if (!Object.keys(raw).length) continue;
    if (opts.isExample(raw)) {
      skippedExample = true;
      continue;
    }
    rows.push({ rowNo: i + 1, raw });
  }
  if (!rows.length) throw new ImportFileError(`No ${opts.what} were found in the file. ${opts.sheetHint}`);
  if (rows.length > opts.max) throw new ImportFileError(`The file has ${rows.length} rows. Please import at most ${opts.max} at a time.`);
  return { rows, skippedExample };
}
