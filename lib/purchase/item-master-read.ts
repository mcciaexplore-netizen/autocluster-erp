/** Reads the item master file (Excel .xlsx or CSV) into rows of text. Server only (exceljs). Nothing is stored. */
import "server-only";
import ExcelJS from "exceljs";
import { UserFacingError } from "@/db/quote-writer";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES } from "@/lib/crm/import";
import { MASTER_COLUMNS, MAX_MASTER_ROWS, parseCsv, rowsFromTable, type MasterRow } from "./item-master";

/** One cell as the text a person sees. A number is written without a decimal point when it is whole, so a tariff number typed as a number stays digits. */
function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as unknown as { text?: string; richText?: { text: string }[]; result?: ExcelJS.CellValue; hyperlink?: string };
    if (o.richText) return o.richText.map((t) => t.text).join("");
    if (typeof o.text === "string") return o.text;
    if (o.result != null) return cellText(o.result);
  }
  return "";
}

export async function readMasterFile(fileName: string, bytes: Uint8Array): Promise<MasterRow[]> {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new UserFacingError(IMPORT_TOO_BIG);
  let table: string[][] = [];
  if (/\.csv$/i.test(fileName)) {
    table = parseCsv(new TextDecoder("utf-8").decode(bytes));
  } else if (/\.xlsx$/i.test(fileName)) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    } catch {
      throw new UserFacingError("This file couldn't be read. Please upload an Excel (.xlsx) or CSV file.");
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new UserFacingError("The file has no sheets.");
    ws.eachRow({ includeEmpty: true }, (row, rowNo) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cells[col - 1] = cellText(cell.value);
      });
      table[rowNo - 1] = Array.from(cells, (c) => c ?? "");
    });
    table = Array.from(table, (r) => r ?? []);
  } else {
    throw new UserFacingError("Please upload an Excel file (.xlsx) or a CSV file.");
  }
  const { rows, missing } = rowsFromTable(table);
  if (missing.length) throw new UserFacingError(`The columns ${missing.join(" and ")} were not found in the first rows. The file needs ${MASTER_COLUMNS.map((c) => c.header).join(", ")} (the last three are optional).`);
  if (!rows.length) throw new UserFacingError("No items were found in the file.");
  if (rows.length > MAX_MASTER_ROWS) throw new UserFacingError(`The file has ${rows.length} rows. Please import at most ${MAX_MASTER_ROWS} at a time.`);
  return rows;
}
