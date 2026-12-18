"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { findBlockedDeactivations, importStaffRows, importVendorRows, loadStaffImportLists, loadVendorImportExisting } from "@/db/payadv/import-writer";
import { UserFacingError } from "@/db/quote-writer";
import { allowPa, type PaContext } from "@/lib/payadv/context";
import { ImportFileError } from "@/lib/payadv/import/errors";
import { problemRowsWorkbook, readStaffFile, readVendorFile } from "@/lib/payadv/import/excel";
import { checkStaffRows, type CheckedStaffRow } from "@/lib/payadv/import/staff";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES } from "@/lib/payadv/import/table";
import { checkVendorRows, type CheckedVendorRow } from "@/lib/payadv/import/vendors";
import type { MasterResult } from "@/lib/payadv/masters/result";
import type { PaPermission } from "@/lib/payadv/permissions";

/** One row of a preview. */
export interface ImportPreviewRow {
  rowNo: number;
  name: string;
  /** What saving would do: add a new one, or update one that is already there. */
  action: "add" | "update";
  ok: boolean;
  problems: string[];
}

export interface ImportPreview {
  fileName: string;
  skippedExample: boolean;
  rows: ImportPreviewRow[];
  toAdd: number;
  toUpdate: number;
  withProblems: number;
}

/**
 * Staff import needs "staff.manage", vendor import "vendors.manage" (each in the person's own
 * organisation). The file is read and checked on the server every time: the browser only sends the
 * file, never rows or ids, and nothing is saved unless every row is correct (all-or-nothing).
 */
async function run<T>(perm: PaPermission, fn: (ctx: PaContext) => Promise<T>, revalidate = false): Promise<MasterResult<T>> {
  const g = await allowPa(perm);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn(g.ctx);
    if (revalidate) revalidatePath("/payment-desk", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ImportFileError || e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: "The file details didn't come through. Please upload the file again." };
    console.error("payadv import", e);
    return { ok: false, message: "We couldn't read that file right now. Please try again." };
  }
}

async function fileFrom(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new ImportFileError("Please choose the filled-in file first.");
  if (file.size > MAX_IMPORT_BYTES) throw new ImportFileError(IMPORT_TOO_BIG);
  return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name.replace(/[^\w .()-]/g, "").slice(0, 200) || "file" };
}

// ---- staff -----------------------------------------------------------------------------------------

async function checkStaffFile(ctx: PaContext, form: FormData) {
  const { bytes, name } = await fileFrom(form);
  const { rows, skippedExample } = await readStaffFile(bytes, name);
  const lists = await loadStaffImportLists(db, ctx.org.id);
  const checked: CheckedStaffRow[] = checkStaffRows(rows, lists);
  // Switching someone off who open requests depend on is the original's warn-then-confirm rule; a file can't confirm, so it is reported.
  const blocked = await findBlockedDeactivations(db, ctx.org.id, checked.flatMap((c) => (c.input ? [c.input] : [])));
  for (const c of checked) {
    const b = blocked.get(c.rowNo);
    if (b) {
      c.problems.push(`Row ${c.rowNo}: ${b.name} has ${b.count} submission(s) still in progress that depend on them. Deactivate them in Staff (it asks you to confirm), or leave Active empty here.`);
      c.input = null;
    }
  }
  return { checked, fileName: name, skippedExample };
}

function staffPreview(c: { checked: CheckedStaffRow[]; fileName: string; skippedExample: boolean }): ImportPreview {
  const rows = c.checked.map((r) => ({ rowNo: r.rowNo, name: r.raw.fullName ?? "", action: r.action ?? "add", ok: !r.problems.length, problems: r.problems }));
  return { fileName: c.fileName, skippedExample: c.skippedExample, rows, toAdd: rows.filter((r) => r.ok && r.action === "add").length, toUpdate: rows.filter((r) => r.ok && r.action === "update").length, withProblems: rows.filter((r) => !r.ok).length };
}

/** Step 3: reads the uploaded file and checks every row. Nothing is saved. */
export async function previewStaffImportAction(form: FormData) {
  return run("staff.manage", async (ctx) => staffPreview(await checkStaffFile(ctx, form)));
}

/** Step 4: imports every row, or nothing at all. The file is checked again here. */
export async function importStaffAction(form: FormData) {
  return run(
    "staff.manage",
    async (ctx) => {
      const c = await checkStaffFile(ctx, form);
      const bad = c.checked.filter((r) => r.problems.length).length;
      if (bad) throw new UserFacingError(`Nothing was imported: ${bad} ${bad === 1 ? "row has" : "rows have"} problems. Please fix them and upload the file again.`);
      return importStaffRows(db, ctx.org.id, c.checked.map((r) => r.input!));
    },
    true,
  );
}

/** "Download problem rows": the bad rows with their problems listed, as an Excel file (base64). */
export async function staffProblemRowsAction(form: FormData) {
  return run("staff.manage", async (ctx) => {
    const c = await checkStaffFile(ctx, form);
    const bad = c.checked.filter((r) => r.problems.length);
    const bytes = await problemRowsWorkbook("staff", bad);
    return { base64: Buffer.from(bytes).toString("base64"), fileName: `Staff-to-fix-${bad.length}-${bad.length === 1 ? "row" : "rows"}.xlsx` };
  });
}

// ---- vendors ---------------------------------------------------------------------------------------

async function checkVendorFile(ctx: PaContext, form: FormData) {
  const { bytes, name } = await fileFrom(form);
  const { rows, skippedExample } = await readVendorFile(bytes, name);
  const checked: CheckedVendorRow[] = checkVendorRows(rows, await loadVendorImportExisting(db, ctx.org.id));
  return { checked, fileName: name, skippedExample };
}

export async function previewVendorImportAction(form: FormData) {
  return run("vendors.manage", async (ctx) => {
    const c = await checkVendorFile(ctx, form);
    const rows = c.checked.map((r) => ({ rowNo: r.rowNo, name: r.raw.companyName ?? "", action: r.action ?? ("add" as const), ok: !r.problems.length, problems: r.problems }));
    const preview: ImportPreview = { fileName: c.fileName, skippedExample: c.skippedExample, rows, toAdd: rows.filter((r) => r.ok && r.action === "add").length, toUpdate: rows.filter((r) => r.ok && r.action === "update").length, withProblems: rows.filter((r) => !r.ok).length };
    return preview;
  });
}

export async function importVendorsAction(form: FormData) {
  return run(
    "vendors.manage",
    async (ctx) => {
      const c = await checkVendorFile(ctx, form);
      const bad = c.checked.filter((r) => r.problems.length).length;
      if (bad) throw new UserFacingError(`Nothing was imported: ${bad} ${bad === 1 ? "row has" : "rows have"} problems. Please fix them and upload the file again.`);
      return importVendorRows(db, ctx.org.id, c.checked.map((r) => r.input!));
    },
    true,
  );
}

export async function vendorProblemRowsAction(form: FormData) {
  return run("vendors.manage", async (ctx) => {
    const c = await checkVendorFile(ctx, form);
    const bad = c.checked.filter((r) => r.problems.length);
    const bytes = await problemRowsWorkbook("vendors", bad);
    return { base64: Buffer.from(bytes).toString("base64"), fileName: `Vendors-to-fix-${bad.length}-${bad.length === 1 ? "row" : "rows"}.xlsx` };
  });
}
