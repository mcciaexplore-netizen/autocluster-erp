/**
 * Importing the old item master (Module 8, part B): a spreadsheet or CSV with five columns (ItemNo, ItemDesc, Item_Group, StoreName,
 * TariffHeadNo). Pure: no database, no Excel library, and no value of any real file is written in code. What it does:
 *  - an item number the ERP already has is never added again, and nothing typed in the ERP is ever overwritten: only an EMPTY field
 *    (HSN or SAC code, where it is kept, department) can be filled in from the file;
 *  - the Item_Group of the file is mapped (by the person, on the screen) to a department and an item category, the StoreName becomes
 *    the item's "where it's kept", the TariffHeadNo is kept as text (its length differs from item to item);
 *  - services (a tariff number starting 99, a SAC code) are listed but not ticked, because they are not stock;
 *  - every row ends up Add, Fill in, Skipped or Problem, with the reason in plain words.
 * Nothing runs by itself: the person previews, ticks and imports (lib/actions/purchase-import.ts).
 */

export const MASTER_COLUMNS = [
  { key: "itemNo", header: "ItemNo", required: true, aliases: ["itemno", "itemnumber", "itemcode", "code"] },
  { key: "desc", header: "ItemDesc", required: true, aliases: ["itemdesc", "itemdescription", "description", "itemname", "name"] },
  { key: "group", header: "Item_Group", required: false, aliases: ["itemgroup", "group"] },
  { key: "store", header: "StoreName", required: false, aliases: ["storename", "store"] },
  { key: "tariff", header: "TariffHeadNo", required: false, aliases: ["tariffheadno", "tariffhead", "tariffno", "tariff", "hsn", "hsncode", "sac", "hsnsac"] },
] as const;
export type MasterKey = (typeof MASTER_COLUMNS)[number]["key"];

/** One row of the file, as text. rowNo is the row number in the file (the header is row 1). */
export interface MasterRow {
  rowNo: number;
  itemNo: string;
  desc: string;
  group: string;
  store: string;
  tariff: string;
}

export const MAX_MASTER_ROWS = 5000;
export const MAX_CODE = 30;
export const MAX_NAME = 120;
export const MAX_PLACE = 120;
export const CODE_PATTERN = /^[A-Za-z0-9/_.-]+$/;
/** A tariff or SAC number: digits only, one to ten of them (the file mixes lengths; the item form's 4 to 8 is not applied here). */
export const TARIFF_PATTERN = /^\d{1,10}$/;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const squeeze = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Which column a header cell is, ignoring capitals, spaces and underscores. */
export function masterColumnFor(header: string): MasterKey | null {
  const h = norm(header);
  if (!h) return null;
  return MASTER_COLUMNS.find((c) => norm(c.header) === h || (c.aliases as readonly string[]).includes(h))?.key ?? null;
}

/** Splits CSV text into rows of cells (quotes, doubled quotes, commas and line breaks inside quotes; a leading byte-order mark is dropped). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** The rows of a table of cells: finds the header row (the first five rows are searched), then reads each row after it. */
export function rowsFromTable(table: string[][]): { rows: MasterRow[]; missing: string[] } {
  let headerAt = -1;
  let cols = new Map<number, MasterKey>();
  for (let r = 0; r < Math.min(5, table.length) && headerAt < 0; r++) {
    const found = new Map<number, MasterKey>();
    table[r].forEach((cell, i) => {
      const k = masterColumnFor(cell);
      if (k && ![...found.values()].includes(k)) found.set(i, k);
    });
    if ([...found.values()].includes("itemNo") && [...found.values()].includes("desc")) {
      headerAt = r;
      cols = found;
    }
  }
  if (headerAt < 0) return { rows: [], missing: MASTER_COLUMNS.filter((c) => c.required).map((c) => c.header) };
  const rows: MasterRow[] = [];
  for (let r = headerAt + 1; r < table.length; r++) {
    const cells = table[r];
    const get = (k: MasterKey) => {
      const i = [...cols].find(([, key]) => key === k)?.[0];
      return i == null ? "" : squeeze(cells[i]);
    };
    const row: MasterRow = { rowNo: r + 1, itemNo: get("itemNo"), desc: get("desc"), group: get("group"), store: get("store"), tariff: get("tariff") };
    if (!row.itemNo && !row.desc && !row.group && !row.store && !row.tariff) continue;
    rows.push(row);
  }
  return { rows, missing: [] };
}

/** A tariff number with the spaces taken out. "" when there is none. */
export const tariffOf = (raw: string) => raw.replace(/\s+/g, "");
/** A tariff number starting 99 is a SAC code: a service, not stock. */
export const isServiceTariff = (tariff: string) => /^99/.test(tariffOf(tariff));

// ---- What the person chose ---------------------------------------------------------------------------------------------------------------

export interface GroupChoice {
  /** The lab department the items of this group belong to; empty for none. */
  deptCode: string | null;
  /** An item category for this group; empty to use the one chosen for all. */
  categoryId: string | null;
}

export interface MasterMapping {
  /** The item category every imported item gets unless its group has its own. */
  categoryId: string;
  /** The unit every imported item gets (the file has no unit). */
  unitId: string;
  /** By the group's name as written in the file. */
  groups: Record<string, GroupChoice>;
}

export const emptyMapping = (): MasterMapping => ({ categoryId: "", unitId: "", groups: {} });

export interface ExistingItem {
  id: string;
  code: string;
  name: string;
  hsnCode: string | null;
  storagePlace: string | null;
  hasDepartment: boolean;
}

export interface MasterContext {
  /** Existing items by item number in capitals. */
  byCode: Map<string, ExistingItem>;
  /** Existing item names (lower case) with the item number that has them. */
  nameToCode: Map<string, string>;
  categoryIds: Set<string>;
  unitIds: Set<string>;
  /** The departments an item may belong to (Inventory keeps items only for the lab departments). */
  deptCodes: Set<string>;
}

export type MasterStatus = "ADD" | "FILL" | "SKIP" | "PROBLEM";
export type FillField = "HSN or SAC code" | "where it is kept" | "department";

export interface CheckedMasterRow {
  rowNo: number;
  itemNo: string;
  desc: string;
  group: string;
  store: string;
  tariff: string;
  service: boolean;
  status: MasterStatus;
  /** Why a row is skipped or has a problem, or what a FILL row fills in; plain words. */
  reason: string;
  warnings: string[];
  fills: FillField[];
  /** What differs from the ERP's own record and is left as typed there. */
  kept: string[];
  existingId: string | null;
  categoryId: string | null;
  deptCode: string | null;
  hsn: string | null;
  place: string | null;
  /** Ticked when the screen opens: goods are, services are not. Rows that cannot be imported have no tick. */
  tickedByDefault: boolean;
}

export interface MasterCheck {
  rows: CheckedMasterRow[];
  /** What is still to be chosen before anything can be imported (plain words), or null. */
  mappingProblem: string | null;
  /** The distinct Item_Group values of the file, with how many rows each has. */
  groups: { name: string; rows: number }[];
  counts: { add: number; fill: number; skip: number; problem: number; services: number };
}

/** What is still to be chosen: the unit, a category for every group, and departments that exist. */
export function mappingProblem(mapping: MasterMapping, ctx: MasterContext, groups: readonly string[]): string | null {
  if (!ctx.unitIds.has(mapping.unitId)) return "Please choose the unit every imported item gets (the file has none).";
  const hasDefault = ctx.categoryIds.has(mapping.categoryId);
  const withoutCategory = groups.filter((g) => !ctx.categoryIds.has(mapping.groups[g]?.categoryId ?? ""));
  if (!hasDefault && (!groups.length || withoutCategory.length)) return "Please choose an item category: one for all items, or one for each item group.";
  for (const g of groups) {
    const d = mapping.groups[g]?.deptCode;
    if (d && !ctx.deptCodes.has(d)) return `The department chosen for the group “${g}” is not one items can belong to.`;
  }
  return null;
}

/** Checks every row against the ERP's own item list and the chosen mapping. Row order is kept. */
export function checkMasterRows(rows: readonly MasterRow[], ctx: MasterContext, mapping: MasterMapping): MasterCheck {
  const groupCount = new Map<string, number>();
  for (const r of rows) if (r.group) groupCount.set(r.group, (groupCount.get(r.group) ?? 0) + 1);
  const groups = [...groupCount].map(([name, n]) => ({ name, rows: n })).sort((a, b) => a.name.localeCompare(b.name));
  const problem = mappingProblem(mapping, ctx, groups.map((g) => g.name));

  const codeSeen = new Map<string, number>();
  const nameSeen = new Map<string, number>();
  const out: CheckedMasterRow[] = [];
  for (const r of rows) {
    const code = r.itemNo.toUpperCase();
    const warnings: string[] = [];
    const tariff = tariffOf(r.tariff);
    const service = isServiceTariff(tariff);
    const choice = mapping.groups[r.group];
    const categoryId = (ctx.categoryIds.has(choice?.categoryId ?? "") ? choice!.categoryId : ctx.categoryIds.has(mapping.categoryId) ? mapping.categoryId : null) || null;
    const deptCode = choice?.deptCode && ctx.deptCodes.has(choice.deptCode) ? choice.deptCode : null;
    let hsn: string | null = null;
    if (tariff) {
      if (TARIFF_PATTERN.test(tariff)) hsn = tariff;
      else warnings.push(`The tariff number “${r.tariff.slice(0, 20)}” is not digits only, so the HSN or SAC code is left empty.`);
    }
    let place: string | null = r.store || null;
    if (place && place.length > MAX_PLACE) {
      place = place.slice(0, MAX_PLACE);
      warnings.push(`The store name is longer than ${MAX_PLACE} characters and was cut.`);
    }
    const base: CheckedMasterRow = {
      rowNo: r.rowNo, itemNo: code, desc: r.desc, group: r.group, store: r.store, tariff, service, status: "ADD", reason: "", warnings, fills: [], kept: [],
      existingId: null, categoryId, deptCode, hsn, place, tickedByDefault: false,
    };
    const finish = (status: MasterStatus, reason: string, extra: Partial<CheckedMasterRow> = {}) => {
      const row = { ...base, status, reason, ...extra };
      row.tickedByDefault = (status === "ADD" || status === "FILL") && !service;
      out.push(row);
    };

    if (!r.itemNo) {
      finish("PROBLEM", "The item number is missing.");
      continue;
    }
    if (!r.desc) {
      finish("PROBLEM", "The item description is missing.");
      continue;
    }
    if (r.itemNo.length > MAX_CODE || !CODE_PATTERN.test(r.itemNo)) {
      finish("PROBLEM", `The item number may have letters, numbers and / - _ . only, up to ${MAX_CODE} characters.`);
      continue;
    }
    if (r.desc.length > MAX_NAME) {
      finish("PROBLEM", `The description is longer than ${MAX_NAME} characters. Shorten it in the file.`);
      continue;
    }
    const earlier = codeSeen.get(code);
    if (earlier != null) {
      finish("SKIP", `The same item number is also on row ${earlier}; only the first one is used.`);
      continue;
    }
    codeSeen.set(code, r.rowNo);

    const existing = ctx.byCode.get(code);
    if (existing) {
      const fills: FillField[] = [];
      const kept: string[] = [];
      if (hsn && !existing.hsnCode?.trim()) fills.push("HSN or SAC code");
      else if (hsn && existing.hsnCode && existing.hsnCode.trim() !== hsn) kept.push("HSN or SAC code");
      if (place && !existing.storagePlace?.trim()) fills.push("where it is kept");
      else if (place && existing.storagePlace && existing.storagePlace.trim().toLowerCase() !== place.toLowerCase()) kept.push("where it is kept");
      if (deptCode && !existing.hasDepartment) fills.push("department");
      if (existing.name.trim().toLowerCase() !== r.desc.toLowerCase()) kept.push("description");
      const common = { existingId: existing.id, fills, kept };
      if (fills.length) finish("FILL", `Already in the item list. Only the empty fields are filled in: ${fills.join(", ")}.${kept.length ? ` What is typed already stays: ${kept.join(", ")}.` : ""}`, common);
      else finish("SKIP", `Already in the item list with this item number.${kept.length ? ` The ERP keeps its own ${kept.join(", ")}.` : " Nothing to fill in."}`, common);
      continue;
    }

    const nameKey = r.desc.toLowerCase();
    const taken = ctx.nameToCode.get(nameKey);
    if (taken) {
      finish("SKIP", `Another item (item number ${taken}) already has this description. Items must have different names.`);
      continue;
    }
    const sameName = nameSeen.get(nameKey);
    if (sameName != null) {
      finish("SKIP", `Row ${sameName} has the same description. Items must have different names.`);
      continue;
    }
    nameSeen.set(nameKey, r.rowNo);
    finish("ADD", service ? "A service (SAC code): not ticked, because a service is not stock." : "A new item.");
  }
  const counts = {
    add: out.filter((x) => x.status === "ADD").length,
    fill: out.filter((x) => x.status === "FILL").length,
    skip: out.filter((x) => x.status === "SKIP").length,
    problem: out.filter((x) => x.status === "PROBLEM").length,
    services: out.filter((x) => x.service && (x.status === "ADD" || x.status === "FILL")).length,
  };
  return { rows: out, mappingProblem: problem, groups, counts };
}

/** The rows a person ticked that can really be imported (an ADD or FILL row; a tick on any other row is ignored). */
export function importableRows(check: MasterCheck, ticked: readonly number[]): CheckedMasterRow[] {
  const on = new Set(ticked);
  return check.rows.filter((r) => (r.status === "ADD" || r.status === "FILL") && on.has(r.rowNo));
}

export const STATUS_WORDS: Record<MasterStatus, string> = { ADD: "Add", FILL: "Fill in", SKIP: "Skipped", PROBLEM: "Problem" };

/** A plain-words line of what an import did. */
export function importSummary(r: { added: number; filled: number; skipped: number }): string {
  const parts = [`${r.added} item${r.added === 1 ? "" : "s"} added`, `${r.filled} item${r.filled === 1 ? "" : "s"} had empty fields filled in`];
  if (r.skipped) parts.push(`${r.skipped} skipped because they appeared meanwhile`);
  return `${parts.join(", ")}.`;
}
