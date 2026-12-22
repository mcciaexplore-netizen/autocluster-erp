/**
 * What a test report takes from the raw data sheet of its job (Issue #52): the test's name and method, the day it was done, the machines,
 * the lines the test has of its own (for example the speed of testing) and the observation table, with the columns of the sheet's own
 * template. Also the first values a new report starts with (the request form date, the sample description, the test requested). Nothing is
 * calculated here: a figure is copied as it stands on the sheet (the hours columns the template calculates are copied as shown).
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { and, desc, eq } from "drizzle-orm";
import { LIMIT } from "@/lib/lab/limits";
import { dotDate } from "@/lib/lab/report-format";
import { calcValues, equipmentIds } from "@/lib/lab/sheet";
import { emptyReportTest, type ObsTable, type ReportEquipment, type ReportTest, type SpecRow, type TemplateTable } from "@/lib/lab/types";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { labSheets, labTemplates, labTests, labSheetRows, trfForms } from "./schema";

export interface SheetReading {
  sheetId: string;
  name: string;
  /** The standard typed on the sheet itself, used when the test list has none. */
  sheetStandard: string;
  date: string | null;
  equipmentIds: string[];
  settings: SpecRow[];
  table: ObsTable;
  tableTitle: string;
  sampleDescription: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const cut = (v: string | undefined, n: number = LIMIT.cell) => String(v ?? "").trim().slice(0, n);

/** The observation table of a sheet: the template's first table, its columns and its rows (up to the limit). */
export function sheetTable(t: TemplateTable | undefined, rows: Record<string, string>[]): ObsTable {
  if (!t) return { columns: [], rows: [] };
  const calc = calcValues(t, rows);
  return {
    columns: t.columns.slice(0, 20).map((c) => ({ key: c.key, label: c.label, unit: c.unit ?? "" })),
    rows: rows.slice(0, LIMIT.rows).map((r, i) =>
      Object.fromEntries(t.columns.slice(0, 20).map((c) => [c.key, cut(c.calc ? calc[i]?.[c.key] : c.type === "date" ? dotDate(r[c.key]) || r[c.key] : r[c.key])])),
    ),
  };
}

export async function readSheet(tx: DB | Tx, sheetId: string): Promise<SheetReading | null> {
  const [s] = await tx.select().from(labSheets).where(eq(labSheets.id, sheetId));
  if (!s) return null;
  const [tpl] = await tx.select().from(labTemplates).where(eq(labTemplates.id, s.templateId));
  const def = tpl?.definition;
  const rows = await tx.select().from(labSheetRows).where(eq(labSheetRows.sheetId, sheetId)).orderBy(labSheetRows.tableKey, labSheetRows.sortOrder);
  const table = def?.tables.find((t) => t.key === "observations") ?? def?.tables[0];
  const eqField = def?.headerFields.find((f) => f.type === "equipment");
  const header = s.headerValues;
  const day = header["start_date"] || header["date"] || "";
  const lines: SpecRow[] = [];
  for (const f of def?.testFields ?? []) {
    const v = cut(s.testValues[f.key]);
    if (!v || (f.type !== "text" && f.type !== "number")) continue;
    lines.push({ parameter: `${f.label}${f.unit ? ` (${f.unit})` : ""}`.slice(0, LIMIT.short), value: v });
  }
  return {
    sheetId,
    name: s.testName,
    sheetStandard: cut(header["standard"], LIMIT.line),
    date: DATE.test(day) ? day : null,
    equipmentIds: eqField ? equipmentIds(header[eqField.key]) : [],
    settings: lines.slice(0, 20),
    table: sheetTable(table, rows.filter((r) => r.tableKey === (table?.key ?? "")).map((r) => r.values)),
    tableTitle: table?.title ?? "",
    sampleDescription: cut(header["sample_description"], 1000),
  };
}

/** The standard of a test in a department's list (Settings > Lab work > Tests), if it has one. */
export async function methodOf(tx: DB | Tx, deptCode: string | null, testName: string): Promise<string> {
  if (!deptCode || !testName) return "";
  const [t] = await tx.select({ s: labTests.standard }).from(labTests).where(and(eq(labTests.deptCode, deptCode), eq(labTests.name, testName)));
  return t?.s ?? "";
}

/** A test box of a sample-wise report from what a data sheet holds. The machines come with their facility details from the caller. */
export function testFromReading(r: SheetReading, method: string, equipment: ReportEquipment[]): ReportTest {
  return { ...emptyReportTest(), name: r.name, method: method || r.sheetStandard, date: r.date, equipment, settings: r.settings, table: r.table, sheetId: r.sheetId };
}

// ---- The request form (TRF) -------------------------------------------------------------------------------------------------

export interface TrfFacts {
  /** The day the request form was made (India's day): "Testing Request Form Date". */
  date: string | null;
  descriptions: string[];
  tests: string[];
  preConditioning: string;
}

export async function trfFactsOf(tx: DB | Tx, leadId: string): Promise<TrfFacts> {
  const [trf] = await tx.select().from(trfForms).where(eq(trfForms.leadId, leadId)).orderBy(desc(trfForms.createdAt)).limit(1);
  if (!trf) return { date: null, descriptions: [], tests: [], preConditioning: "" };
  const d = trf.data;
  const items = Array.isArray(d.items) ? d.items : [];
  const params = String(d.preconditioningParams ?? "").trim();
  return {
    date: todayInIndia(trf.createdAt),
    descriptions: items.map((i) => String(i.description ?? "").trim()),
    tests: [...new Set(items.map((i) => String(i.test ?? "").trim()).filter(Boolean))],
    preConditioning: d.preconditioning === "YES" ? params || "Required" : d.preconditioning === "NO" ? "Not required" : "",
  };
}
