/**
 * The HSN / SAC list: reading a sheet shaped like ACDRI's item list (an item number, a description, a group, a tariff code), and
 * checking each row. The sheet has no GST rate, so rates are typed in the list afterwards. Plain functions: safe in the browser, the
 * server and the tests. Nothing here holds a real code.
 */
import { LIMIT } from "@/lib/invoicing/settings";

export const MAX_TAX_IMPORT_ROWS = 6000;
/** Server actions take up to 1 MB, so the file is held to a little less (the same limit as the CRM import). */
export const MAX_TAX_IMPORT_BYTES = 900 * 1024;
export const TAX_IMPORT_TOO_BIG = "The file is larger than 900 KB. Please remove any pictures or extra sheets, or split it into smaller files.";

export const IMPORT_MODES = ["WITH_CODE", "SERVICES", "ALL"] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];
export const isImportMode = (v: unknown): v is ImportMode => (IMPORT_MODES as readonly unknown[]).includes(v);
export const IMPORT_MODE_LABEL: Record<ImportMode, string> = {
  WITH_CODE: "Every row that has a code",
  SERVICES: "Service codes only (SAC: starting with 99)",
  ALL: "Every row, with or without a code",
};

export type ImportField = "itemNo" | "name" | "group" | "code" | "uom";

/** The sheet heading each field is found by (case, spaces, dots and underscores do not matter). */
const HEADINGS: Record<ImportField, string[]> = {
  itemNo: ["itemno", "itemnumber", "itemcode", "srno", "sno"],
  name: ["itemdesc", "itemdescription", "description", "itemname", "particulars", "name", "service"],
  group: ["itemgroup", "group", "department", "dept", "deptcode"],
  code: ["tariffheadno", "tariffhead", "tariffno", "hsnsac", "hsn", "sac", "hsncode", "saccode", "code"],
  uom: ["uom", "unit", "unitofmeasure"],
};

const squash = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Which field a sheet heading is, or null. */
export function fieldForHeading(heading: string): ImportField | null {
  const s = squash(heading);
  if (!s) return null;
  for (const f of Object.keys(HEADINGS) as ImportField[]) if (HEADINGS[f].includes(s)) return f;
  return null;
}

export interface RawTaxRow {
  itemNo?: string;
  name?: string;
  group?: string;
  code?: string;
  uom?: string;
}

export interface TaxCodeRow {
  deptCode: string;
  name: string;
  code: string;
  uom: string;
  itemNo: string;
}

export type RowResult = { ok: true; row: TaxCodeRow; unknownGroup: boolean } | { ok: false; reason: string };

/** A code as written in a sheet: digits only (a number cell loses a leading zero, so short numbers are not padded), no spaces. */
export function cleanCode(v: string | undefined): string {
  return (v ?? "").replace(/\s+/g, "").replace(/\.0+$/, "");
}

/** Checks one sheet row. `deptCodes` are the department codes of this ERP (upper case): a group that is not one is kept as "any department". */
export function checkTaxRow(raw: RawTaxRow, mode: ImportMode, deptCodes: ReadonlySet<string>): RowResult {
  const name = (raw.name ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, reason: "No description." };
  if (name.length > LIMIT.taxName) return { ok: false, reason: `The description is longer than ${LIMIT.taxName} characters.` };
  const code = cleanCode(raw.code);
  if (code && !/^[0-9A-Za-z]+$/.test(code)) return { ok: false, reason: "The code has characters other than letters and numbers." };
  if (code.length > LIMIT.taxCode) return { ok: false, reason: `The code is longer than ${LIMIT.taxCode} characters.` };
  if (mode !== "ALL" && !code) return { ok: false, reason: "No code." };
  if (mode === "SERVICES" && !/^99/.test(code)) return { ok: false, reason: "Not a service code (it does not start with 99)." };
  const itemNo = (raw.itemNo ?? "").trim();
  if (itemNo.length > LIMIT.itemNo) return { ok: false, reason: `The item number is longer than ${LIMIT.itemNo} characters.` };
  const uom = (raw.uom ?? "").trim();
  if (uom.length > LIMIT.taxUom) return { ok: false, reason: `The unit is longer than ${LIMIT.taxUom} characters.` };
  const group = (raw.group ?? "").trim().toUpperCase();
  const known = !!group && deptCodes.has(group);
  return { ok: true, row: { deptCode: known ? group : "", name, code, uom, itemNo }, unknownGroup: !!group && !known };
}

/** One service row of a sheet, as shown in the preview before anything is saved. */
export interface PreviewItem {
  rowNo: number;
  name: string;
  code: string;
  uom: string;
  itemNo: string;
  /** NEW: not in the list yet. CHANGED: in the list with another code, unit or item number. SAME: already there as it is. */
  state: "NEW" | "CHANGED" | "SAME";
}

export interface PreviewGroup {
  /** "" for rows whose group is not a department here (kept for any department). */
  deptCode: string;
  deptName: string;
  items: PreviewItem[];
}

/** What reading a sheet shows before anything is saved: only service rows (codes starting 99), by department. */
export interface ImportPreview {
  sheet: string;
  rowsRead: number;
  /** Rows that are not a service row (goods, no code, no description...): never offered. */
  skipped: number;
  skippedSample: [number, string][];
  /** Rows with the same code and description as an earlier row: shown once. */
  repeated: number;
  groups: PreviewGroup[];
}

export interface ImportSummary {
  rowsRead: number;
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
  /** The first few skipped rows with the reason: [row number, reason]. */
  skippedSample: [number, string][];
  /** Rows whose group is not a department here: kept for any department. */
  unknownGroups: number;
  /** Rows that repeat an earlier row's department and description: the later one wins. */
  repeated: number;
  /** true when nothing was saved (the "check only" option). */
  checkedOnly: boolean;
}
