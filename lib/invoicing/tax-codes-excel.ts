/** Reads an uploaded .xlsx of items and tariff codes (see lib/invoicing/tax-codes.ts). Server only (uses exceljs). */
import "server-only";
import ExcelJS from "exceljs";
import { UserFacingError } from "@/db/quote-writer";
import { fieldForHeading, MAX_TAX_IMPORT_BYTES, MAX_TAX_IMPORT_ROWS, TAX_IMPORT_TOO_BIG, type ImportField, type RawTaxRow } from "@/lib/invoicing/tax-codes";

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

/**
 * Reads the first sheet that has a description column and a code column in its first row. Row numbers are the Excel row numbers.
 * A cell is read as text, so a code typed as a number keeps its digits.
 */
export async function readTaxCodeSheet(bytes: Uint8Array): Promise<{ rows: { rowNo: number; raw: RawTaxRow }[]; sheet: string }> {
  if (bytes.byteLength > MAX_TAX_IMPORT_BYTES) throw new UserFacingError(TAX_IMPORT_TOO_BIG);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new UserFacingError("This file couldn't be read. Please upload an Excel file (.xlsx), saved from Excel.");
  }
  if (!wb.worksheets.length) throw new UserFacingError("The file has no sheets.");
  for (const ws of wb.worksheets) {
    const map = new Map<number, ImportField>();
    ws.getRow(1).eachCell((cell, col) => {
      const f = fieldForHeading(cellText(cell.value));
      if (f && ![...map.values()].includes(f)) map.set(col, f);
    });
    const fields = [...map.values()];
    if (!fields.includes("name") || !fields.includes("code")) continue;
    const rows: { rowNo: number; raw: RawTaxRow }[] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
      if (rowNo === 1) return;
      const raw: RawTaxRow = {};
      for (const [col, f] of map) {
        const t = cellText(row.getCell(col).value).trim();
        if (t) raw[f] = t;
      }
      if (Object.keys(raw).length) rows.push({ rowNo, raw });
    });
    if (!rows.length) throw new UserFacingError("The sheet has a heading row but no items under it.");
    if (rows.length > MAX_TAX_IMPORT_ROWS) throw new UserFacingError(`The file has ${rows.length} rows. Please import at most ${MAX_TAX_IMPORT_ROWS} at a time.`);
    return { rows, sheet: ws.name };
  }
  throw new UserFacingError("No sheet has a heading row with a description column (for example Item description) and a code column (for example Tariff head). Please check the first row of the sheet.");
}
