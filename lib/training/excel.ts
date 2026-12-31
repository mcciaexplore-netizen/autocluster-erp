/** Skill Development's Excel files: the import templates, reading a filled one (.xlsx or .csv), and the report. Server only (exceljs). */
import "server-only";
import ExcelJS from "exceljs";
import { UserFacingError } from "@/db/quote-writer";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES } from "@/lib/crm/import";
import { formatDate } from "@/lib/format";
import { parseCsv } from "@/lib/maintenance/csv";
import type { TrainingReport } from "@/db/training-report";
import { type ImportKind, IMPORT_KINDS, type ImportRow, MAX_ROWS } from "./columns";
import { KIND_LABEL, kindLabel, PAY_LABEL, STATUS_LABEL } from "./rules";

function head(ws: ExcelJS.Worksheet) {
  const r = ws.getRow(1);
  r.font = { bold: true, color: { argb: "FFFFFFFF" } };
  r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };
  r.alignment = { vertical: "middle", wrapText: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
}
const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, "");

export async function importTemplate(kind: ImportKind): Promise<Uint8Array> {
  const { sheet, columns, many } = IMPORT_KINDS[kind];
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  const ws = wb.addWorksheet(sheet);
  ws.columns = columns.map((c) => ({ header: c.required ? `${c.header} *` : c.header, key: c.key, width: c.width }));
  head(ws);
  ws.addRow(Object.fromEntries(columns.map((c) => [c.key, c.example])));
  ws.getRow(2).font = { italic: true, color: { argb: "FF6B7280" } };
  const phone = columns.findIndex((c) => c.key === "phone");
  if (phone >= 0) ws.getColumn(phone + 1).numFmt = "@"; // stays as typed
  const help = wb.addWorksheet("How to fill");
  help.columns = [{ width: 100 }];
  const lines = [
    `Write the ${many} on the “${sheet}” sheet, one in each row, from row 3. The grey example row is skipped.`,
    "Columns marked * must be filled.",
    ...(kind === "list"
      ? [`Kind: ${Object.values(KIND_LABEL).join(", ")}. Empty means Training programme.`, `How the fee is paid: ${Object.values(PAY_LABEL).join(", ")}. Empty means for each person.`]
      : ["Leave the fee empty to take the programme's fee. Another fee needs a reason."]),
    `Up to ${MAX_ROWS} rows in one file. A .csv file works too. Nothing is saved until you have seen the check and pressed Import.`,
  ];
  for (const l of lines) help.addRow([l]);
  help.getColumn(1).alignment = { wrapText: true, vertical: "top" };
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return String(v.result ?? "");
    return "";
  }
  return String(v);
}

/** The filled rows, with the row numbers of the file. */
export async function readImport(kind: ImportKind, bytes: Uint8Array, fileName: string): Promise<ImportRow[]> {
  const { sheet, columns, many } = IMPORT_KINDS[kind];
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new UserFacingError(IMPORT_TOO_BIG);
  let table: string[][] = [];
  if (/\.csv$/i.test(fileName)) table = parseCsv(new TextDecoder("utf-8").decode(bytes));
  else {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    } catch {
      throw new UserFacingError("This file couldn't be read. Please upload the Excel template (.xlsx) or a .csv file, filled in and saved.");
    }
    const ws = wb.getWorksheet(sheet) ?? wb.worksheets[0];
    ws?.eachRow({ includeEmpty: true }, (row, n) => { table[n - 1] = Array.from({ length: Math.max(row.cellCount, columns.length) }, (_, c) => cellText(row.getCell(c + 1).value)); });
    table = Array.from(table, (r) => r ?? []);
  }
  const heads = (table[0] ?? []).map((h) => norm(h ?? ""));
  const at = new Map(columns.map((c) => [c.key, heads.indexOf(norm(c.header))]));
  const missing = columns.filter((c) => c.required && at.get(c.key) === -1);
  if (missing.length) throw new UserFacingError(`These columns are missing: ${missing.map((c) => c.header).join(", ")}. Please use the template.`);
  const rows = table
    .map((cells, i) => ({ rowNo: i + 1, raw: Object.fromEntries(columns.map((c) => [c.key, (cells[at.get(c.key)!] ?? "").trim().slice(0, 3000)])) }))
    .filter((r) => r.rowNo > 1 && Object.values(r.raw).some(Boolean) && r.raw[columns[0].key] !== columns[0].example);
  if (!rows.length) throw new UserFacingError(`No ${many} were found in the file. Write them from row 3 of the “${sheet}” sheet.`);
  if (rows.length > MAX_ROWS) throw new UserFacingError(`The file has ${rows.length} rows. Please import at most ${MAX_ROWS} at a time.`);
  return rows;
}

export async function reportWorkbook(r: TrainingReport): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  const ws = wb.addWorksheet("Programmes");
  const money = "#,##0.00";
  const cols: [string, number, (x: TrainingReport["rows"][number]) => string | number | null, boolean?][] = [
    ["Number", 26, (x) => x.number], ["Programme", 40, (x) => x.title], ["Kind", 20, (x) => kindLabel(x.kind)], ["Status", 22, (x) => STATUS_LABEL[x.status]], ["First day", 14, (x) => formatDate(x.startsOn)], ["Last day", 14, (x) => formatDate(x.endsOn)],
    ["Timing", 20, (x) => x.timing], ["Venue", 26, (x) => x.venue], ["Seats", 8, (x) => x.seats], ["Registered", 11, (x) => x.registered], ["Attended", 11, (x) => x.attended], ["Organisations", 40, (x) => x.organisations],
    ["Fees billed", 16, (x) => x.billedPaise / 100, true], ["Fees received", 16, (x) => x.receivedPaise / 100, true], ["Fees owed", 16, (x) => x.owedPaise / 100, true], ["Other income", 16, (x) => x.otherPaise / 100, true], ["Expenses", 16, (x) => x.expensesPaise / 100, true], ["Income less expenses", 18, (x) => x.netPaise / 100, true], ["Feedback (out of 5)", 14, (x) => x.feedback],
  ];
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  head(ws);
  for (const x of r.rows) ws.addRow(cols.map(([, , f]) => f(x)));
  const t = r.totals;
  ws.addRow(["Total", `${r.rows.length} programmes, ${formatDate(r.from)} to ${formatDate(r.to)}`, "", "", "", "", "", "", t.seats, t.registered, t.attended, "", ...[t.billedPaise, t.receivedPaise, t.owedPaise, t.otherPaise, t.expensesPaise, t.netPaise].map((v) => v / 100), t.feedback]).font = { bold: true };
  cols.forEach(([, , , isMoney], i) => { if (isMoney) ws.getColumn(i + 1).numFmt = money; });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
