/**
 * Excel / CSV files for the staff and vendor imports: the templates, reading an uploaded file, and
 * the "problem rows" file. Server only (uses exceljs). Follows ERP1's CRM import (lib/crm/excel.ts).
 */
import "server-only";
import ExcelJS from "exceljs";
import { parseCsv } from "./csv";
import { ImportFileError } from "./errors";
import { STAFF_COLUMNS, MAX_STAFF_IMPORT_ROWS, isStaffExampleRow, type StaffRawRow } from "./staff";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES, rowsFromGrid, type ImportColumn, type SheetRow } from "./table";
import { MAX_VENDOR_IMPORT_ROWS, VENDOR_COLUMNS, isVendorExampleRow, type VendorRawRow } from "./vendors";

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };
const DROPDOWN_ROWS = 501;

async function toBytes(wb: ExcelJS.Workbook) {
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function headerRow(ws: ExcelJS.Worksheet) {
  const r = ws.getRow(1);
  r.font = { bold: true, color: { argb: "FFFFFFFF" } };
  r.fill = HEADER_FILL;
  r.alignment = { vertical: "middle", wrapText: true };
  r.height = 32;
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

const label = (c: ImportColumn) => (c.required ? `${c.header} *` : c.header);

interface TemplateSpec {
  sheet: string;
  columns: readonly ImportColumn[];
  howTo: [string, string][];
  /** Columns kept as text (digits must not be changed by Excel). */
  textKeys: string[];
  /** Dropdown values per column key (typing is still allowed). */
  lists: { key: string; heading: string; values: string[] }[];
}

async function buildTemplate(spec: TemplateSpec): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  const ws = wb.addWorksheet(spec.sheet);
  ws.columns = spec.columns.map((c) => ({ header: label(c), key: c.key, width: c.width }));
  headerRow(ws);
  ws.addRow(Object.fromEntries(spec.columns.map((c) => [c.key, c.example])));
  ws.getRow(2).font = { italic: true, color: { argb: "FF6B7280" } };
  for (const key of spec.textKeys) {
    const col = spec.columns.findIndex((c) => c.key === key);
    if (col >= 0) ws.getColumn(col + 1).numFmt = "@";
  }

  const help = wb.addWorksheet("How to fill");
  help.columns = [{ width: 26 }, { width: 90 }];
  help.addRow(["How to use this file", ""]);
  for (const l of spec.howTo) help.addRow(l);
  help.getRow(1).font = { bold: true, size: 14 };
  help.getColumn(2).alignment = { wrapText: true, vertical: "top" };

  const withValues = spec.lists.filter((l) => l.values.length);
  if (withValues.length) {
    const ls = wb.addWorksheet("Lists");
    ls.columns = withValues.map((l) => ({ header: l.heading, width: 28 }));
    headerRow(ls);
    const longest = Math.max(...withValues.map((l) => l.values.length));
    for (let i = 0; i < longest; i++) ls.addRow(withValues.map((l) => l.values[i] ?? ""));
    withValues.forEach((l, i) => {
      const col = spec.columns.findIndex((c) => c.key === l.key) + 1;
      if (!col) return;
      const letter = String.fromCharCode(65 + i);
      for (let r = 2; r <= DROPDOWN_ROWS; r++) {
        ws.getCell(r, col).dataValidation = { type: "list", allowBlank: true, showErrorMessage: false, formulae: [`Lists!$${letter}$2:$${letter}$${l.values.length + 1}`] };
      }
    });
  }
  const yesNo = (key: string) => {
    const col = spec.columns.findIndex((c) => c.key === key) + 1;
    if (!col) return;
    for (let r = 2; r <= DROPDOWN_ROWS; r++) ws.getCell(r, col).dataValidation = { type: "list", allowBlank: true, showErrorMessage: false, formulae: ['"Yes,No"'] };
  };
  yesNo("active");
  yesNo("isMsme");
  return toBytes(wb);
}

export interface StaffTemplateLists {
  departments: string[];
  branches: string[];
  designations: string[];
  authorities: string[];
}

/** The staff template: the right columns, one example row, a "How to fill" sheet and a Lists sheet with the organisation's own names. */
export function staffTemplate(lists: StaffTemplateLists): Promise<Uint8Array> {
  return buildTemplate({
    sheet: "Staff",
    columns: STAFF_COLUMNS,
    textKeys: [],
    howTo: [
      ["1", "Fill one person per row on the “Staff” sheet, starting on row 3. You can delete the grey example row (it is skipped if left in)."],
      ["2", "Only the Full name is required. A person already on the roster (same email, or same name when there is no email) is updated with the cells you fill in; empty cells leave what is stored as it is."],
      ["3", "Department, Branch, Designation and the Recommending Authorities must match the names on the “Lists” sheet exactly. Unknown names are NOT created: they show as problems, so add them in the Payment Desk first."],
      ["4", "Reporting manager: the person's name (or email) as it is on the roster or elsewhere in this file."],
      ["5", "Recommending authorities: the first one is pre-selected on the request form; with two, the person chooses. A second needs a first."],
      ["6", `Up to ${MAX_STAFF_IMPORT_ROWS} rows per file. Nothing is saved until every row is correct: if any row has a problem, nothing is imported. Save as .xlsx (or .csv), then upload it in Staff > Import.`],
    ],
    lists: [
      { key: "department", heading: "Department", values: lists.departments },
      { key: "branch", heading: "Branch", values: lists.branches },
      { key: "designation", heading: "Designation", values: lists.designations },
      { key: "firstAuthority", heading: "Recommending authority", values: lists.authorities },
      { key: "secondAuthority", heading: "Recommending authority (second)", values: lists.authorities },
    ],
  });
}

/** The vendor template. */
export function vendorTemplate(): Promise<Uint8Array> {
  return buildTemplate({
    sheet: "Vendors",
    columns: VENDOR_COLUMNS,
    textKeys: ["contactPhone", "gstin", "udyamNumber"],
    howTo: [
      ["1", "Fill one vendor per row on the “Vendors” sheet, starting on row 3. You can delete the grey example row (it is skipped if left in)."],
      ["2", "Only the Company name is required. A vendor already in the master (same GSTIN, else the same company name) is updated with the cells you fill in; empty cells leave what is stored as it is. Nothing is deleted."],
      ["3", "GSTIN: 15 characters in the GST format. Phone: 10 digits, optionally starting with +91. MSME and Active: Yes or No."],
      ["4", `Up to ${MAX_VENDOR_IMPORT_ROWS} rows per file. Nothing is saved until every row is correct: if any row has a problem, nothing is imported. Save as .xlsx (or .csv), then upload it in Vendors > Import.`],
    ],
    lists: [],
  });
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

function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Reads an uploaded .xlsx (the sheet with this name, else the first one) or .csv into a grid of text. Grid index i is file row i + 1. */
export async function readGrid(bytes: Uint8Array, fileName: string, sheetName: string): Promise<string[][]> {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new ImportFileError(IMPORT_TOO_BIG);
  if (/\.csv$/i.test(fileName)) return parseCsv(decodeCsv(bytes));
  if (!/\.xlsx$/i.test(fileName)) throw new ImportFileError("Please upload an Excel file (.xlsx) or a .csv file. If you have an older .xls file, open it in Excel and save it as .xlsx.");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new ImportFileError("This file couldn't be read. Please upload the Excel template (.xlsx), filled in and saved.");
  }
  const ws = wb.getWorksheet(sheetName) ?? wb.worksheets[0];
  if (!ws) throw new ImportFileError("The file has no sheets. Please use the template.");
  const grid: string[][] = [];
  const cols = Math.min(ws.columnCount, 40);
  const rowsCount = Math.min(ws.rowCount, 20000);
  for (let r = 1; r <= rowsCount; r++) {
    const row = ws.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= cols; c++) cells.push(cellText(row.getCell(c).value).trim());
    grid.push(cells);
  }
  return grid;
}

export async function readStaffFile(bytes: Uint8Array, fileName: string): Promise<{ rows: SheetRow<(typeof STAFF_COLUMNS)[number]["key"]>[]; skippedExample: boolean }> {
  const grid = await readGrid(bytes, fileName, "Staff");
  return rowsFromGrid(grid, STAFF_COLUMNS, { isExample: isStaffExampleRow, max: MAX_STAFF_IMPORT_ROWS, what: "staff members", sheetHint: "Fill them in from row 3 of the “Staff” sheet." });
}

export async function readVendorFile(bytes: Uint8Array, fileName: string): Promise<{ rows: SheetRow<(typeof VENDOR_COLUMNS)[number]["key"]>[]; skippedExample: boolean }> {
  const grid = await readGrid(bytes, fileName, "Vendors");
  return rowsFromGrid(grid, VENDOR_COLUMNS, { isExample: isVendorExampleRow, max: MAX_VENDOR_IMPORT_ROWS, what: "vendors", sheetHint: "Fill them in from row 3 of the “Vendors” sheet." });
}

/** Problem rows with their original values and the problems listed, to fix and upload again. */
export async function problemRowsWorkbook(kind: "staff" | "vendors", rows: { rowNo: number; raw: StaffRawRow | VendorRawRow; problems: string[] }[]): Promise<Uint8Array> {
  const columns: readonly ImportColumn[] = kind === "staff" ? STAFF_COLUMNS : VENDOR_COLUMNS;
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  const ws = wb.addWorksheet(kind === "staff" ? "Staff" : "Vendors");
  ws.columns = [...columns.map((c) => ({ header: label(c), key: c.key, width: c.width })), { header: "Problems (fix, then delete this column or leave it)", key: "__problems", width: 70 }];
  headerRow(ws);
  for (const r of rows) {
    const row = ws.addRow({ ...r.raw, __problems: r.problems.map((p) => p.replace(/^Row \d+: /, `Was row ${r.rowNo}: `)).join("\n") });
    row.getCell("__problems").font = { color: { argb: "FFB91C1C" } };
    row.getCell("__problems").alignment = { wrapText: true, vertical: "top" };
  }
  return toBytes(wb);
}
