"use server";

/**
 * The equipment register (Module 9): add, change, retire and reinstate machines, and import them from Excel or CSV. A machine is never
 * deleted. Adding and changing are limited to the person's own departments (maintenance.equipment). Every action checks the permission,
 * that Maintenance is switched on, and the department of the machine again here: hiding a button is never the protection.
 */
import { z } from "zod";
import { db } from "@/db";
import { createEquipment, importEquipment, reinstateEquipment, retireEquipment, updateEquipment } from "@/db/maintenance-equipment-writer";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import { denyMessage } from "@/lib/auth/guard";
import { runAction, uuid } from "@/lib/actions/run-action";
import { getImportContext } from "@/lib/maintenance-data";
import { inDept, machineDept } from "@/lib/maintenance-guard";
import { equipmentProblemRowsWorkbook, readEquipmentImportFile } from "@/lib/maintenance/excel";
import { checkEquipmentRows, IMPORT_COLUMNS, type CheckedRow, type RawRow } from "@/lib/maintenance/import";
import { LIMIT } from "@/lib/maintenance/limits";
import type { ImportPreviewRow } from "@/lib/maintenance/views";

const OPTS = { module: "maintenance" } as const;
const PERM = "maintenance.equipment" as const;

const form = z.object({
  equipmentId: z.string().max(200),
  name: z.string().max(1000),
  deptCode: z.string().max(40),
  makeModel: z.string().max(1000),
  serialNo: z.string().max(1000),
  location: z.string().max(1000),
  purchaseDate: z.string().max(10).nullable(),
  facilityId: uuid.nullable(),
  notes: z.string().max(10000),
  photoFileId: uuid.nullable(),
  needsCalibration: z.boolean(),
  intervalMonths: z.number().int().nullable(),
});
const reason = z.string().max(2000).nullable().optional();

export async function createEquipmentAction(input: unknown) {
  return runAction(
    PERM,
    async (me) => {
      const v = form.parse(input);
      inDept(me, PERM, v.deptCode);
      return createEquipment(db, me.id, v);
    },
    OPTS,
  );
}

export async function updateEquipmentAction(id: string, input: unknown, why?: string | null) {
  return runAction(
    PERM,
    async (me) => {
      const mid = uuid.parse(id);
      const v = form.parse(input);
      const r = reason.parse(why) ?? null;
      inDept(me, PERM, await machineDept(mid));
      inDept(me, PERM, v.deptCode); // and the department it is moved to
      await updateEquipment(db, me.id, mid, v, r);
      return {};
    },
    OPTS,
  );
}

export async function retireEquipmentAction(id: string, why: string) {
  return runAction(
    PERM,
    async (me) => {
      const mid = uuid.parse(id);
      inDept(me, PERM, await machineDept(mid));
      await retireEquipment(db, me.id, mid, z.string().max(2000).parse(why));
      return {};
    },
    OPTS,
  );
}

export async function reinstateEquipmentAction(id: string, why: string) {
  return runAction(
    PERM,
    async (me) => {
      const mid = uuid.parse(id);
      inDept(me, PERM, await machineDept(mid));
      await reinstateEquipment(db, me.id, mid, z.string().max(2000).parse(why));
      return {};
    },
    OPTS,
  );
}

// ---- Import from Excel or CSV --------------------------------------------------------------------------------------------------

const rawRow = z.object(Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, z.string().max(6000).optional()])) as Record<string, z.ZodOptional<z.ZodString>>);
const rowsSchema = z.array(z.object({ rowNo: z.number().int().min(1).max(100000), raw: rawRow })).min(1).max(LIMIT.importRows);

/** Checks every row against what is already there, and refuses rows in departments the person may not add machines to. */
async function check(me: Parameters<typeof can>[0], rows: unknown): Promise<CheckedRow[]> {
  const checked = checkEquipmentRows(rowsSchema.parse(rows) as { rowNo: number; raw: RawRow }[], await getImportContext());
  return checked.map((c) => {
    if (c.input && !can(me, PERM, { dept: c.input.deptCode })) return { ...c, input: null, problems: [`Row ${c.rowNo}: ${denyMessage(PERM, c.input.deptCode)}`] };
    return c;
  });
}

function preview(c: CheckedRow): ImportPreviewRow {
  const i = c.input;
  return {
    rowNo: c.rowNo,
    raw: c.raw,
    ok: !c.problems.length,
    problems: c.problems,
    name: c.raw.name ?? "",
    equipmentId: i?.equipmentId ?? c.raw.equipmentId ?? "",
    dept: i?.deptCode ?? c.raw.dept ?? "",
    calibration: i ? [i.needsCalibration ? "needed" : "not needed", i.lastCalibratedOn ? `last ${i.lastCalibratedOn}` : "", i.nextDueOn ? `due ${i.nextDueOn}` : ""].filter(Boolean).join(", ") : "",
  };
}

/** Reads the uploaded file and checks every row. Nothing is saved yet. */
export async function previewEquipmentImportAction(data: FormData) {
  return runAction(
    PERM,
    async (me) => {
      const file = data.get("file");
      if (!(file instanceof File) || !file.size) throw new UserFacingError("Please choose the filled-in Excel or CSV file first.");
      if (!/\.(xlsx|csv)$/i.test(file.name)) throw new UserFacingError("Please upload an Excel file (.xlsx) or a .csv file. If you have an older .xls file, open it in Excel and save it as .xlsx.");
      const { rows, skippedExample } = await readEquipmentImportFile(new Uint8Array(await file.arrayBuffer()), file.name);
      const checked = await check(me, rows);
      return { fileName: file.name.slice(0, 200), rows: checked.map(preview), skippedExample };
    },
    OPTS,
  );
}

/** Imports the good rows. Every row is checked again here, so only good rows are ever saved. */
export async function importEquipmentAction(rows: { rowNo: number; raw: RawRow }[], fileName: string) {
  return runAction(
    PERM,
    async (me) => {
      const good = (await check(me, rows)).filter((c) => !c.problems.length && c.input);
      if (!good.length) throw new UserFacingError("None of these rows can be imported. Please fix the problems and upload the file again.");
      const name = z.string().max(200).parse(fileName).replace(/[^\w .()-]/g, "");
      return importEquipment(db, me.id, good.map((c) => c.input!), name);
    },
    OPTS,
  );
}

/** "Download problem rows": the bad rows with their problems listed, as an Excel file (base64). */
export async function equipmentProblemRowsAction(rows: { rowNo: number; raw: RawRow }[]) {
  return runAction(
    PERM,
    async (me) => {
      const bad = (await check(me, rows)).filter((c) => c.problems.length);
      const bytes = await equipmentProblemRowsWorkbook(bad);
      return { base64: Buffer.from(bytes).toString("base64"), fileName: `Machines-to-fix-${bad.length}-${bad.length === 1 ? "row" : "rows"}.xlsx` };
    },
    OPTS,
  );
}
