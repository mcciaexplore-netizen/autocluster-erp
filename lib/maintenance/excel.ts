/** Maintenance's Excel files: the machine import template, reading an import file (.xlsx or .csv), and the problem rows. Server only (exceljs). */
import "server-only";
import ExcelJS from "exceljs";
import { UserFacingError } from "@/db/quote-writer";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES } from "@/lib/crm/import";
import { parseCsv } from "./csv";
import { columnForHeader, EXAMPLE_ROW, IMPORT_COLUMNS, isExampleRow, type CheckedRow, type ImportKey, type RawRow } from "./import";
import { LIMIT } from "./limits";

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };

function head(ws: ExcelJS.Worksheet) {
  const r = ws.getRow(1);
  r.font = { bold: true, color: { argb: "FFFFFFFF" } };
  r.fill = HEADER_FILL;
  r.alignment = { vertical: "middle", wrapText: true };
  r.height = 34;
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

const headerOf = (c: (typeof IMPORT_COLUMNS)[number]) => ("required" in c && c.required ? `${c.header} *` : c.header);

/** The template: the right columns, one made-up example row, a "How to fill" sheet and a "Lists" sheet. */
export async function equipmentImportTemplate(lists: { departments: { code: string; name: string }[]; facilities: { name: string; deptCode: string }[] }): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  const ws = wb.addWorksheet("Machines");
  ws.columns = IMPORT_COLUMNS.map((c) => ({ header: headerOf(c), key: c.key, width: c.width }));
  head(ws);
  ws.addRow(Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, EXAMPLE_ROW[c.key] ?? ""])));
  ws.getRow(2).font = { italic: true, color: { argb: "FF6B7280" } };
  // Dates and IDs stay as typed (Excel would turn 01-02-2026 into a date of its own).
  for (const key of ["equipmentId", "serialNo", "purchaseDate", "lastCalibratedOn", "nextDueOn"] as ImportKey[]) ws.getColumn(IMPORT_COLUMNS.findIndex((c) => c.key === key) + 1).numFmt = "@";

  const help = wb.addWorksheet("How to fill");
  help.columns = [{ width: 8 }, { width: 100 }];
  const lines: [string, string][] = [
    ["How to use this file", ""],
    ["1", "Fill one machine per row on the “Machines” sheet, starting on row 3. The grey example row is skipped if it is left in."],
    ["2", "Columns marked * are required. Leave Equipment ID empty to take the next ID from the pattern in Settings > Maintenance."],
    ["3", "Department: its code or name, as on the “Lists” sheet. Rate-card facility: the facility's name in Settings > Quotations (only that department's)."],
    ["4", "Dates are written dd-mm-yyyy, for example 31-03-2027. Calibration needed: Yes or No (empty means Yes)."],
    ["5", "If you give the last calibration date, the due date is worked out from the interval unless you write a due date yourself."],
    ["6", `Up to ${LIMIT.importRows} machines per file. A file saved as CSV from Excel works too. Nothing is saved until you check the preview and press Import.`],
  ];
  for (const l of lines) help.addRow(l);
  help.getRow(1).font = { bold: true, size: 14 };
  help.getColumn(2).alignment = { wrapText: true, vertical: "top" };

  const ls = wb.addWorksheet("Lists");
  const cols: [string, string[]][] = [
    ["Department", lists.departments.map((d) => `${d.code} (${d.name})`)],
    ["Rate-card facility", lists.facilities.map((f) => `${f.name} (${f.deptCode})`)],
    ["Calibration needed", ["Yes", "No"]],
  ];
  ls.columns = cols.map(([h]) => ({ header: h, width: 34 }));
  head(ls);
  const longest = Math.max(...cols.map(([, v]) => v.length));
  for (let i = 0; i < longest; i++) ls.addRow(cols.map(([, v]) => v[i] ?? ""));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return v.result instanceof Date ? v.result.toISOString().slice(0, 10) : String(v.result ?? "");
    if ("error" in v) return "";
  }
  return String(v);
}

function toRows(table: string[][]): { rows: { rowNo: number; raw: RawRow }[]; skippedExample: boolean } {
  const map = new Map<number, ImportKey>();
  (table[0] ?? []).forEach((h, col) => {
    const key = columnForHeader(h ?? "");
    if (key && ![...map.values()].includes(key)) map.set(col, key);
  });
  const missing = IMPORT_COLUMNS.filter((c) => "required" in c && c.required && ![...map.values()].includes(c.key)).map((c) => c.header);
  if (missing.length) throw new UserFacingError(`Some required columns are missing: ${missing.join(", ")}. Please use the template.`);
  const rows: { rowNo: number; raw: RawRow }[] = [];
  let skippedExample = false;
  table.forEach((cells, i) => {
    if (i === 0) return;
    const raw: RawRow = {};
    for (const [col, key] of map) {
      const t = (cells[col] ?? "").trim();
      if (t) raw[key] = t;
    }
    if (!Object.keys(raw).length) return;
    if (isExampleRow(raw)) {
      skippedExample = true;
      return;
    }
    rows.push({ rowNo: i + 1, raw });
  });
  if (!rows.length) throw new UserFacingError("No machines were found in the file. Fill them in from row 3 of the “Machines” sheet.");
  if (rows.length > LIMIT.importRows) throw new UserFacingError(`The file has ${rows.length} rows. Please import at most ${LIMIT.importRows} at a time.`);
  return { rows, skippedExample };
}

/** Reads an .xlsx ("Machines" sheet, or the first sheet) or a .csv file. Row numbers are the row numbers in the file. */
export async function readEquipmentImportFile(bytes: Uint8Array, fileName: string): Promise<{ rows: { rowNo: number; raw: RawRow }[]; skippedExample: boolean }> {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new UserFacingError(IMPORT_TOO_BIG);
  if (/\.csv$/i.test(fileName)) return toRows(parseCsv(new TextDecoder("utf-8").decode(bytes)));
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new UserFacingError("This file couldn't be read. Please upload the Excel template (.xlsx) or a .csv file, filled in and saved.");
  }
  const ws = wb.getWorksheet("Machines") ?? wb.worksheets[0];
  if (!ws) throw new UserFacingError("The file has no sheets. Please use the template.");
  const table: string[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, rowNo) => {
    const cells: string[] = [];
    for (let c = 1; c <= Math.max(row.cellCount, IMPORT_COLUMNS.length); c++) cells.push(cellText(row.getCell(c).value));
    table[rowNo - 1] = cells;
  });
  for (let i = 0; i < table.length; i++) table[i] ??= [];
  return toRows(table);
}

/** Problem rows with their original values and the problems listed, to fix and upload again. */
export async function equipmentProblemRowsWorkbook(rows: CheckedRow[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  const ws = wb.addWorksheet("Machines");
  ws.columns = [...IMPORT_COLUMNS.map((c) => ({ header: headerOf(c), key: c.key, width: c.width })), { header: "Problems (fix them; this column is ignored on import)", key: "__problems", width: 70 }];
  head(ws);
  for (const r of rows) {
    const row = ws.addRow({ ...r.raw, __problems: r.problems.map((p) => p.replace(/^Row \d+: /, `Was row ${r.rowNo}: `)).join("\n") });
    row.getCell("__problems").font = { color: { argb: "FFB91C1C" } };
    row.getCell("__problems").alignment = { wrapText: true, vertical: "top" };
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
