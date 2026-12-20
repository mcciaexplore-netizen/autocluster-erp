"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import {
  createCompany,
  deleteCertificate,
  deleteCompany,
  clearContactMatch,
  deleteContact,
  deleteNda,
  markNdaSigned,
  recordNda,
  saveCertificate,
  mergeContact,
  saveContact,
  setCompanyGst,
  updateCompany,
} from "@/db/crm-company-writer";
import { UserFacingError } from "@/db/quote-writer";
import { allow } from "@/lib/auth/guard";
import { cleanReason } from "@/lib/reason";
import type { Permission } from "@/lib/auth/permissions";
import { searchCompanies, type CompanyMatch } from "@/lib/crm-m3-data";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

const id = z.string().uuid();

/** Every edit and removal needs a reason (ACDRI's rule everywhere); it goes into the Activity log and the History pop-up. */
function why(v: unknown): string {
  const r = cleanReason(v);
  if (!r.ok) throw new UserFacingError(r.message);
  return r.reason;
}

async function run<T>(perm: Permission | Permission[], fn: () => Promise<T>): Promise<Result<T>> {
  const g = await allow(perm);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn();
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error(e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

const text = (n: number) => z.string().max(n).nullish();

const companySchema = z.object({
  name: z.string().max(200),
  addressLine1: text(200),
  addressLine2: text(200),
  city: text(80),
  stateCode: text(4),
  country: text(60),
  pincode: text(12),
  gstRegistered: z.boolean().nullish(),
  gstin: text(20),
  pan: text(12),
  udyamNo: text(40),
  website: text(200),
  notes: text(3000),
  typeIds: z.array(id).max(10).optional(),
  tagIds: z.array(id).max(30).optional(),
});
export type CompanyFormInput = z.input<typeof companySchema>;

export async function createCompanyAction(values: CompanyFormInput) {
  return run("crm.edit", async () => {
    const c = await createCompany(db, companySchema.parse(values));
    return { id: c.id };
  });
}

export async function updateCompanyAction(companyId: string, values: CompanyFormInput, reason: string) {
  return run("crm.edit", () => updateCompany(db, id.parse(companyId), companySchema.parse(values), why(reason)));
}

export async function deleteCompanyAction(companyId: string, reason: string) {
  return run("crm.edit", () => deleteCompany(db, id.parse(companyId), why(reason)));
}

/** GST details on their own (the Contacted step asks them; this is the same thing from the company page). */
export async function setCompanyGstAction(companyId: string, gst: { registered: boolean; gstin?: string | null }) {
  return run("crm.edit", () => setCompanyGst(db, id.parse(companyId), z.object({ registered: z.boolean(), gstin: text(20) }).parse(gst)));
}

const contactSchema = z.object({
  name: z.string().max(120),
  designation: text(120),
  kind: z.enum(["GENERAL", "ACCOUNTS"]).optional(),
  isSenior: z.boolean().optional(),
  isPrimary: z.boolean().optional(),
  notes: text(1000),
  phones: z.array(z.object({ number: z.string().max(20), kind: z.enum(["MOBILE", "OFFICE", "OTHER"]) })).max(6),
  emails: z.array(z.object({ email: z.string().max(200), label: text(40) })).max(6),
});
export type ContactFormInput = z.input<typeof contactSchema>;

/** Adding a contact needs no reason; changing one does. */
export async function saveContactAction(companyId: string, contactId: string | null, values: ContactFormInput, reason?: string) {
  return run("crm.edit", async () => ({ id: await saveContact(db, id.parse(companyId), contactId ? id.parse(contactId) : null, contactSchema.parse(values), contactId ? why(reason) : undefined) }));
}

/** A contact the website or an import added, marked as a possible match of an existing one: merge it into that one. Needs a reason. */
export async function mergeContactAction(contactId: string, reason: string) {
  return run("crm.edit", () => mergeContact(db, id.parse(contactId), why(reason)));
}

/** "Not the same person": clears the possible-match mark. Needs a reason. */
export async function clearContactMatchAction(contactId: string, reason: string) {
  return run("crm.edit", () => clearContactMatch(db, id.parse(contactId), why(reason)));
}

export async function deleteContactAction(contactId: string, reason: string) {
  return run("crm.edit", () => deleteContact(db, id.parse(contactId), why(reason)));
}

const date = z.string().max(10).nullish();
const certSchema = z.object({ kind: z.enum(["MSME", "MCCIA"], { message: "Please choose MSME or MCCIA." }), number: z.string().max(80), issuedOn: date, expiresOn: date, fileId: id.nullish(), note: text(300) });
export type CertificateFormInput = z.input<typeof certSchema>;

/** Adding a certificate needs no reason; changing one does. */
export async function saveCertificateAction(companyId: string, certId: string | null, values: CertificateFormInput, reason?: string) {
  return run("crm.edit", async () => ({ id: await saveCertificate(db, id.parse(companyId), certId ? id.parse(certId) : null, certSchema.parse(values), certId ? why(reason) : undefined) }));
}

export async function deleteCertificateAction(certId: string, reason: string) {
  return run("crm.edit", () => deleteCertificate(db, id.parse(certId), why(reason)));
}

const ndaSchema = z.object({
  companyId: id,
  leadId: id.nullish(),
  kind: z.enum(["ACDRI", "CUSTOMER"]),
  status: z.enum(["SHARED", "SIGNED", "ATTACHED"]),
  sharedOn: date,
  signedOn: date,
  fileId: id.nullish(),
  note: text(300),
});
export type NdaFormInput = z.input<typeof ndaSchema>;

export async function recordNdaAction(values: NdaFormInput) {
  return run("crm.edit", async () => {
    const n = await recordNda(db, ndaSchema.parse(values));
    return { id: n.id };
  });
}

export async function markNdaSignedAction(ndaId: string, signed: { fileId: string; signedOn?: string | null }) {
  return run("crm.edit", () => markNdaSigned(db, id.parse(ndaId), z.object({ fileId: id, signedOn: date }).parse(signed)));
}

export async function deleteNdaAction(ndaId: string, reason: string) {
  return run("crm.edit", () => deleteNda(db, id.parse(ndaId), why(reason)));
}

/** The enquiry form's company picker: companies matching what was typed. */
export async function searchCompaniesAction(q: string): Promise<Result<CompanyMatch[]>> {
  const g = await allow("crm.view");
  if (!g.ok) return { ok: false, message: g.message };
  return { ok: true, data: await searchCompanies(z.string().max(100).parse(q)) };
}
