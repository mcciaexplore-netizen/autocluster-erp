"use server";

/**
 * Settings > Purchase, item master import (Module 8): a person chooses the file, sees every row as Add, Fill in, Skipped or Problem
 * (nothing is saved by the preview), ticks what to import and imports it. Nothing from the file is kept except the items.
 */
import { z } from "zod";
import { db } from "@/db";
import { loadMasterContext, importItemMaster, masterChoices } from "@/db/purchase-item-writer";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { checkMasterRows, importableRows, type CheckedMasterRow, type MasterCheck, type MasterMapping } from "@/lib/purchase/item-master";
import { readMasterFile } from "@/lib/purchase/item-master-read";

const choice = z.object({ deptCode: z.string().max(20).nullable(), categoryId: uuid.nullable() });
const mappingSchema = z.object({ categoryId: z.string().max(40), unitId: z.string().max(40), groups: z.record(z.string().max(300), choice) });
const tickedSchema = z.array(z.number().int().min(1).max(1_000_000)).max(10_000);

export interface MasterPreview {
  fileName: string;
  check: MasterCheck;
  choices: Awaited<ReturnType<typeof masterChoices>>;
}

async function read(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new UserFacingError("Please choose the file first.");
  const rows = await readMasterFile(file.name, new Uint8Array(await file.arrayBuffer()));
  const mapping = mappingSchema.parse(JSON.parse(String(form.get("mapping") ?? "{}"))) as MasterMapping;
  return { file, rows, mapping };
}

/** Reads the file and checks every row. Nothing is saved. */
export async function previewItemMasterAction(form: FormData) {
  return runAction(
    "purchase.import",
    async (): Promise<MasterPreview> => {
      const { file, rows, mapping } = await read(form);
      const check = checkMasterRows(rows, await loadMasterContext(db), mapping);
      return { fileName: file.name.slice(0, 200), check, choices: await masterChoices(db) };
    },
    { module: "purchase" },
  );
}

/** Imports the rows that are ticked and can be imported. Every row is checked again here. */
export async function importItemMasterAction(form: FormData) {
  return runAction(
    "purchase.import",
    async (me) => {
      const { file, rows, mapping } = await read(form);
      const ticked = tickedSchema.parse(JSON.parse(String(form.get("ticked") ?? "[]")));
      const check = checkMasterRows(rows, await loadMasterContext(db), mapping);
      if (check.mappingProblem) throw new UserFacingError(check.mappingProblem);
      const chosen: CheckedMasterRow[] = importableRows(check, ticked);
      return importItemMaster(db, chosen, mapping.unitId, me.id, file.name);
    },
    { module: "purchase" },
  );
}
