/**
 * Builds the AutoCluster onboarding workbook (see sheets.ts for the tabs and their columns). Used by make-template.ts and the test.
 * Plain module: exceljs only.
 */
import ExcelJS from "exceljs";
import { EXAMPLE_MARK, FIRST_DATA_ROW, LAST_VALIDATED_ROW, README_LINES, TABS, headerText, type Column, type TabDef } from "./sheets";

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E79" } };
const NOTE_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF4CE" } };
const EXAMPLE_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } };

const colLetter = (n: number) => {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

/** The Excel formula a dropdown reads its values from. */
function listFormula(c: Column): string | null {
  if (!c.list) return null;
  if ("values" in c.list) return `"${c.list.values.join(",")}"`;
  const source = TABS.find((t) => t.name === (c.list as { tab: string }).tab)!;
  const idx = source.columns.findIndex((x) => x.key === (c.list as { column: string }).column) + 1;
  const L = colLetter(idx);
  return `'${source.name}'!$${L}$${FIRST_DATA_ROW}:$${L}$${LAST_VALIDATED_ROW}`;
}

function validationFor(c: Column): ExcelJS.DataValidation | null {
  const list = listFormula(c);
  if (list) {
    return {
      type: "list",
      allowBlank: true,
      formulae: [list],
      showErrorMessage: true,
      errorStyle: c.strict ? "stop" : "warning",
      errorTitle: c.header,
      error: c.strict ? "Please choose a value from the list." : "This is not in the list. Keep it only if you meant it (e.g. several codes separated by commas).",
      showInputMessage: !!c.prompt,
      promptTitle: c.header,
      prompt: c.prompt,
    };
  }
  if (c.key === "level" || c.key === "sortOrder") {
    return { type: "whole", operator: "between", allowBlank: true, formulae: [1, c.key === "level" ? 7 : 999], showErrorMessage: true, errorStyle: "stop", error: "Please enter a whole number.", showInputMessage: !!c.prompt, prompt: c.prompt };
  }
  if (c.prompt) return { type: "custom", formulae: ["TRUE"], allowBlank: true, showInputMessage: true, promptTitle: c.header, prompt: c.prompt };
  return null;
}

function addTab(wb: ExcelJS.Workbook, tab: TabDef) {
  const ws = wb.addWorksheet(tab.name, { views: [{ state: "frozen", ySplit: 2 }] });
  ws.columns = tab.columns.map((c) => ({ key: c.key, width: c.width }));
  const n = tab.columns.length;

  // Row 1: how to fill this in.
  ws.mergeCells(1, 1, 1, Math.max(n, 2));
  const note = ws.getCell(1, 1);
  note.value = { richText: [{ text: `${tab.title}. How to fill this in: `, font: { bold: true } }, { text: tab.note }] };
  note.alignment = { wrapText: true, vertical: "top" };
  note.fill = NOTE_FILL;
  const width = tab.columns.reduce((s, c) => s + c.width, 0);
  ws.getRow(1).height = Math.min(400, Math.max(45, Math.ceil((tab.note.length + tab.title.length) / Math.max(width * 1.1, 40)) * 15 + 10));

  // Row 2: headings.
  const head = ws.getRow(2);
  tab.columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = headerText(c);
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = HEADER_FILL;
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  head.height = 30;

  // Row 3: the one example row.
  const ex = ws.getRow(3);
  tab.columns.forEach((c, i) => {
    const cell = ex.getCell(i + 1);
    cell.value = c.example;
    cell.font = { italic: true, color: { argb: "FF595959" } };
    cell.fill = EXAMPLE_FILL;
  });
  ex.getCell(1).value = EXAMPLE_MARK;

  // Dropdowns (one range per column: exceljs's per-cell merging can write overlapping ranges) and formats, from the example row down.
  const validations = (ws as unknown as { dataValidations: { add(address: string, v: ExcelJS.DataValidation): void } }).dataValidations;
  tab.columns.forEach((c, i) => {
    const v = validationFor(c);
    const L = colLetter(i + 1);
    if (v) validations.add(`${L}3:${L}${LAST_VALIDATED_ROW}`, v);
    const isDate = c.example instanceof Date;
    const isMoney = c.key === "from" || c.key === "below";
    for (let r = 3; r <= LAST_VALIDATED_ROW; r++) {
      const cell = ws.getCell(r, i + 1);
      if (isDate) cell.numFmt = "dd-mm-yyyy";
      else if (isMoney) cell.numFmt = "#,##0";
      else if (c.key === "mobile" || c.key === "phone" || c.key === "contactPhone" || c.key === "code") cell.numFmt = "@";
    }
  });
}

export async function buildTemplate(): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ERPOne";
  wb.created = new Date(Date.UTC(2026, 11, 1));
  const readme = wb.addWorksheet("Read me");
  readme.getColumn(1).width = 120;
  README_LINES.forEach((line, i) => {
    const cell = readme.getCell(i + 1, 1);
    cell.value = line;
    if (i === 0) cell.font = { bold: true, size: 14 };
  });
  for (const tab of TABS) addTab(wb, tab);
  return wb;
}
