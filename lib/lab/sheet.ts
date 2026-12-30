/**
 * Raw data sheets: marking a reading that is outside its acceptable range (marked, never blocked), the calculated columns (total and
 * cumulative hours), tidying a template typed in Settings, and the first values a new sheet starts with.
 */
import { typedSigned, withoutGrouping } from "@/lib/quotes/strict-number";
import { FIELD_TYPES, HEADER_SOURCES, type ColumnCalc, type FieldValues, type HeaderSource, type SheetRowValues, type TemplateColumn, type TemplateDefinition, type TemplateField, type TemplateTable } from "./types";

export type RangeState = "none" | "ok" | "low" | "high" | "notNumber";

/**
 * A reading as typed, or null when it is not a number: "0x10" is not 16 and "9,5" is not 95 (Issue #118). A reading may be below zero and may be
 * written like 1.2E+9 (an insulation resistance), unlike money and quantities.
 */
export function readingNumber(raw: string): number | null {
  const m = /^([-+]?)([\d.,]+)([eE][-+]?\d{1,3})?$/.exec(raw.trim());
  const digits = m ? withoutGrouping(m[2]) : null;
  if (!m || digits == null || !/^(\d+\.?\d*|\.\d+)$/.test(digits)) return null;
  const n = Number(`${m[1]}${digits}${m[3] ?? ""}`);
  return Number.isFinite(n) ? n : null;
}

/** Is the reading inside min..max? "none" when there is no range or nothing was typed (an empty cell is not a failure). */
export function rangeState(value: string | null | undefined, min: number | null | undefined, max: number | null | undefined): RangeState {
  const raw = (value ?? "").trim();
  if (min == null && max == null) return "none";
  if (!raw) return "none";
  const n = readingNumber(raw);
  if (n == null) return "notNumber";
  if (min != null && n < min) return "low";
  if (max != null && n > max) return "high";
  return "ok";
}

export const rangeText = (min: number | null | undefined, max: number | null | undefined, unit?: string): string => {
  const u = unit ? ` ${unit}` : "";
  if (min != null && max != null) return `${min} to ${max}${u}`;
  if (min != null) return `at least ${min}${u}`;
  if (max != null) return `at most ${max}${u}`;
  return "";
};

export function rangeMessage(label: string, state: RangeState, min: number | null | undefined, max: number | null | undefined, unit?: string): string | null {
  if (state === "low" || state === "high") return `${label} is ${state === "low" ? "below" : "above"} the acceptable range (${rangeText(min, max, unit)}).`;
  if (state === "notNumber") return `${label} should be a number (acceptable range ${rangeText(min, max, unit)}).`;
  return null;
}

/** Every reading of a sheet outside its range, in plain words (for the sheet's summary and its print). */
export function outOfRange(def: TemplateDefinition, header: FieldValues, test: FieldValues, rows: Record<string, SheetRowValues[]>): string[] {
  const out: string[] = [];
  const fields = (list: TemplateField[], v: FieldValues) => {
    for (const f of list) {
      const m = rangeMessage(f.label, rangeState(v[f.key], f.min, f.max), f.min, f.max, f.unit);
      if (m) out.push(m);
    }
  };
  fields(def.headerFields, header);
  fields(def.testFields, test);
  for (const t of def.tables) {
    (rows[t.key] ?? []).forEach((row, i) => {
      for (const c of t.columns) {
        const m = rangeMessage(`${t.title}, row ${i + 1}, ${c.label}`, rangeState(row[c.key], c.min, c.max), c.min, c.max, c.unit);
        if (m) out.push(m);
      }
    });
  }
  return out;
}

// ---- Calculated columns --------------------------------------------------------------------------------------------------------------

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
export const minutesOf = (t: string | undefined): number | null => {
  const m = TIME.exec((t ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Hours between a start and end time of the same row; an end before the start means the test ran past midnight. */
export function hoursBetween(start: string | undefined, end: string | undefined): number | null {
  const a = minutesOf(start);
  const b = minutesOf(end);
  if (a == null || b == null) return null;
  const diff = b >= a ? b - a : b + 24 * 60 - a;
  return Math.round((diff / 60) * 100) / 100;
}

export const formatHours = (h: number | null): string => (h == null ? "" : String(Math.round(h * 100) / 100));

/** The calculated columns of a table, row by row: total hours of the row, and the running total down the table. */
export function calcValues(table: TemplateTable, rows: SheetRowValues[]): Record<string, string>[] {
  const startKey = table.columns.find((c) => !c.calc && c.type === "time")?.key;
  const endKey = table.columns.filter((c) => !c.calc && c.type === "time")[1]?.key;
  let running = 0;
  return rows.map((row) => {
    const total = startKey && endKey ? hoursBetween(row[startKey], row[endKey]) : null;
    if (total != null) running = Math.round((running + total) * 100) / 100;
    const out: Record<string, string> = {};
    for (const c of table.columns) {
      if (c.calc === "totalHours") out[c.key] = formatHours(total);
      if (c.calc === "cumulativeHours") out[c.key] = total == null ? "" : formatHours(running);
    }
    return out;
  });
}

export const isCalc = (c: TemplateColumn): c is TemplateColumn & { calc: ColumnCalc } => !!c.calc;

// ---- Templates typed in Settings -----------------------------------------------------------------------------------------------------------

const KEY = /^[a-z][a-z0-9_]{0,40}$/;

/** A key for a label that has none yet: "Test hours" gives test_hours; a clash gets _2, _3. */
export function keyFor(label: string, taken: readonly string[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[0-9_]+/, "").slice(0, 32).replace(/_+$/, "") || "field";
  let k = base;
  for (let i = 2; taken.includes(k); i++) k = `${base}_${i}`;
  return k;
}

/** The lowest or highest value of a field: empty is no limit; anything that is not a plain number is refused, never dropped (Issue #118). */
const limit = (v: unknown, label: string): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typedSigned(v, 6);
  if (!Number.isFinite(n)) throw new Error(`"${label}": please write the lowest and highest values in digits, like 5, 2.5 or -10.`);
  return n;
};

/** Checks and tidies a template: plain message on the first thing wrong. Keys are made for new items and never change for old ones. */
export function cleanDefinition(input: unknown): TemplateDefinition {
  const d = (input ?? {}) as Partial<TemplateDefinition>;
  const fieldList = (list: unknown, what: string): TemplateField[] => {
    const arr = Array.isArray(list) ? list : [];
    if (arr.length > 40) throw new Error(`Please keep the ${what} to 40 fields or fewer.`);
    const keys: string[] = [];
    return arr.map((raw) => {
      const f = raw as Partial<TemplateField>;
      const label = String(f.label ?? "").trim();
      if (!label) throw new Error(`Every field in the ${what} needs a label.`);
      if (label.length > 120) throw new Error("Please keep each label under 120 characters.");
      const type = (FIELD_TYPES as readonly string[]).includes(String(f.type)) ? (f.type as TemplateField["type"]) : "text";
      const key = f.key && KEY.test(f.key) && !keys.includes(f.key) ? f.key : keyFor(label, keys);
      keys.push(key);
      const min = type === "number" ? limit(f.min, label) : null;
      const max = type === "number" ? limit(f.max, label) : null;
      if (min != null && max != null && min > max) throw new Error(`"${label}": the lowest value is higher than the highest.`);
      const unit = String(f.unit ?? "").trim().slice(0, 20);
      const source = (HEADER_SOURCES as readonly string[]).includes(String(f.source)) ? (f.source as HeaderSource) : null;
      return { key, label, type, ...(unit ? { unit } : {}), ...(type === "number" && min != null ? { min } : {}), ...(type === "number" && max != null ? { max } : {}), ...(source ? { source } : {}) };
    });
  };
  const tables: TemplateTable[] = (Array.isArray(d.tables) ? d.tables : []).slice(0, 6).map((raw, ti) => {
    const t = raw as Partial<TemplateTable>;
    const title = String(t.title ?? "").trim() || `Table ${ti + 1}`;
    if (title.length > 120) throw new Error("Please keep each table's title under 120 characters.");
    const cols = Array.isArray(t.columns) ? t.columns : [];
    if (!cols.length) throw new Error(`The table "${title}" needs at least one column.`);
    if (cols.length > 20) throw new Error(`Please keep the table "${title}" to 20 columns or fewer.`);
    const keys: string[] = [];
    const columns: TemplateColumn[] = cols.map((rc) => {
      const c = rc as Partial<TemplateColumn>;
      const label = String(c.label ?? "").trim();
      if (!label) throw new Error(`Every column of "${title}" needs a label.`);
      if (label.length > 120) throw new Error("Please keep each label under 120 characters.");
      const key = c.key && KEY.test(c.key) && !keys.includes(c.key) ? c.key : keyFor(label, keys);
      keys.push(key);
      const calc = c.calc === "totalHours" || c.calc === "cumulativeHours" ? c.calc : null;
      const type = c.type === "number" || c.type === "date" || c.type === "time" ? c.type : "text";
      const min = type === "number" && !calc ? limit(c.min, label) : null;
      const max = type === "number" && !calc ? limit(c.max, label) : null;
      if (min != null && max != null && min > max) throw new Error(`"${label}": the lowest value is higher than the highest.`);
      const unit = String(c.unit ?? "").trim().slice(0, 20);
      return { key, label, ...(unit ? { unit } : {}), type, ...(calc ? { calc } : {}), ...(!calc && type === "number" && min != null ? { min } : {}), ...(!calc && type === "number" && max != null ? { max } : {}) };
    });
    const tkey = t.key && KEY.test(t.key) ? t.key : keyFor(title, []);
    return { key: tkey, title, columns };
  });
  const tkeys = tables.map((t) => t.key);
  if (new Set(tkeys).size !== tkeys.length) throw new Error("Two tables have the same title. Please give each its own.");
  return { headerFields: fieldList(d.headerFields, "header"), testFields: fieldList(d.testFields, "test fields"), tables };
}

/** The first values of a new sheet's header: from the job, wherever the field has a source. The person can change every one. */
export interface HeaderSourceValues {
  today: string;
  testName: string;
  standard: string;
  customerName: string;
  inwardNo: string;
  startDate: string | null;
  endDate: string | null;
  reportNo: string;
  sampleCount: string;
  requestDate: string | null;
}
export function startingHeader(def: TemplateDefinition, v: HeaderSourceValues): FieldValues {
  const out: FieldValues = {};
  for (const f of def.headerFields) {
    if (f.type === "signer" || f.type === "equipment" || !f.source) continue;
    const x = v[f.source];
    if (x) out[f.key] = String(x);
  }
  return out;
}

/** Equipment picks are kept in the sheet's header values as a JSON list of facility ids. */
export function equipmentIds(v: string | undefined): string[] {
  if (!v) return [];
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
  } catch {
    return [];
  }
}
export const packEquipment = (ids: readonly string[]): string => JSON.stringify([...new Set(ids)].slice(0, 20));
