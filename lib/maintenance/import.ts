/**
 * Importing machines from Excel or CSV: the columns, and the checking of each row against what is already there. Pure: the preview and the
 * import both call it, so a row is checked the same way twice (the import never trusts the preview). Nothing real is typed here: the
 * example row of the template is made up.
 */
import { isIsoDate } from "./calibration";
import { idProblem, nextEquipmentId } from "./equipment-id";
import { LIMIT } from "./limits";
import { typedNumber } from "@/lib/quotes/strict-number";

export const IMPORT_COLUMNS = [
  { key: "equipmentId", header: "Equipment ID", width: 18, hint: "Leave empty to take the next ID from the pattern in Settings" },
  { key: "name", header: "Name", width: 30, required: true },
  { key: "dept", header: "Department", width: 16, required: true, hint: "The department's code or name" },
  { key: "makeModel", header: "Make and model", width: 24 },
  { key: "serialNo", header: "Serial number", width: 18 },
  { key: "location", header: "Location", width: 20 },
  { key: "purchaseDate", header: "Purchase date", width: 14, hint: "dd-mm-yyyy" },
  { key: "needsCalibration", header: "Calibration needed", width: 12, hint: "Yes or No (empty means Yes)" },
  { key: "intervalMonths", header: "Calibration interval (months)", width: 14 },
  { key: "lastCalibratedOn", header: "Last calibrated on", width: 14, hint: "dd-mm-yyyy" },
  { key: "nextDueOn", header: "Calibration due on", width: 14, hint: "dd-mm-yyyy" },
  { key: "facility", header: "Rate-card facility", width: 26, hint: "The facility's name in Settings > Quotations" },
  { key: "notes", header: "Notes", width: 30 },
] as const;
export type ImportKey = (typeof IMPORT_COLUMNS)[number]["key"];
export type RawRow = Partial<Record<ImportKey, string>>;

/** The made-up example row of the template. A row that still has this name is skipped, so the template can be uploaded as it is. */
export const EXAMPLE_NAME = "Example machine (this row is skipped)";
export const EXAMPLE_ROW: RawRow = { name: EXAMPLE_NAME, makeModel: "Example make X1", serialNo: "EX-0001", location: "Example room", needsCalibration: "Yes", intervalMonths: "12", notes: "Delete this row or leave it: it is not imported" };
export const isExampleRow = (raw: RawRow) => (raw.name ?? "").trim() === EXAMPLE_NAME;

/** The column a header belongs to (ignoring capitals, spaces and a trailing star), or null. */
export function columnForHeader(header: string): ImportKey | null {
  const h = header.toLowerCase().replace(/\*/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return IMPORT_COLUMNS.find((c) => c.header.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === h)?.key ?? null;
}

/** yyyy-mm-dd, dd-mm-yyyy, dd/mm/yyyy or dd.mm.yyyy as yyyy-mm-dd, or null. */
export function parseDateText(v: string): string | null {
  const s = v.trim();
  let iso = "";
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return iso && isIsoDate(iso) ? iso : null;
}

export interface EquipmentInput {
  equipmentId: string;
  name: string;
  deptCode: string;
  makeModel: string;
  serialNo: string;
  location: string;
  purchaseDate: string | null;
  needsCalibration: boolean;
  intervalMonths: number | null;
  lastCalibratedOn: string | null;
  nextDueOn: string | null;
  facilityId: string | null;
  notes: string;
}

export interface ImportContext {
  pattern: string;
  /** Lower-cased department code or name -> code. */
  depts: ReadonlyMap<string, string>;
  facilities: readonly { id: string; name: string; deptCode: string }[];
  /** Equipment IDs already in the register (any case) and facilities already given to a machine in service. */
  takenIds: readonly string[];
  takenFacilityIds: readonly string[];
  today: string;
}

export interface CheckedRow {
  rowNo: number;
  raw: RawRow;
  problems: string[];
  input: EquipmentInput | null;
}

const yes = (v: string) => /^(y|yes|true|1)$/i.test(v.trim());
const no = (v: string) => /^(n|no|false|0)$/i.test(v.trim());

export function checkEquipmentRows(rows: readonly { rowNo: number; raw: RawRow }[], ctx: ImportContext): CheckedRow[] {
  const used = new Set(ctx.takenIds.map((x) => x.toLowerCase()));
  const facilityUsed = new Set(ctx.takenFacilityIds);
  const ids = [...ctx.takenIds];
  const out: CheckedRow[] = [];
  for (const { rowNo, raw } of rows) {
    const problems: string[] = [];
    const bad = (m: string) => problems.push(`Row ${rowNo}: ${m}`);
    const v = (k: ImportKey) => (raw[k] ?? "").trim();
    const len = (k: ImportKey, max: number, what: string) => {
      if (v(k).length > max) bad(`${what} is longer than ${max} characters.`);
    };
    const name = v("name");
    if (!name) bad("the name is empty.");
    len("name", LIMIT.name, "The name");
    len("makeModel", LIMIT.name, "Make and model");
    len("serialNo", LIMIT.short, "The serial number");
    len("location", LIMIT.short, "The location");
    len("notes", LIMIT.text, "The notes");

    const deptCode = ctx.depts.get(v("dept").toLowerCase()) ?? "";
    if (!v("dept")) bad("the department is empty.");
    else if (!deptCode) bad(`the department "${v("dept").slice(0, 40)}" is not one of the departments (use its code or name).`);

    let equipmentId = v("equipmentId");
    if (!equipmentId) {
      const next = nextEquipmentId(ctx.pattern, ids);
      if (!next) bad("the equipment ID is empty, and Settings > Maintenance has no pattern to number it from.");
      else equipmentId = next;
    } else {
      const p = idProblem(ctx.pattern, equipmentId, LIMIT.id);
      if (p) bad(p);
      else if (used.has(equipmentId.toLowerCase())) bad(`the equipment ID ${equipmentId} is already used.`);
    }

    const date = (k: ImportKey, what: string): string | null => {
      if (!v(k)) return null;
      const d = parseDateText(v(k));
      if (!d) bad(`${what} "${v(k).slice(0, 20)}" is not a date (write it as dd-mm-yyyy).`);
      return d;
    };
    const purchaseDate = date("purchaseDate", "the purchase date");
    const lastCalibratedOn = date("lastCalibratedOn", "the last calibration date");
    const nextDueOn = date("nextDueOn", "the calibration due date");
    if (lastCalibratedOn && lastCalibratedOn > ctx.today) bad("the last calibration date is in the future.");
    if (lastCalibratedOn && nextDueOn && nextDueOn < lastCalibratedOn) bad("the calibration due date is before the last calibration date.");

    let needsCalibration = true;
    if (v("needsCalibration")) {
      if (yes(v("needsCalibration"))) needsCalibration = true;
      else if (no(v("needsCalibration"))) needsCalibration = false;
      else bad(`"Calibration needed" must be Yes or No.`);
    }
    if (!needsCalibration && (lastCalibratedOn || nextDueOn)) bad("a machine that needs no calibration cannot have calibration dates.");

    let intervalMonths: number | null = null;
    if (v("intervalMonths")) {
      const n = typedNumber(v("intervalMonths"));
      if (!Number.isInteger(n) || n < 1 || n > 120) bad("the calibration interval must be a whole number of months from 1 to 120.");
      else intervalMonths = n;
    }

    let facilityId: string | null = null;
    if (v("facility")) {
      const hits = ctx.facilities.filter((f) => f.name.trim().toLowerCase() === v("facility").toLowerCase() && (!deptCode || f.deptCode === deptCode));
      if (hits.length !== 1) bad(hits.length ? `the facility "${v("facility").slice(0, 40)}" matches more than one facility.` : `the facility "${v("facility").slice(0, 40)}" is not in the rate card of that department.`);
      else if (facilityUsed.has(hits[0].id)) bad(`the facility "${hits[0].name}" already belongs to another machine in service.`);
      else facilityId = hits[0].id;
    }

    if (!problems.length) {
      used.add(equipmentId.toLowerCase());
      ids.push(equipmentId);
      if (facilityId) facilityUsed.add(facilityId);
    }
    out.push({
      rowNo,
      raw,
      problems,
      input: problems.length
        ? null
        : { equipmentId, name, deptCode, makeModel: v("makeModel"), serialNo: v("serialNo"), location: v("location"), purchaseDate, needsCalibration, intervalMonths, lastCalibratedOn, nextDueOn, facilityId, notes: v("notes") },
    });
  }
  return out;
}

