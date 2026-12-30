/**
 * CRM companies, contacts, certificates and NDAs (Module 3). Kept free of Next.js imports so scripts and tests can use it.
 *
 * Rules enforced here:
 * - A company has a name; an Indian company has a valid state and PIN code when given; GST details must be real when given.
 * - A contact needs a mobile number AND an email address; it may have several of each (lib/crm/companies.ts contactProblems).
 * - At most one primary contact per company; a project's senior (upper authority) contact is chosen from the company's contacts.
 * - A certificate (MSME or MCCIA) has a number; an expiry date is checked against the issue date.
 * - Every change is written to the Activity log, and company changes that matter to an enquiry to its history.
 */
import { actorName, reportActivity } from "../lib/auth/actor";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  AUTO_TAG_NEW,
  AUTO_TAG_REPEAT,
  CERTIFICATE_KINDS,
  contactProblems,
  isCertificateKind,
  isContactKind,
  isPhoneKind,
  mainPhoneAndEmail,
  NDA_KINDS,
  NDA_STATUSES,
  tidyPhone,
  type ContactInput,
} from "@/lib/crm/companies";
import { companyKey } from "@/lib/crm/company-key";
import { normalizeMobile } from "@/lib/crm/contact";
import { withReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import { GSTIN_REGEX, PAN_REGEX, PINCODE_REGEX, stateByCode, tidyUdyam, udyamProblem, websiteProblem } from "@/lib/india";
import { gstinProblem } from "@/lib/validation/customer";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import {
  crmCertificates,
  crmCompanies,
  crmCompanyTags,
  crmCompanyTypes,
  crmContactEmails,
  crmContactPhones,
  crmContacts,
  crmCustomerTags,
  crmCustomerTypes,
  crmNdas,
  customers,
  files,
  leadEvents,
  leads,
  quotations,
  type CrmCompany,
} from "./schema";

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim().replace(/\s+/g, " ");
  return t || null;
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const uniq = <T>(a: T[] | undefined) => [...new Set(a ?? [])];

async function note(conn: DB | Tx, action: string, summary: string, entityType: string, entityId: string, reason?: string) {
  await reportActivity(conn, { area: "CRM", action, summary: reason ? withReason(`${summary}.`, reason) : summary, entityType, entityId });
}

// ---- Companies --------------------------------------------------------------------------------------------------

export interface CompanyInput {
  name: string;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  stateCode?: string | null;
  country?: string | null;
  pincode?: string | null;
  /** null = not asked yet. */
  gstRegistered?: boolean | null;
  gstin?: string | null;
  pan?: string | null;
  udyamNo?: string | null;
  website?: string | null;
  notes?: string | null;
  typeIds?: string[];
  tagIds?: string[];
}

async function checkIds(tx: Tx, table: typeof crmCustomerTypes | typeof crmCustomerTags, ids: string[], what: string) {
  if (!ids.length) return;
  const found = await tx.select({ id: table.id }).from(table).where(inArray(table.id, ids));
  if (found.length !== ids.length) throw new UserFacingError(`One of the ${what} could not be found. Please refresh the page.`);
}

/** Checks and tidies a company's details. Throws a plain-words error on the first problem. */
function cleanCompany(input: CompanyInput) {
  const name = clean(input.name);
  if (!name) throw new UserFacingError("Please enter the company name.");
  if (name.length > 200) throw new UserFacingError("Please keep the company name under 200 characters.");
  const country = clean(input.country) ?? "India";
  const india = country.toLowerCase() === "india";
  const stateCode = clean(input.stateCode);
  if (stateCode && india && !stateByCode(stateCode)) throw new UserFacingError("Please choose the state from the list.");
  const pincode = clean(input.pincode)?.replace(/\s+/g, "") ?? null;
  if (pincode && india && !PINCODE_REGEX.test(pincode)) throw new UserFacingError("The PIN code should have 6 digits, e.g. 411019.");
  if (pincode && !india && !/^[A-Za-z0-9-]{3,10}$/.test(pincode)) throw new UserFacingError("The postal code doesn't look right.");
  const gstRegistered = input.gstRegistered ?? null;
  const gstin = clean(input.gstin)?.toUpperCase().replace(/\s+/g, "") ?? null;
  if (gstRegistered === true) {
    const p = gstinProblem(gstin ?? "");
    if (p) throw new UserFacingError(p);
  }
  if (gstRegistered === false && gstin) throw new UserFacingError("You said the company is not registered under GST, so please remove the GST number.");
  if (gstRegistered == null && gstin && !GSTIN_REGEX.test(gstin)) throw new UserFacingError("This GST number doesn't look right. Please check it, e.g. 27AABCU9603R1ZM.");
  const pan = clean(input.pan)?.toUpperCase() ?? null;
  if (pan && !PAN_REGEX.test(pan)) throw new UserFacingError("The PAN doesn't look right. It has 10 characters, e.g. AABCU9603R.");
  const website = clean(input.website);
  if (website && website.length > 200) throw new UserFacingError("Please keep the website under 200 characters.");
  const websiteIssue = websiteProblem(website);
  if (websiteIssue) throw new UserFacingError(websiteIssue);
  const udyamIssue = udyamProblem(input.udyamNo);
  if (udyamIssue) throw new UserFacingError(udyamIssue);
  const udyamNo = tidyUdyam(input.udyamNo) || null;
  return {
    name,
    addressLine1: clean(input.addressLine1),
    addressLine2: clean(input.addressLine2),
    city: clean(input.city),
    stateCode,
    country,
    pincode,
    gstRegistered,
    gstin: gstRegistered === false ? null : gstin,
    pan,
    udyamNo,
    website,
    notes: clean(input.notes) ? (input.notes ?? "").trim() : null,
  };
}

export async function createCompany(db: DB | Tx, input: CompanyInput): Promise<CrmCompany> {
  return db.transaction(async (tx) => {
    const row = cleanCompany(input);
    const typeIds = uniq(input.typeIds);
    const tagIds = uniq(input.tagIds);
    await checkIds(tx, crmCustomerTypes, typeIds, "customer types");
    await checkIds(tx, crmCustomerTags, tagIds, "customer tags");
    const same = (await tx.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(isNull(crmCompanies.deletedAt))).find((c) => companyKey(c.name) === companyKey(row.name));
    if (same) throw new UserFacingError(`${same.name} is already in the list of companies. Please open it instead of adding it again.`);
    const [c] = await tx.insert(crmCompanies).values(row).returning();
    if (typeIds.length) await tx.insert(crmCompanyTypes).values(typeIds.map((typeId) => ({ companyId: c.id, typeId })));
    if (tagIds.length) await tx.insert(crmCompanyTags).values(tagIds.map((tagId) => ({ companyId: c.id, tagId })));
    await note(tx, "created", `Company added: ${c.name}`, "crm_company", c.id);
    return c;
  });
}

export async function updateCompany(db: DB | Tx, id: string, input: CompanyInput, reason?: string) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, id), isNull(crmCompanies.deletedAt))).for("update");
    if (!before) throw new UserFacingError("This company could not be found. It may have been removed.");
    const row = cleanCompany(input);
    const typeIds = uniq(input.typeIds);
    const tagIds = uniq(input.tagIds);
    await checkIds(tx, crmCustomerTypes, typeIds, "customer types");
    await checkIds(tx, crmCustomerTags, tagIds, "customer tags");
    const clash = (await tx.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(isNull(crmCompanies.deletedAt))).find((c) => c.id !== id && companyKey(c.name) === companyKey(row.name));
    if (clash) throw new UserFacingError(`${clash.name} is already in the list of companies.`);
    await tx.update(crmCompanies).set({ ...row, updatedAt: new Date() }).where(eq(crmCompanies.id, id));
    if (input.typeIds) {
      await tx.delete(crmCompanyTypes).where(eq(crmCompanyTypes.companyId, id));
      if (typeIds.length) await tx.insert(crmCompanyTypes).values(typeIds.map((typeId) => ({ companyId: id, typeId })));
    }
    if (input.tagIds) {
      await tx.delete(crmCompanyTags).where(eq(crmCompanyTags.companyId, id));
      if (tagIds.length) await tx.insert(crmCompanyTags).values(tagIds.map((tagId) => ({ companyId: id, tagId })));
    }
    // Enquiries keep their own copy of the name; keep it in step so the board and lists show the new spelling.
    if (before.name !== row.name) await tx.update(leads).set({ companyName: row.name }).where(eq(leads.companyId, id));
    await note(tx, "edited", `Company edited: ${row.name}`, "crm_company", id, reason);
  });
}

/** Removes a company from the lists (it can be added again). Its enquiries keep their own copy of the details. */
export async function deleteCompany(db: DB | Tx, id: string, reason?: string) {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, id), isNull(crmCompanies.deletedAt))).for("update");
    if (!c) throw new UserFacingError("This company could not be found.");
    await tx.update(crmCompanies).set({ deletedAt: new Date() }).where(eq(crmCompanies.id, id));
    await tx.update(leads).set({ companyId: null, contactId: null, seniorContactId: null }).where(eq(leads.companyId, id));
    await note(tx, "removed", `Company removed: ${c.name}`, "crm_company", id, reason);
  });
}

/** Sets the types (MSME, MCCIA member, OEM ...) of a company. */
export async function setCompanyTypes(db: DB | Tx, companyId: string, typeIds: string[]) {
  return db.transaction(async (tx) => {
    const ids = uniq(typeIds);
    await checkIds(tx, crmCustomerTypes, ids, "customer types");
    await tx.delete(crmCompanyTypes).where(eq(crmCompanyTypes.companyId, companyId));
    if (ids.length) await tx.insert(crmCompanyTypes).values(ids.map((typeId) => ({ companyId, typeId })));
  });
}

/** Adds types a company does not have yet (the enquiry form's "customer type" feeds the company). */
export async function addCompanyTypes(tx: DB | Tx, companyId: string, typeIds: string[]) {
  const ids = uniq(typeIds);
  if (ids.length) await tx.insert(crmCompanyTypes).values(ids.map((typeId) => ({ companyId, typeId }))).onConflictDoNothing();
}

/** Records the GST details asked at the Contacted step (registered or not, and the number). */
export async function setCompanyGst(db: DB | Tx, companyId: string, gst: { registered: boolean; gstin?: string | null; stateCode?: string | null }) {
  const gstin = clean(gst.gstin)?.toUpperCase().replace(/\s+/g, "") ?? null;
  if (gst.registered) {
    const p = gstinProblem(gstin ?? "");
    if (p) throw new UserFacingError(p);
  } else if (gstin) throw new UserFacingError("You said the company is not registered under GST, so please remove the GST number.");
  // The state: the one chosen, else (when the company has none yet) the one the GST number starts with. Never emptied here.
  const chosen = clean(gst.stateCode);
  if (chosen && !stateByCode(chosen)) throw new UserFacingError("Please choose the state from the list.");
  const fromGst = gst.registered && gstin ? gstin.slice(0, 2) : null;
  const state = chosen ? { stateCode: chosen } : fromGst ? { stateCode: sql<string>`case when lower(${crmCompanies.country}) = 'india' then coalesce(nullif(${crmCompanies.stateCode}, ''), ${fromGst}) else ${crmCompanies.stateCode} end` } : {};
  const r = await db.update(crmCompanies).set({ gstRegistered: gst.registered, gstin: gst.registered ? gstin : null, ...state, updatedAt: new Date() }).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt))).returning({ id: crmCompanies.id });
  if (!r.length) throw new UserFacingError("This company could not be found.");
}

// ---- Contacts ------------------------------------------------------------------------------------------------------

/** Saves a contact with all its phone numbers and emails (replacing the old ones). Pass no contactId to add one. */
export async function saveContact(db: DB | Tx, companyId: string, contactId: string | null, input: ContactInput, reason?: string) {
  const problems = contactProblems(input);
  if (problems.length) throw new UserFacingError(problems[0]);
  const kind = input.kind && isContactKind(input.kind) ? input.kind : "GENERAL";
  const phones = input.phones.map(tidyPhone).filter((p) => p.number && isPhoneKind(p.kind));
  const emails = input.emails.map((e) => ({ email: e.email.trim().toLowerCase(), label: clean(e.label) })).filter((e) => e.email);
  return db.transaction(async (tx) => {
    const [company] = await tx.select({ id: crmCompanies.id }).from(crmCompanies).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt))).for("update");
    if (!company) throw new UserFacingError("This company could not be found.");
    const existing = await tx.select().from(crmContacts).where(and(eq(crmContacts.companyId, companyId), isNull(crmContacts.deletedAt))).orderBy(asc(crmContacts.sortOrder));
    const mine = contactId ? existing.find((c) => c.id === contactId) : null;
    if (contactId && !mine) throw new UserFacingError("This contact could not be found. It may have been removed.");
    const name = input.name.trim().replace(/\s+/g, " ");
    const values = {
      name,
      designation: clean(input.designation),
      kind,
      isSenior: !!input.isSenior,
      isPrimary: input.isPrimary ?? mine?.isPrimary ?? existing.length === 0,
      notes: clean(input.notes),
    };
    let id = contactId;
    if (mine) await tx.update(crmContacts).set({ ...values, updatedAt: new Date() }).where(eq(crmContacts.id, mine.id));
    else {
      const [c] = await tx.insert(crmContacts).values({ ...values, companyId, sortOrder: existing.length + 1 }).returning({ id: crmContacts.id });
      id = c.id;
    }
    // Only one primary contact (the one just saved, when it asked to be).
    if (values.isPrimary) await tx.update(crmContacts).set({ isPrimary: false }).where(and(eq(crmContacts.companyId, companyId), sql`${crmContacts.id} <> ${id}`));
    await tx.delete(crmContactPhones).where(eq(crmContactPhones.contactId, id!));
    await tx.delete(crmContactEmails).where(eq(crmContactEmails.contactId, id!));
    await tx.insert(crmContactPhones).values(phones.map((p, i) => ({ contactId: id!, number: p.number, kind: p.kind, sortOrder: i })));
    await tx.insert(crmContactEmails).values(emails.map((e, i) => ({ contactId: id!, email: e.email, label: e.label, sortOrder: i })));
    // Enquiries linked to this contact show the same name, mobile and email.
    const main = mainPhoneAndEmail(phones, emails);
    await tx.update(leads).set({ contactName: name, designation: values.designation, phone: main.phone, email: main.email }).where(eq(leads.contactId, id!));
    await note(tx, mine ? "edited" : "created", `${mine ? "Contact edited" : "Contact added"}: ${name}`, "crm_company", companyId, mine ? reason : undefined);
    return id!;
  });
}

export async function deleteContact(db: DB | Tx, contactId: string, reason?: string) {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, contactId), isNull(crmContacts.deletedAt))).for("update");
    if (!c) throw new UserFacingError("This contact could not be found.");
    await tx.update(crmContacts).set({ deletedAt: new Date(), isPrimary: false }).where(eq(crmContacts.id, contactId));
    await tx.update(leads).set({ contactId: null }).where(eq(leads.contactId, contactId));
    await tx.update(leads).set({ seniorContactId: null }).where(eq(leads.seniorContactId, contactId));
    const [next] = await tx.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.companyId, c.companyId), isNull(crmContacts.deletedAt))).orderBy(asc(crmContacts.sortOrder)).limit(1);
    if (c.isPrimary && next) await tx.update(crmContacts).set({ isPrimary: true }).where(eq(crmContacts.id, next.id));
    await note(tx, "removed", `Contact removed: ${c.name}`, "crm_company", c.companyId, reason);
  });
}

// ---- Certificates -----------------------------------------------------------------------------------------------------

export interface CertificateInput {
  kind: string;
  number: string;
  issuedOn?: string | null;
  expiresOn?: string | null;
  fileId?: string | null;
  note?: string | null;
}

async function checkFile(tx: Tx, fileId: string | null | undefined) {
  if (!fileId) return null;
  const [f] = await tx.select({ id: files.id, kind: files.kind }).from(files).where(eq(files.id, fileId));
  if (!f || f.kind !== "CRM") throw new UserFacingError("That file could not be found. Please upload it again.");
  return f.id;
}

function cleanCertificate(input: CertificateInput) {
  if (!isCertificateKind(input.kind)) throw new UserFacingError("Please choose MSME or MCCIA.");
  const number = clean(input.number);
  if (!number) throw new UserFacingError(`Please enter the ${CERTIFICATE_KINDS[input.kind]} number.`);
  if (number.length > 60) throw new UserFacingError("Please keep the certificate number under 60 characters.");
  const issuedOn = input.issuedOn || null;
  const expiresOn = input.expiresOn || null;
  if ((issuedOn && !DATE.test(issuedOn)) || (expiresOn && !DATE.test(expiresOn))) throw new UserFacingError("The date doesn't look right.");
  if (issuedOn && expiresOn && expiresOn < issuedOn) throw new UserFacingError("The expiry date is before the issue date. Please check both dates.");
  return { kind: input.kind, number, issuedOn, expiresOn, note: clean(input.note) };
}

export async function saveCertificate(db: DB | Tx, companyId: string, certId: string | null, input: CertificateInput, reason?: string) {
  return db.transaction(async (tx) => {
    const [company] = await tx.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt)));
    if (!company) throw new UserFacingError("This company could not be found.");
    const row = cleanCertificate(input);
    const fileId = await checkFile(tx, input.fileId);
    if (certId) {
      const [c] = await tx.select().from(crmCertificates).where(and(eq(crmCertificates.id, certId), eq(crmCertificates.companyId, companyId)));
      if (!c) throw new UserFacingError("This certificate could not be found.");
      // A new upload replaces the copy; leaving it out keeps the old one.
      await tx.update(crmCertificates).set({ ...row, fileId: input.fileId === undefined ? c.fileId : fileId, updatedAt: new Date() }).where(eq(crmCertificates.id, certId));
      await note(tx, "edited", `${CERTIFICATE_KINDS[row.kind]} edited for ${company.name}`, "crm_company", companyId, reason);
      return certId;
    }
    const [c] = await tx.insert(crmCertificates).values({ ...row, companyId, fileId }).returning({ id: crmCertificates.id });
    await note(tx, "certificate", `${CERTIFICATE_KINDS[row.kind]} added for ${company.name}`, "crm_company", companyId);
    return c.id;
  });
}

export async function deleteCertificate(db: DB | Tx, certId: string, reason?: string) {
  const r = await db.delete(crmCertificates).where(eq(crmCertificates.id, certId)).returning({ companyId: crmCertificates.companyId, kind: crmCertificates.kind });
  if (!r.length) throw new UserFacingError("This certificate could not be found.");
  await note(db, "certificate removed", `${CERTIFICATE_KINDS[r[0].kind as keyof typeof CERTIFICATE_KINDS] ?? "Certificate"} removed`, "crm_company", r[0].companyId, reason);
}

// ---- NDAs -------------------------------------------------------------------------------------------------------------------

export interface NdaInput {
  companyId: string;
  leadId?: string | null;
  kind: string;
  /** SHARED (ACDRI's NDA sent), SIGNED (signed copy uploaded) or ATTACHED (the customer's own, document attached). */
  status: string;
  sharedOn?: string | null;
  signedOn?: string | null;
  fileId?: string | null;
  note?: string | null;
}

/**
 * Records an NDA. ACDRI's NDA: "shared" first (no file needed), then "signed" with the signed copy uploaded.
 * The customer's own NDA only needs the document attached. Never blocks an enquiry ("NDA, if required").
 */
export async function recordNda(db: DB | Tx, input: NdaInput) {
  return db.transaction(async (tx) => {
    if (!(input.kind in NDA_KINDS)) throw new UserFacingError("Please choose whose NDA it is.");
    if (!(input.status in NDA_STATUSES)) throw new UserFacingError("Please choose the NDA's status.");
    if (input.kind === "CUSTOMER" && input.status !== "ATTACHED") throw new UserFacingError("For the customer's own NDA, just attach the document.");
    if (input.kind === "ACDRI" && input.status === "ATTACHED") throw new UserFacingError("ACDRI's NDA is shared first, then the signed copy is uploaded.");
    const fileId = await checkFile(tx, input.fileId);
    if ((input.status === "ATTACHED" || input.status === "SIGNED") && !fileId) throw new UserFacingError(input.status === "SIGNED" ? "Please upload the signed copy." : "Please attach the customer's NDA document.");
    const sharedOn = input.sharedOn || null;
    const signedOn = input.signedOn || null;
    if ((sharedOn && !DATE.test(sharedOn)) || (signedOn && !DATE.test(signedOn))) throw new UserFacingError("The date doesn't look right.");
    const [company] = await tx.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(and(eq(crmCompanies.id, input.companyId), isNull(crmCompanies.deletedAt)));
    if (!company) throw new UserFacingError("This company could not be found.");
    if (input.leadId) {
      const [l] = await tx.select({ id: leads.id }).from(leads).where(and(eq(leads.id, input.leadId), isNull(leads.deletedAt)));
      if (!l) throw new UserFacingError("This enquiry could not be found.");
    }
    const [n] = await tx
      .insert(crmNdas)
      .values({ companyId: input.companyId, leadId: input.leadId || null, kind: input.kind, status: input.status, sharedOn, signedOn: input.status === "SIGNED" ? (signedOn ?? todayInIndia()) : signedOn, fileId, note: clean(input.note), createdBy: await actorName() })
      .returning();
    await note(tx, "nda", `${NDA_KINDS[n.kind as keyof typeof NDA_KINDS]}: ${NDA_STATUSES[n.status as keyof typeof NDA_STATUSES]} (${company.name})`, "crm_company", company.id);
    return n;
  });
}

/** The signed copy of an NDA that was shared: upload it and the status becomes "signed". */
export async function markNdaSigned(db: DB | Tx, ndaId: string, signed: { fileId: string; signedOn?: string | null }) {
  return db.transaction(async (tx) => {
    const [n] = await tx.select().from(crmNdas).where(eq(crmNdas.id, ndaId)).for("update");
    if (!n) throw new UserFacingError("This NDA could not be found.");
    if (n.kind !== "ACDRI") throw new UserFacingError("Only ACDRI's NDA needs a signed copy.");
    const fileId = await checkFile(tx, signed.fileId);
    if (!fileId) throw new UserFacingError("Please upload the signed copy.");
    const on = signed.signedOn || todayInIndia();
    if (!DATE.test(on)) throw new UserFacingError("The date doesn't look right.");
    await tx.update(crmNdas).set({ status: "SIGNED", fileId, signedOn: on, updatedAt: new Date() }).where(eq(crmNdas.id, ndaId));
    await note(tx, "nda", "NDA signed copy uploaded", "crm_company", n.companyId);
  });
}

export async function deleteNda(db: DB | Tx, ndaId: string, reason?: string) {
  const r = await db.delete(crmNdas).where(eq(crmNdas.id, ndaId)).returning({ companyId: crmNdas.companyId });
  if (!r.length) throw new UserFacingError("This NDA could not be found.");
  await note(db, "nda removed", "NDA removed", "crm_company", r[0].companyId, reason);
}

// ---- Linking enquiries to companies --------------------------------------------------------------------------------------

export interface LeadParty {
  companyName: string;
  contactName: string;
  designation?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  customerId?: string | null;
}

/**
 * Finds the company an enquiry is for (same name once "Pvt. Ltd." and the like are ignored), or adds it; and the contact person
 * at it, or adds them. A new contact gets the mobile and email as written; an existing one gains any it did not have.
 * Used by every way an enquiry is made (form, website, import, quick add) so the Companies list fills itself.
 */
export async function ensureCompanyAndContact(tx: DB | Tx, p: LeadParty, opts: PartyOpts = {}): Promise<{ companyId: string; contactId: string | null }> {
  const companyId = await ensureCompany(tx, p, opts);
  return { companyId, contactId: await ensureContact(tx, companyId, p, null, opts) };
}

/**
 * `untrusted`: the details come from the website or an import, not from a person at the desk. They never change anything that is
 * already stored: no existing contact gets a phone, an email or a name, and no existing company is linked to a customer.
 */
export interface PartyOpts {
  untrusted?: boolean;
}

/** The company with this name (spelled any way), added when it is new. */
export async function ensureCompany(tx: DB | Tx, p: Pick<LeadParty, "companyName" | "city" | "customerId">, opts: PartyOpts = {}): Promise<string> {
  const key = companyKey(p.companyName);
  const all = await tx.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(isNull(crmCompanies.deletedAt));
  let companyId = all.find((c) => companyKey(c.name) === key)?.id;
  if (!companyId) {
    const [c] = await tx.insert(crmCompanies).values({ name: p.companyName.trim().replace(/\s+/g, " "), city: clean(p.city), customerId: p.customerId ?? null }).returning({ id: crmCompanies.id });
    companyId = c.id;
  } else if (p.customerId && !opts.untrusted) {
    await tx.update(crmCompanies).set({ customerId: p.customerId }).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.customerId)));
  }
  return companyId;
}

/**
 * The contact person at a company: the one with this id, else the one of this name, else a new one. Their mobile and email are
 * added when they did not have them. Null when there is no name and no id.
 * From the website or an import (`untrusted`) it never changes an existing contact: it adds a NEW contact, marked "possible match"
 * when an existing one looks like the same person, for staff to merge (mergeContact) or clear (clearContactMatch).
 */
export async function ensureContact(tx: DB | Tx, companyId: string, p: Omit<LeadParty, "companyName">, contactId?: string | null, opts: PartyOpts = {}): Promise<string | null> {
  const cname = clean(p.contactName);
  const people = await tx.select().from(crmContacts).where(and(eq(crmContacts.companyId, companyId), isNull(crmContacts.deletedAt))).orderBy(asc(crmContacts.sortOrder));
  if (opts.untrusted) return addUntrustedContact(tx, companyId, p, people);
  let contact = contactId ? people.find((c) => c.id === contactId) : undefined;
  if (contactId && !contact) throw new UserFacingError("That contact person is not at this company. Please choose again.");
  if (!contact && !cname) return null;
  const phone = normalizeMobile(p.phone);
  const email = clean(p.email)?.toLowerCase() ?? null;
  if (!contact) contact = people.find((c) => c.name.trim().toLowerCase() === cname!.toLowerCase());
  if (!contact) {
    const [c] = await tx.insert(crmContacts).values({ companyId, name: cname!, designation: clean(p.designation), isPrimary: people.length === 0, sortOrder: people.length + 1 }).returning();
    contact = c;
  }
  if (phone) {
    const have = await tx.select({ n: crmContactPhones.number }).from(crmContactPhones).where(eq(crmContactPhones.contactId, contact.id));
    if (!have.some((h) => h.n === phone)) await tx.insert(crmContactPhones).values({ contactId: contact.id, number: phone, kind: "MOBILE", sortOrder: have.length });
  }
  if (email) {
    const have = await tx.select({ e: crmContactEmails.email }).from(crmContactEmails).where(eq(crmContactEmails.contactId, contact.id));
    if (!have.some((h) => h.e === email)) await tx.insert(crmContactEmails).values({ contactId: contact.id, email, sortOrder: have.length });
  }
  return contact.id;
}

type ContactRow = typeof crmContacts.$inferSelect;

/** A new contact from the website or an import. Nothing that exists is changed; a likely duplicate is only marked. */
async function addUntrustedContact(tx: DB | Tx, companyId: string, p: Omit<LeadParty, "companyName">, people: ContactRow[]): Promise<string | null> {
  const cname = clean(p.contactName);
  if (!cname) return null;
  const phone = normalizeMobile(p.phone);
  const email = clean(p.email)?.toLowerCase() ?? null;
  const sameName = (c: ContactRow) => c.name.trim().toLowerCase() === cname.toLowerCase();
  // The same person writing again before staff looked: their earlier (marked) contact is used again, and nothing is written to it.
  const waiting = people.find((c) => c.possibleMatchOf && sameName(c));
  if (waiting) return waiting.id;
  const ids = people.map((c) => c.id);
  const [phones, emails] = ids.length
    ? await Promise.all([
        tx.select({ id: crmContactPhones.contactId, n: crmContactPhones.number }).from(crmContactPhones).where(inArray(crmContactPhones.contactId, ids)),
        tx.select({ id: crmContactEmails.contactId, e: crmContactEmails.email }).from(crmContactEmails).where(inArray(crmContactEmails.contactId, ids)),
      ])
    : [[], []];
  const looksSame = (c: ContactRow) =>
    sameName(c) || (!!phone && phones.some((x) => x.id === c.id && x.n === phone)) || (!!email && emails.some((x) => x.id === c.id && x.e.toLowerCase() === email));
  const match = people.find((c) => !c.possibleMatchOf && looksSame(c));
  const [made] = await tx
    .insert(crmContacts)
    .values({ companyId, name: cname, designation: clean(p.designation), isPrimary: people.length === 0, sortOrder: people.length + 1, possibleMatchOf: match?.id ?? null })
    .returning({ id: crmContacts.id });
  if (phone) await tx.insert(crmContactPhones).values({ contactId: made.id, number: phone, kind: "MOBILE", sortOrder: 0 });
  if (email) await tx.insert(crmContactEmails).values({ contactId: made.id, email, sortOrder: 0 });
  return made.id;
}

/**
 * Merges a contact marked "possible match" into the contact it matched: its phones and emails that the other does not have are moved
 * across, enquiries and quotations that named it now name the other one, and it is removed. Needs a reason (kept in the History).
 */
export async function mergeContact(db: DB | Tx, contactId: string, reason: string) {
  return db.transaction(async (tx) => {
    const [from] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, contactId), isNull(crmContacts.deletedAt))).for("update");
    if (!from) throw new UserFacingError("This contact could not be found. It may have been removed or merged already.");
    if (!from.possibleMatchOf) throw new UserFacingError("This contact is not marked as a possible match.");
    const [into] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, from.possibleMatchOf), eq(crmContacts.companyId, from.companyId), isNull(crmContacts.deletedAt))).for("update");
    if (!into) throw new UserFacingError("The contact it was matched with has been removed, so there is nothing to merge into. Use “Not the same person” to clear the mark.");
    const [havePhones, haveEmails, newPhones, newEmails] = await Promise.all([
      tx.select({ n: crmContactPhones.number }).from(crmContactPhones).where(eq(crmContactPhones.contactId, into.id)),
      tx.select({ e: crmContactEmails.email }).from(crmContactEmails).where(eq(crmContactEmails.contactId, into.id)),
      tx.select().from(crmContactPhones).where(eq(crmContactPhones.contactId, from.id)).orderBy(asc(crmContactPhones.sortOrder)),
      tx.select().from(crmContactEmails).where(eq(crmContactEmails.contactId, from.id)).orderBy(asc(crmContactEmails.sortOrder)),
    ]);
    const addPhones = newPhones.filter((x) => !havePhones.some((h) => h.n === x.number));
    const addEmails = newEmails.filter((x) => !haveEmails.some((h) => h.e.toLowerCase() === x.email.toLowerCase()));
    if (addPhones.length) await tx.insert(crmContactPhones).values(addPhones.map((x, i) => ({ contactId: into.id, number: x.number, kind: x.kind, sortOrder: havePhones.length + i })));
    if (addEmails.length) await tx.insert(crmContactEmails).values(addEmails.map((x, i) => ({ contactId: into.id, email: x.email, label: x.label, sortOrder: haveEmails.length + i })));
    const moved = await tx.update(leads).set({ contactId: into.id }).where(eq(leads.contactId, from.id)).returning({ id: leads.id });
    await tx.update(leads).set({ seniorContactId: into.id }).where(eq(leads.seniorContactId, from.id));
    await tx.update(quotations).set({ contactId: into.id }).where(eq(quotations.contactId, from.id));
    // Anything else still marked as a match of the removed contact is now a match of the one it was merged into.
    await tx.update(crmContacts).set({ possibleMatchOf: into.id }).where(and(eq(crmContacts.possibleMatchOf, from.id), isNull(crmContacts.deletedAt)));
    await tx.update(crmContacts).set({ deletedAt: new Date(), isPrimary: false, possibleMatchOf: null, updatedAt: new Date() }).where(eq(crmContacts.id, from.id));
    const summary = `Contact ${from.name} was merged into ${into.name}${addPhones.length + addEmails.length ? ` (added ${[addPhones.length ? `${addPhones.length} phone${addPhones.length === 1 ? "" : "s"}` : "", addEmails.length ? `${addEmails.length} email${addEmails.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")})` : ""}`;
    for (const l of moved) await tx.insert(leadEvents).values({ leadId: l.id, type: "NOTE", message: `${summary}. Reason: ${reason}`, createdBy: await actorName() });
    await note(tx, "merged", summary, "crm_company", from.companyId, reason);
    return { intoId: into.id };
  });
}

/** "Not the same person": the contact stays as it is and the "possible match" mark is cleared. Needs a reason. */
export async function clearContactMatch(db: DB | Tx, contactId: string, reason: string) {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(crmContacts).where(and(eq(crmContacts.id, contactId), isNull(crmContacts.deletedAt))).for("update");
    if (!c) throw new UserFacingError("This contact could not be found.");
    if (!c.possibleMatchOf) throw new UserFacingError("This contact is not marked as a possible match.");
    await tx.update(crmContacts).set({ possibleMatchOf: null, updatedAt: new Date() }).where(eq(crmContacts.id, contactId));
    await note(tx, "edited", `Contact ${c.name} was checked: not the same person as the one it looked like`, "crm_company", c.companyId, reason);
  });
}

/** "New Customer" after the first enquiry, "Repeat Customer" from the second (only when those tags are in the list). */
export async function tagCompanyByHistory(tx: DB | Tx, companyId: string) {
  const tags = await tx.select({ id: crmCustomerTags.id, name: crmCustomerTags.name }).from(crmCustomerTags);
  const fresh = tags.find((t) => t.name.trim().toLowerCase() === AUTO_TAG_NEW.toLowerCase());
  const repeat = tags.find((t) => t.name.trim().toLowerCase() === AUTO_TAG_REPEAT.toLowerCase());
  if (!fresh && !repeat) return;
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(leads).where(and(eq(leads.companyId, companyId), isNull(leads.deletedAt)));
  if (n >= 2 && repeat) {
    await tx.insert(crmCompanyTags).values({ companyId, tagId: repeat.id }).onConflictDoNothing();
    if (fresh) await tx.delete(crmCompanyTags).where(and(eq(crmCompanyTags.companyId, companyId), eq(crmCompanyTags.tagId, fresh.id)));
  } else if (n === 1 && fresh) {
    const has = repeat ? await tx.select({ t: crmCompanyTags.tagId }).from(crmCompanyTags).where(and(eq(crmCompanyTags.companyId, companyId), eq(crmCompanyTags.tagId, repeat.id))) : [];
    if (!has.length) await tx.insert(crmCompanyTags).values({ companyId, tagId: fresh.id }).onConflictDoNothing();
  }
}

/** A customer record in the billing master with the same name, for the "link to customer" hint. */
export async function billingCustomerIdByName(tx: DB | Tx, name: string): Promise<string | null> {
  const key = companyKey(name);
  if (key.length < 3) return null;
  const rows = await tx.select({ id: customers.id, name: customers.companyName }).from(customers).where(isNull(customers.deletedAt));
  return rows.find((r) => companyKey(r.name) === key)?.id ?? null;
}
