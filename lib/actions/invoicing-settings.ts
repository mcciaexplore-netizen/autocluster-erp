"use server";

/** Settings > Invoicing: PAN and bank details, pictures, printed texts, GST and rounding, copies, reminders, document numbers, the HSN / SAC list. */
import { z } from "zod";
import { db } from "@/db";
import { saveFacilityCode } from "@/db/invoicing-facility-codes";
import { importTaxCodes, listTaxCodes, saveInvoiceSettings, saveNumberRule, saveTaxCode, setTaxCodeActive } from "@/db/invoicing-settings-writer";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { readTaxCodeSheet } from "@/lib/invoicing/tax-codes-excel";
import { IMPORT_MODES } from "@/lib/invoicing/tax-codes";

const OPTS = { module: "invoicing" } as const;
const text = (max = 2000) => z.string().max(max);

const settingsSchema = z.object({
  pan: text(40),
  bankAccountName: text(400),
  bankName: text(400),
  bankBranch: text(400),
  bankAccountNo: text(200),
  bankIfsc: text(40),
  logoFileId: uuid.nullable(),
  sealFileId: uuid.nullable(),
  signatureFileId: uuid.nullable(),
  signatoryLabel: text(400),
  footerLine: text(1000),
  rounding: text(20),
  wordsOnly: z.boolean(),
  showPlaceOfSupply: z.boolean(),
  showEway: z.boolean(),
  showTransport: z.boolean(),
  gstRates: z.array(z.number()).max(50),
  copies: z.array(text(400)).max(20),
  defaultPaymentTerms: text(3000),
  defaultDeliveryTerms: text(3000),
  defaultNotes: text(3000),
  taxNote: text(2000),
  declarationText: text(6000),
  certificateText: text(8000),
  computerGeneratedText: text(1000),
  remindersOn: z.boolean(),
  remindDaysBefore: z.number().int(),
  remindEveryDays: z.number().int(),
  fyStartMonth: z.number().int(),
  einvoiceMode: text(20),
});

export async function saveInvoiceSettingsAction(input: unknown) {
  return runAction("invoicing.settings", async () => {
    await saveInvoiceSettings(db, settingsSchema.parse(input));
    return {};
  }, OPTS);
}

export async function saveNumberRuleAction(kind: string, input: unknown) {
  return runAction("invoicing.settings", async () => {
    const v = z.object({ prefix: text(200), pattern: text(400), scope: text(20), reset: text(20), startNo: z.number() }).parse(input);
    await saveNumberRule(db, z.string().max(30).parse(kind), v);
    return {};
  }, OPTS);
}

const taxCode = z.object({ id: z.number().int().optional(), deptCode: text(20), name: text(1000), code: text(100), uom: text(100), gstRate: text(20), isActive: z.boolean() });

export async function saveTaxCodeAction(input: unknown) {
  return runAction("invoicing.settings", async () => {
    await saveTaxCode(db, taxCode.parse(input));
    return {};
  }, OPTS);
}

/** The SAC code of one facility on the rate card; an empty code takes the assignment away. */
export async function saveFacilityCodeAction(facilityId: string, code: string) {
  return runAction("invoicing.settings", async () => {
    await saveFacilityCode(db, uuid.parse(facilityId), text(40).parse(code));
    return {};
  }, OPTS);
}

export async function setTaxCodeActiveAction(id: number, active: boolean) {
  return runAction("invoicing.settings", async () => {
    await setTaxCodeActive(db, z.number().int().parse(id), !!active);
    return {};
  }, OPTS);
}

/** The list, a page at a time, for the search box in Settings > Invoicing. */
export async function searchTaxCodesAction(input: unknown) {
  return runAction("invoicing.settings", async () => {
    const v = z.object({ q: text(200), deptCode: text(20), noRate: z.boolean(), offset: z.number().int().min(0).max(100000) }).parse(input);
    const r = await listTaxCodes(db, { q: v.q, deptCode: v.deptCode || undefined, noRate: v.noRate, limit: 50, offset: v.offset });
    return {
      total: r.total,
      rows: r.rows.map((x) => ({ id: x.id, deptCode: x.deptCode, name: x.name, code: x.code, uom: x.uom, gstRate: x.gstRate ?? "", itemNo: x.itemNo, isActive: x.isActive })),
    };
  }, OPTS);
}

/** Reads an uploaded sheet of items and tariff codes. "checkOnly" counts what would happen without saving. */
export async function importTaxCodesAction(form: FormData) {
  return runAction("invoicing.settings", async () => {
    const file = form instanceof FormData ? form.get("file") : null;
    if (!(file instanceof File) || !file.size) throw new UserFacingError("Please choose the Excel file first.");
    if (!/\.xlsx$/i.test(file.name)) throw new UserFacingError("Please upload an Excel file (.xlsx). If you have a .xls or .csv file, open it in Excel and save it as .xlsx.");
    const mode = z.enum(IMPORT_MODES).parse(form.get("mode"));
    const checkOnly = form.get("checkOnly") === "1";
    const { rows, sheet } = await readTaxCodeSheet(new Uint8Array(await file.arrayBuffer()));
    const summary = await importTaxCodes(db, rows, mode, checkOnly);
    return { sheet, ...summary };
  }, OPTS);
}
