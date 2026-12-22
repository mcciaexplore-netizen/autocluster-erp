/**
 * Invoicing (Module 7), shared by the writers: the Activity log (the History pop-up), the starting rows, the settings row, and the check
 * of the pictures a document keeps. Kept free of Next.js imports so scripts and tests can use it.
 */
import { eq, inArray } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { INVOICE_KINDS } from "@/lib/invoicing/number";
import type { DB, Tx } from "./client";
import { crmCertificates, crmNdas, files, invoiceNumberRules, invoiceSettings, type InvoiceSettings } from "./schema";
import { UserFacingError } from "./quote-writer";

export const INVOICING_AREA = "Invoicing";
export const SETTING_ENTITY = "invoice_setting";

/** One thing that happened: in the Activity log, where the History pop-up of that record finds it. */
export async function invLog(tx: DB | Tx, entity: { type: string; id: string }, action: string, summary: string) {
  await reportActivity(tx, { area: INVOICING_AREA, action, summary, entityType: entity.type, entityId: entity.id });
}

/** The settings row and one numbering row per kind of document. Nothing is filled in for ACDRI. Safe to run any number of times. */
export async function ensureInvoicingDefaults(db: DB | Tx): Promise<void> {
  await db.insert(invoiceSettings).values({ id: 1 }).onConflictDoNothing();
  await db.insert(invoiceNumberRules).values(INVOICE_KINDS.map((kind) => ({ kind }))).onConflictDoNothing();
}

export async function getInvoiceSettings(db: DB | Tx): Promise<InvoiceSettings> {
  const [row] = await db.select().from(invoiceSettings).where(eq(invoiceSettings.id, 1));
  if (row) return row;
  await db.insert(invoiceSettings).values({ id: 1 }).onConflictDoNothing();
  const [made] = await db.select().from(invoiceSettings).where(eq(invoiceSettings.id, 1));
  return made;
}

/**
 * A picture or file an invoicing screen keeps (the seal, the signature, a customer's PO) must be one uploaded with the CRM drag-and-drop
 * box, and never a company's NDA or certificate file: those have their own, narrower rule for who may open them (lib/file-access.ts,
 * Issue #28), and an invoicing screen must not be a way round it. The same rule Quotations and Lab work follow for their files.
 */
export async function checkInvoiceFiles(db: DB | Tx, ids: string[], notFound: string): Promise<{ id: string; mime: string }[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = await db.select({ id: files.id, kind: files.kind, mime: files.mime }).from(files).where(inArray(files.id, unique));
  if (rows.length !== unique.length || rows.some((f) => f.kind !== "CRM")) throw new UserFacingError(notFound);
  const [cert] = await db.select({ id: crmCertificates.id }).from(crmCertificates).where(inArray(crmCertificates.fileId, unique)).limit(1);
  const [nda] = await db.select({ id: crmNdas.id }).from(crmNdas).where(inArray(crmNdas.fileId, unique)).limit(1);
  if (cert || nda) throw new UserFacingError("A company's NDA or certificate file cannot be used here. Please upload the file again.");
  return rows.map((f) => ({ id: f.id, mime: f.mime }));
}

/** A picture for the seal or signature must be a PNG or JPG: that is what the PDF can print. */
export const PICTURE_MIMES = ["image/png", "image/jpeg"];
