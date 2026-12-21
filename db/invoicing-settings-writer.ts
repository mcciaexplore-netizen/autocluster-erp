/**
 * Settings > Invoicing: the institute's PAN and bank details, the seal and signature pictures, what prints on the documents, GST choices,
 * rounding, copies, reminders, how each kind of document is numbered, and the HSN / SAC list. Every change is in the Activity log.
 * Nothing here is filled in for ACDRI: every text and every number pattern starts empty.
 */
import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { cleanSettings, LIMIT, settingsProblem, type InvoiceSettingsInput } from "@/lib/invoicing/settings";
import { isInvoiceKind, KIND_LABEL, ruleSaveProblem, type InvoiceKind } from "@/lib/invoicing/number";
import { checkTaxRow, MAX_TAX_IMPORT_ROWS, type ImportMode, type ImportPreview, type ImportSummary, type PreviewGroup, type RawTaxRow } from "@/lib/invoicing/tax-codes";
import type { DB } from "./client";
import { checkInvoiceFiles, ensureInvoicingDefaults, getInvoiceSettings, invLog, PICTURE_MIMES, SETTING_ENTITY } from "./invoicing-common";
import { UserFacingError } from "./quote-writer";
import { departments, invoiceNumberRules, invoiceSettings, invoiceTaxCodes } from "./schema";

const log = (db: DB, summary: string) => invLog(db, { type: SETTING_ENTITY, id: "invoicing" }, "changed", summary);

/** The fields of the settings row, with what the Activity log calls each. */
const FIELD_LABEL: Record<keyof InvoiceSettingsInput, string> = {
  pan: "PAN",
  bankAccountName: "bank account name",
  bankName: "bank name",
  bankBranch: "bank branch",
  bankAccountNo: "bank account number",
  bankIfsc: "IFSC code",
  logoFileId: "logo",
  sealFileId: "seal picture",
  signatureFileId: "signature picture",
  signatoryLabel: "signatory line",
  footerLine: "footer line",
  rounding: "rounding",
  wordsOnly: "'Only' after the amount in words",
  showPlaceOfSupply: "place of supply",
  showEway: "e-way bill lines",
  showTransport: "transport mode",
  paymentReceipts: "payment receipts",
  showTaxSummary: "GST tax summary table",
  gstRates: "GST rates",
  copies: "copies",
  defaultPaymentTerms: "payment terms",
  defaultDeliveryTerms: "delivery terms",
  defaultNotes: "notes",
  taxNote: "tax line",
  declarationText: "declaration",
  certificateText: "certificate text",
  computerGeneratedText: "computer-generated line",
  remindersOn: "reminders",
  remindDaysBefore: "days before the due date",
  remindEveryDays: "overdue reminder interval",
  fyStartMonth: "month the financial year starts",
  einvoiceMode: "how e-invoice details are entered",
};

export async function saveInvoiceSettings(db: DB, raw: InvoiceSettingsInput) {
  await ensureInvoicingDefaults(db);
  const problem = settingsProblem(raw);
  if (problem) throw new UserFacingError(problem);
  const input = cleanSettings(raw);
  const pictures = await checkInvoiceFiles(db, [input.logoFileId, input.sealFileId, input.signatureFileId].filter((x): x is string => !!x), "That picture could not be found. Please upload it again.");
  if (pictures.some((p) => !PICTURE_MIMES.includes(p.mime))) throw new UserFacingError("The logo, the seal and the signature must be PNG or JPG pictures.");
  const before = await getInvoiceSettings(db);
  await db
    .update(invoiceSettings)
    .set({ ...input, rounding: input.rounding, updatedAt: new Date() })
    .where(eq(invoiceSettings.id, 1));
  const changed = (Object.keys(FIELD_LABEL) as (keyof InvoiceSettingsInput)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(input[k]));
  if (changed.length) await log(db, `Changed the Invoicing settings: ${changed.map((k) => FIELD_LABEL[k]).join(", ")}.`);
}

export interface NumberRuleSave {
  prefix: string;
  pattern: string;
  scope: string;
  reset: string;
  startNo: number;
}

export async function saveNumberRule(db: DB, kind: string, input: NumberRuleSave) {
  if (!isInvoiceKind(kind)) throw new UserFacingError("Please choose which number to set up.");
  await ensureInvoicingDefaults(db);
  const rule = { prefix: input.prefix.trim(), pattern: input.pattern.trim(), scope: input.scope || null, reset: input.reset || null, startNo: Math.floor(Number(input.startNo)) };
  const problem = ruleSaveProblem(rule);
  if (problem) throw new UserFacingError(problem);
  await db.update(invoiceNumberRules).set({ ...rule, updatedAt: new Date() }).where(eq(invoiceNumberRules.kind, kind));
  await log(db, `Changed how ${KIND_LABEL[kind as InvoiceKind].toLowerCase()} numbers are made${rule.pattern ? ` (pattern ${rule.pattern})` : " (pattern cleared)"}.`);
}

// ---- The HSN / SAC list -------------------------------------------------------------------------------------------------------------------

export interface TaxCodeInput {
  id?: number;
  deptCode: string;
  name: string;
  code: string;
  uom: string;
  /** Percent; empty text = not set yet. */
  gstRate: string;
  isActive: boolean;
}

async function checkDept(db: DB, deptCode: string) {
  if (!deptCode) return;
  const [d] = await db.select({ code: departments.code }).from(departments).where(eq(departments.code, deptCode));
  if (!d) throw new UserFacingError("Please choose a department from the list, or leave it for any department.");
}

export function cleanRate(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 100 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-7) throw new UserFacingError("A GST rate must be between 0 and 100, with at most two decimal places.");
  return n.toFixed(2);
}

export async function saveTaxCode(db: DB, input: TaxCodeInput) {
  const name = input.name.replace(/\s+/g, " ").trim();
  const code = input.code.replace(/\s+/g, "");
  const uom = input.uom.trim();
  if (!name) throw new UserFacingError("Please write what the item or service is called.");
  if (name.length > LIMIT.taxName) throw new UserFacingError(`Please keep the name under ${LIMIT.taxName} characters.`);
  if (code && !/^[0-9A-Za-z]+$/.test(code)) throw new UserFacingError("The HSN or SAC code may only hold letters and numbers.");
  if (code.length > LIMIT.taxCode) throw new UserFacingError(`Please keep the code under ${LIMIT.taxCode} characters.`);
  if (uom.length > LIMIT.taxUom) throw new UserFacingError(`Please keep the unit under ${LIMIT.taxUom} characters.`);
  const gstRate = cleanRate(input.gstRate);
  const deptCode = input.deptCode.trim();
  await checkDept(db, deptCode);
  const [clash] = await db
    .select({ id: invoiceTaxCodes.id })
    .from(invoiceTaxCodes)
    .where(and(eq(invoiceTaxCodes.deptCode, deptCode), eq(invoiceTaxCodes.name, name)));
  if (clash && clash.id !== input.id) throw new UserFacingError("This department already has an item with this name. Change that one instead.");
  if (input.id != null) {
    const done = await db
      .update(invoiceTaxCodes)
      .set({ deptCode, name, code, uom, gstRate, isActive: input.isActive, updatedAt: new Date() })
      .where(eq(invoiceTaxCodes.id, input.id))
      .returning({ id: invoiceTaxCodes.id });
    if (!done.length) throw new UserFacingError("This item could not be found. It may have been removed.");
    await log(db, `Changed the HSN / SAC item ${name}.`);
    return;
  }
  await db.insert(invoiceTaxCodes).values({ deptCode, name, code, uom, gstRate, isActive: input.isActive, source: "MANUAL" });
  await log(db, `Added the HSN / SAC item ${name}.`);
}

/** The list is never emptied by deleting: an item is switched off and left out of new choices (old documents keep what they printed). */
export async function setTaxCodeActive(db: DB, id: number, active: boolean) {
  const done = await db.update(invoiceTaxCodes).set({ isActive: active, updatedAt: new Date() }).where(eq(invoiceTaxCodes.id, id)).returning({ name: invoiceTaxCodes.name });
  if (!done.length) throw new UserFacingError("This item could not be found. It may have been removed.");
  await log(db, `${active ? "Switched on" : "Switched off"} the HSN / SAC item ${done[0].name}.`);
}

export interface TaxCodeFilter {
  q?: string;
  deptCode?: string;
  /** Only items with no GST rate yet. */
  noRate?: boolean;
  activeOnly?: boolean;
  limit?: number;
  offset?: number;
}

export async function listTaxCodes(db: DB, f: TaxCodeFilter) {
  const where: SQL[] = [];
  const q = (f.q ?? "").trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    where.push(or(ilike(invoiceTaxCodes.name, like), ilike(invoiceTaxCodes.code, like), ilike(invoiceTaxCodes.itemNo, like))!);
  }
  if (f.deptCode) where.push(eq(invoiceTaxCodes.deptCode, f.deptCode));
  if (f.noRate) where.push(sql`${invoiceTaxCodes.gstRate} is null`);
  if (f.activeOnly) where.push(eq(invoiceTaxCodes.isActive, true));
  const cond = where.length ? and(...where) : undefined;
  const limit = Math.min(Math.max(Math.floor(f.limit ?? 50), 1), 200);
  const [rows, [{ n }]] = await Promise.all([
    db.select().from(invoiceTaxCodes).where(cond).orderBy(asc(invoiceTaxCodes.name), asc(invoiceTaxCodes.id)).limit(limit).offset(Math.max(Math.floor(f.offset ?? 0), 0)),
    db.select({ n: sql<number>`count(*)::int` }).from(invoiceTaxCodes).where(cond),
  ]);
  return { rows, total: n };
}

/**
 * What a sheet holds, before anything is saved: the SERVICE rows (a code starting with 99) by department, one row for each distinct
 * code and description, each marked new, changed or already there. Goods rows, rows with no code and rows with no description are never
 * offered. The person ticks what to keep; importTaxCodes then takes only those rows.
 */
export async function previewTaxCodes(db: DB, rows: { rowNo: number; raw: RawTaxRow }[], sheet: string): Promise<ImportPreview> {
  if (rows.length > MAX_TAX_IMPORT_ROWS) throw new UserFacingError(`The file has ${rows.length} rows. Please import at most ${MAX_TAX_IMPORT_ROWS} at a time.`);
  const depts = await db.select({ code: departments.code, name: departments.name }).from(departments).orderBy(departments.name);
  const known = new Set(depts.map((d) => d.code.toUpperCase()));
  const nameOf = new Map(depts.map((d) => [d.code.toUpperCase(), d.name]));
  const existing = new Map((await db.select().from(invoiceTaxCodes)).map((e) => [`${e.deptCode}\u0000${e.name}`, e]));
  const preview: ImportPreview = { sheet, rowsRead: rows.length, skipped: 0, skippedSample: [], repeated: 0, groups: [] };
  const seen = new Set<string>();
  const by = new Map<string, PreviewGroup>();
  for (const { rowNo, raw } of rows) {
    const r = checkTaxRow(raw, "SERVICES", known);
    if (!r.ok) {
      preview.skipped++;
      if (preview.skippedSample.length < 8) preview.skippedSample.push([rowNo, r.reason]);
      continue;
    }
    const same = `${r.row.code}\u0000${r.row.name.toLowerCase()}`;
    if (seen.has(same)) {
      preview.repeated++;
      continue;
    }
    seen.add(same);
    const e = existing.get(`${r.row.deptCode}\u0000${r.row.name}`);
    const state = !e ? "NEW" : (r.row.code || e.code) === e.code && (r.row.uom || e.uom) === e.uom && (r.row.itemNo || e.itemNo) === e.itemNo ? "SAME" : "CHANGED";
    let g = by.get(r.row.deptCode);
    if (!g) {
      g = { deptCode: r.row.deptCode, deptName: r.row.deptCode ? (nameOf.get(r.row.deptCode) ?? r.row.deptCode) : "", items: [] };
      by.set(r.row.deptCode, g);
    }
    g.items.push({ rowNo, name: r.row.name, code: r.row.code, uom: r.row.uom, itemNo: r.row.itemNo, state });
  }
  for (const g of by.values()) g.items.sort((a, b) => a.name.localeCompare(b.name) || a.rowNo - b.rowNo);
  preview.groups = [...by.values()].sort((a, b) => (a.deptCode === "" ? 1 : 0) - (b.deptCode === "" ? 1 : 0) || a.deptName.localeCompare(b.deptName));
  return preview;
}

/**
 * Imports a sheet's rows: a new (department, description) is added; one already there takes the sheet's code, unit and item number when
 * they differ. A GST rate typed by hand and the switched-off state are never touched. Importing the same sheet twice changes nothing.
 * `checkOnly` reads and counts without saving.
 */
export async function importTaxCodes(db: DB, allRows: { rowNo: number; raw: RawTaxRow }[], mode: ImportMode, checkOnly: boolean, only?: ReadonlySet<number>): Promise<ImportSummary> {
  if (allRows.length > MAX_TAX_IMPORT_ROWS) throw new UserFacingError(`The file has ${allRows.length} rows. Please import at most ${MAX_TAX_IMPORT_ROWS} at a time.`);
  // "only": the rows the person ticked in the preview (by sheet row number); every other row is left alone.
  const rows = only ? allRows.filter((r) => only.has(r.rowNo)) : allRows;
  const depts = new Set((await db.select({ code: departments.code }).from(departments)).map((d) => d.code.toUpperCase()));
  const summary: ImportSummary = { rowsRead: rows.length, added: 0, updated: 0, unchanged: 0, skipped: 0, skippedSample: [], unknownGroups: 0, repeated: 0, checkedOnly: checkOnly };
  const wanted = new Map<string, ReturnType<typeof checkTaxRow> & { ok: true }>();
  for (const { rowNo, raw } of rows) {
    const r = checkTaxRow(raw, mode, depts);
    if (!r.ok) {
      summary.skipped++;
      if (summary.skippedSample.length < 8) summary.skippedSample.push([rowNo, r.reason]);
      continue;
    }
    const key = `${r.row.deptCode}\u0000${r.row.name}`;
    if (wanted.has(key)) summary.repeated++;
    wanted.set(key, r);
  }
  summary.unknownGroups = [...wanted.values()].filter((r) => r.unknownGroup).length;
  const run = async (tx: DB) => {
    const existing = new Map((await tx.select().from(invoiceTaxCodes)).map((e) => [`${e.deptCode}\u0000${e.name}`, e]));
    const adds: (typeof invoiceTaxCodes.$inferInsert)[] = [];
    for (const [key, { row }] of wanted) {
      const e = existing.get(key);
      if (!e) {
        summary.added++;
        adds.push({ deptCode: row.deptCode, name: row.name, code: row.code, uom: row.uom, itemNo: row.itemNo, source: "IMPORT" });
        continue;
      }
      // A blank cell in the sheet never wipes what is already there.
      const code = row.code || e.code;
      const uom = row.uom || e.uom;
      const itemNo = row.itemNo || e.itemNo;
      if (code === e.code && uom === e.uom && itemNo === e.itemNo) {
        summary.unchanged++;
        continue;
      }
      summary.updated++;
      if (!checkOnly) await tx.update(invoiceTaxCodes).set({ code, uom, itemNo, updatedAt: new Date() }).where(eq(invoiceTaxCodes.id, e.id));
    }
    if (!checkOnly) for (let i = 0; i < adds.length; i += 500) await tx.insert(invoiceTaxCodes).values(adds.slice(i, i + 500));
  };
  if (checkOnly) await run(db);
  else await db.transaction(async (tx) => run(tx as unknown as DB));
  if (!checkOnly && (summary.added || summary.updated)) await log(db, `Imported the HSN / SAC list from a sheet: ${summary.added} added, ${summary.updated} updated, ${summary.skipped} skipped.`);
  return summary;
}
