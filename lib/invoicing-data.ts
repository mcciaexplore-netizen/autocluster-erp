/**
 * What Settings > Invoicing reads (Module 7). The signed-in person is checked first, and a switched-off module refuses every loader.
 * Values come back as plain text so the screen can edit them; nothing is filled in for ACDRI.
 */
import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { ensureInvoicingDefaults, getInvoiceSettings } from "@/db/invoicing-common";
import { listFacilityCodes, type FacilityCodeRow } from "@/db/invoicing-facility-codes";
import { listTaxCodes } from "@/db/invoicing-settings-writer";
import { departments, invoiceNumberRules, invoiceTaxCodes, settings } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { stateByCode } from "@/lib/india";
import { INVOICE_KINDS, KIND_EXAMPLE, KIND_LABEL, numberProblem, type InvoiceKind } from "@/lib/invoicing/number";
import { instituteNotice, type InvoiceSettingsInput } from "@/lib/invoicing/settings";

export interface TaxCodeRowData {
  id: number;
  deptCode: string;
  name: string;
  code: string;
  uom: string;
  gstRate: string;
  itemNo: string;
  isActive: boolean;
}

export interface InvoicingSettingsData {
  /** What Settings > General and Settings > Quotations already hold: shown, changed there. */
  institute: { orgName: string; orgAddress: string; orgGstin: string; orgPhone: string; orgEmail: string; quoteCin: string; homeStateCode: string; homeStateName: string; defaultCreditDays: number; gstPct: string };
  settings: InvoiceSettingsInput;
  /** What Accounts still has to fill in before an invoice can be raised; null when nothing is missing. */
  notice: string | null;
  rules: { kind: InvoiceKind; label: string; example: string; prefix: string; pattern: string; scope: string; reset: string; startNo: number; notice: string | null }[];
  depts: { code: string; name: string }[];
  taxCodes: { total: number; noRate: number; rows: TaxCodeRowData[] };
  /** The facilities on the rate card, each with the SAC code Accounts assigned (empty = none yet). */
  facilities: FacilityCodeRow[];
}

export async function getInvoicingSettingsPage(): Promise<InvoicingSettingsData> {
  await connection();
  await need("invoicing.settings");
  await ensureInvoicingDefaults(db);
  const [s, rules, depts, org, first, [counts], facilities] = await Promise.all([
    getInvoiceSettings(db),
    db.select().from(invoiceNumberRules),
    db.select({ code: departments.code, name: departments.name }).from(departments).where(eq(departments.isActive, true)).orderBy(asc(departments.sortOrder), asc(departments.name)),
    db.select().from(settings).where(eq(settings.id, 1)),
    listTaxCodes(db, { limit: 50 }),
    db.select({ noRate: sql<number>`count(*) filter (where ${invoiceTaxCodes.gstRate} is null)::int` }).from(invoiceTaxCodes),
    listFacilityCodes(db),
  ]);
  const o = org[0];
  const institute = {
    orgName: o?.orgName ?? "",
    orgAddress: o?.orgAddress ?? "",
    orgGstin: o?.orgGstin ?? "",
    orgPhone: o?.orgPhone ?? "",
    orgEmail: o?.orgEmail ?? "",
    quoteCin: o?.quoteCin ?? "",
    homeStateCode: o?.homeStateCode ?? "",
    homeStateName: stateByCode(o?.homeStateCode)?.name ?? "",
    defaultCreditDays: o?.defaultCreditDays ?? 30,
    gstPct: o?.gstPct ?? "18",
  };
  const byKind = new Map(rules.map((r) => [r.kind, r]));
  return {
    institute,
    settings: {
      pan: s.pan,
      bankAccountName: s.bankAccountName,
      bankName: s.bankName,
      bankBranch: s.bankBranch,
      bankAccountNo: s.bankAccountNo,
      bankIfsc: s.bankIfsc,
      logoFileId: s.logoFileId,
      sealFileId: s.sealFileId,
      signatureFileId: s.signatureFileId,
      signatoryLabel: s.signatoryLabel,
      footerLine: s.footerLine,
      rounding: s.rounding,
      wordsOnly: s.wordsOnly,
      showPlaceOfSupply: s.showPlaceOfSupply,
      showEway: s.showEway,
      showTransport: s.showTransport,
      paymentReceipts: s.paymentReceipts,
      showTaxSummary: s.showTaxSummary,
      gstRates: s.gstRates,
      copies: s.copies,
      defaultPaymentTerms: s.defaultPaymentTerms,
      defaultDeliveryTerms: s.defaultDeliveryTerms,
      defaultNotes: s.defaultNotes,
      taxNote: s.taxNote,
      declarationText: s.declarationText,
      certificateText: s.certificateText,
      computerGeneratedText: s.computerGeneratedText,
      remindersOn: s.remindersOn,
      remindDaysBefore: s.remindDaysBefore,
      remindEveryDays: s.remindEveryDays,
      fyStartMonth: s.fyStartMonth,
      einvoiceMode: s.einvoiceMode,
    },
    notice: instituteNotice({ ...institute, pan: s.pan, bankAccountNo: s.bankAccountNo, bankIfsc: s.bankIfsc }),
    rules: INVOICE_KINDS.map((kind) => {
      const r = byKind.get(kind);
      return {
        kind,
        label: KIND_LABEL[kind],
        example: KIND_EXAMPLE[kind],
        prefix: r?.prefix ?? "",
        pattern: r?.pattern ?? "",
        scope: r?.scope ?? "",
        reset: r?.reset ?? "",
        startNo: r?.startNo ?? 1,
        notice: numberProblem(kind, r),
      };
    }),
    depts,
    taxCodes: { total: first.total, noRate: counts?.noRate ?? 0, rows: first.rows.map((x) => ({ id: x.id, deptCode: x.deptCode, name: x.name, code: x.code, uom: x.uom, gstRate: x.gstRate ?? "", itemNo: x.itemNo, isActive: x.isActive })) },
    facilities,
  };
}
