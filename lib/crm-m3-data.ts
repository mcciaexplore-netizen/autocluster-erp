/**
 * Read-only queries for the Module 3 CRM screens: companies and contacts, certificates and NDAs, the Project board, the Outlook
 * inbox, and the stage set-up (owners and questions). Every page function calls connection() and checks permission.
 * Internal helpers (no permission check; the caller has one) are marked.
 */
import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { notMadeForTenant } from "@/db/admin-party-company";
import { attachedMessages, emailsOfLead } from "@/db/crm-email-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { loadDirectory, peopleToPick } from "@/db/org-writer";
import { projectStageCounts, projectStagesInOrder } from "@/db/crm-stage-setup";
import { stageLeadCounts } from "@/db/stage-writer";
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
  crmLeadItems,
  crmNdas,
  crmPaymentTerms,
  crmStages,
  leadDepartments,
  departments,
  files,
  leadCustomerTypes,
  leadFiles,
  leadInwards,
  leads,
  services,
  settings,
  trfForms,
  projects,
  trfOutbox,
} from "@/db/schema";
import { can } from "@/lib/auth/can";
import { blobEnv } from "@/lib/blob";
import { need } from "@/lib/auth/guard";
import { certificateChecks, certificateStatus, neededCertificates, type CertificateCheck } from "@/lib/crm/companies";
import { leadScopeOf, leadScopeWhere } from "@/lib/crm/lead-scope";
import { mayOpenCompanyDocuments } from "@/lib/file-access";
import { demoInbox, fetchInbox, missingOutlookSettings, outlookConfig, OutlookError, type InboxEmail } from "@/lib/crm/outlook";
import { cleanAsks } from "@/lib/crm/stage-asks";
import { partsOfLead, vendorAnswersOf } from "@/db/crm-outsource-writer";
import { approvedPcsOfLead } from "@/db/quote-pcs-read";
import { allSaidNo } from "@/lib/purchase/enquiries";
import { mayDecideFeasibility } from "@/lib/crm/outsource-access";
import { feasibilityOfLead } from "@/lib/lab-data";
import { moduleOn } from "@/lib/module-switches";
import { getEnquirySummary } from "@/lib/purchase-enquiry-data";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";
import { ownerLevelsOf } from "@/lib/projects/board";
import { decidesRate, isOemName } from "@/lib/quotes/rate-kind";
import { customerPlace } from "@/lib/quotes/tax";
import { todayInIndia } from "@/lib/tickets";

const iso = (d: Date | null) => d?.toISOString() ?? null;

// ---- Lists the forms choose from ---------------------------------------------------------------------------------------------

/** Customer types, customer tags and payment terms (adds the starting lists the first time). Internal. */
export async function companyLists() {
  await ensureCrmModule3Defaults(db);
  const list = (t: typeof crmCustomerTypes | typeof crmCustomerTags | typeof crmPaymentTerms) =>
    db.select({ id: t.id, name: t.name, isActive: t.isActive }).from(t).orderBy(asc(t.sortOrder), asc(t.name));
  const [types, tags, paymentTerms] = await Promise.all([list(crmCustomerTypes), list(crmCustomerTags), list(crmPaymentTerms)]);
  return { types, tags, paymentTerms };
}

// ---- Companies -------------------------------------------------------------------------------------------------------------------

export interface CompanyRow {
  id: string;
  name: string;
  city: string | null;
  stateCode: string | null;
  primaryContact: string | null;
  primaryPhone: string | null;
  primaryEmail: string | null;
  types: { id: string; name: string }[];
  tags: { id: string; name: string }[];
  enquiries: number;
  openEnquiries: number;
  certificateAlerts: CertificateCheck[];
}

export interface CompanyFilters {
  q?: string;
  type?: string;
  tag?: string;
}

export async function getCompanyList(filters: CompanyFilters = {}): Promise<{ rows: CompanyRow[]; total: number; lists: Awaited<ReturnType<typeof companyLists>> }> {
  await connection();
  const me = await need(["crm.view"]);
  const lists = await companyLists();
  const q = filters.q?.trim();
  const where = and(
    isNull(crmCompanies.deletedAt),
    q ? or(ilike(crmCompanies.name, `%${q.replace(/[%_]/g, "")}%`), ilike(crmCompanies.city, `%${q.replace(/[%_]/g, "")}%`)) : undefined,
    filters.type ? sql`exists (select 1 from crm_company_types ct where ct.company_id = ${crmCompanies.id} and ct.type_id = ${filters.type})` : undefined,
    filters.tag ? sql`exists (select 1 from crm_company_tags ct where ct.company_id = ${crmCompanies.id} and ct.tag_id = ${filters.tag})` : undefined,
  );
  const companies = await db.select().from(crmCompanies).where(where).orderBy(asc(crmCompanies.name)).limit(500);
  const ids = companies.map((c) => c.id);
  if (!ids.length) return { rows: [], total: 0, lists };
  const [types, tags, contacts, phones, emails, certs, counts, set] = await Promise.all([
    db.select({ companyId: crmCompanyTypes.companyId, id: crmCustomerTypes.id, name: crmCustomerTypes.name }).from(crmCompanyTypes).innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, crmCompanyTypes.typeId)).where(inArray(crmCompanyTypes.companyId, ids)),
    db.select({ companyId: crmCompanyTags.companyId, id: crmCustomerTags.id, name: crmCustomerTags.name }).from(crmCompanyTags).innerJoin(crmCustomerTags, eq(crmCustomerTags.id, crmCompanyTags.tagId)).where(inArray(crmCompanyTags.companyId, ids)),
    db.select().from(crmContacts).where(and(inArray(crmContacts.companyId, ids), isNull(crmContacts.deletedAt))).orderBy(desc(crmContacts.isPrimary), asc(crmContacts.sortOrder)),
    db.select().from(crmContactPhones).orderBy(asc(crmContactPhones.sortOrder)),
    db.select().from(crmContactEmails).orderBy(asc(crmContactEmails.sortOrder)),
    db.select({ companyId: crmCertificates.companyId, kind: crmCertificates.kind, expiresOn: crmCertificates.expiresOn }).from(crmCertificates).where(inArray(crmCertificates.companyId, ids)),
    db
      .select({ companyId: leads.companyId, n: sql<number>`count(*)::int`, open: sql<number>`count(*) filter (where ${crmStages.type} = 'OPEN')::int` })
      .from(leads)
      .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
      .where(and(isNull(leads.deletedAt), inArray(leads.companyId, ids), leadScopeWhere(leadScopeOf(me))))
      .groupBy(leads.companyId),
    db.select({ days: settings.certificateAlertDays }).from(settings).where(eq(settings.id, 1)),
  ]);
  const today = todayInIndia();
  const alertDays = set[0]?.days ?? 30;
  const rows = companies.map((c): CompanyRow => {
    const primary = contacts.find((p) => p.companyId === c.id);
    const myTypes = types.filter((t) => t.companyId === c.id).map((t) => ({ id: t.id, name: t.name }));
    const cnt = counts.find((x) => x.companyId === c.id);
    const mobile = primary ? (phones.filter((p) => p.contactId === primary.id).find((p) => p.kind === "MOBILE") ?? phones.find((p) => p.contactId === primary.id)) : undefined;
    return {
      id: c.id,
      name: c.name,
      city: c.city,
      stateCode: c.stateCode,
      primaryContact: primary?.name ?? null,
      primaryPhone: mobile?.number ?? null,
      primaryEmail: primary ? (emails.find((e) => e.contactId === primary.id)?.email ?? null) : null,
      types: myTypes,
      tags: tags.filter((t) => t.companyId === c.id).map((t) => ({ id: t.id, name: t.name })),
      enquiries: cnt?.n ?? 0,
      openEnquiries: cnt?.open ?? 0,
      certificateAlerts: certificateChecks(myTypes.map((t) => t.name), certs.filter((x) => x.companyId === c.id), today, alertDays).filter((x) => x.state !== "valid"),
    };
  });
  return { rows, total: rows.length, lists };
}

export type CompanyDetail = NonNullable<Awaited<ReturnType<typeof getCompanyDetail>>>;

export async function getCompanyDetail(id: string) {
  await connection();
  const me = await need(["crm.view"]);
  const [c] = await db.select().from(crmCompanies).where(and(eq(crmCompanies.id, id), isNull(crmCompanies.deletedAt)));
  if (!c) return null;
  const lists = await companyLists();
  // A company's NDA and certificate files are for a few people only (lib/file-access.ts): the others see that a copy exists, not a link.
  const docsOk = await mayOpenCompanyDocuments(db, me, [id]);
  const [typeRows, tagRows, contacts, certs, ndas, enquiries, set] = await Promise.all([
    db.select({ typeId: crmCompanyTypes.typeId }).from(crmCompanyTypes).where(eq(crmCompanyTypes.companyId, id)),
    db.select({ tagId: crmCompanyTags.tagId }).from(crmCompanyTags).where(eq(crmCompanyTags.companyId, id)),
    db.select().from(crmContacts).where(and(eq(crmContacts.companyId, id), isNull(crmContacts.deletedAt))).orderBy(desc(crmContacts.isPrimary), asc(crmContacts.sortOrder), asc(crmContacts.name)),
    db.select({ cert: crmCertificates, fileName: files.fileName }).from(crmCertificates).leftJoin(files, eq(files.id, crmCertificates.fileId)).where(eq(crmCertificates.companyId, id)).orderBy(asc(crmCertificates.kind), desc(crmCertificates.expiresOn)),
    db.select({ nda: crmNdas, fileName: files.fileName, leadNo: leads.leadNo }).from(crmNdas).leftJoin(files, eq(files.id, crmNdas.fileId)).leftJoin(leads, eq(leads.id, crmNdas.leadId)).where(eq(crmNdas.companyId, id)).orderBy(desc(crmNdas.createdAt)),
    earlierEnquiriesOf(me, { companyId: id }),
    db.select({ days: settings.certificateAlertDays }).from(settings).where(eq(settings.id, 1)),
  ]);
  const cids = contacts.map((x) => x.id);
  const [phones, emails] = cids.length
    ? await Promise.all([
        db.select().from(crmContactPhones).where(inArray(crmContactPhones.contactId, cids)).orderBy(asc(crmContactPhones.sortOrder)),
        db.select().from(crmContactEmails).where(inArray(crmContactEmails.contactId, cids)).orderBy(asc(crmContactEmails.sortOrder)),
      ])
    : [[], []];
  const alertDays = set[0]?.days ?? 30;
  const today = todayInIndia();
  const typeIds = typeRows.map((t) => t.typeId);
  const typeNames = lists.types.filter((t) => typeIds.includes(t.id)).map((t) => t.name);
  return {
    company: {
      id: c.id,
      name: c.name,
      // Quotations (Module 4): set when an escalation (approval table row 23) is approved.
      redFlag: c.redFlag,
      redFlagReason: c.redFlagReason,
      addressLine1: c.addressLine1,
      addressLine2: c.addressLine2,
      city: c.city,
      stateCode: c.stateCode,
      country: c.country,
      pincode: c.pincode,
      gstRegistered: c.gstRegistered,
      gstin: c.gstin,
      pan: c.pan,
      udyamNo: c.udyamNo,
      website: c.website,
      notes: c.notes,
      customerId: c.customerId,
    },
    typeIds,
    tagIds: tagRows.map((t) => t.tagId),
    contacts: contacts.map((p) => ({
      id: p.id,
      name: p.name,
      designation: p.designation,
      kind: p.kind,
      isSenior: p.isSenior,
      isPrimary: p.isPrimary,
      notes: p.notes,
      /** Added by the website or an import and looks like another contact here: staff merge it or clear the mark. */
      possibleMatch: p.possibleMatchOf ? { id: p.possibleMatchOf, name: contacts.find((x) => x.id === p.possibleMatchOf)?.name ?? null } : null,
      phones: phones.filter((x) => x.contactId === p.id).map((x) => ({ number: x.number, kind: x.kind })),
      emails: emails.filter((x) => x.contactId === p.id).map((x) => ({ email: x.email, label: x.label })),
    })),
    certificates: certs.map(({ cert, fileName }) => ({
      id: cert.id,
      kind: cert.kind,
      number: cert.number,
      issuedOn: cert.issuedOn,
      expiresOn: cert.expiresOn,
      note: cert.note,
      fileId: docsOk ? cert.fileId : null,
      fileLocked: !docsOk && !!cert.fileId,
      fileName: docsOk ? fileName : null,
      status: certificateStatus(cert, today, alertDays),
    })),
    certificateChecks: certificateChecks(typeNames, certs.map((x) => x.cert), today, alertDays),
    neededCertificates: neededCertificates(typeNames),
    ndas: ndas.map(({ nda, fileName, leadNo }) => ({ id: nda.id, kind: nda.kind, status: nda.status, sharedOn: nda.sharedOn, signedOn: nda.signedOn, fileId: docsOk ? nda.fileId : null, fileLocked: !docsOk && !!nda.fileId, fileName: docsOk ? fileName : null, note: nda.note, leadId: nda.leadId, leadNo, createdBy: nda.createdBy })),
    enquiries,
    lists,
    alertDays,
  };
}

export interface EarlierEnquiry {
  id: string;
  leadNo: string;
  title: string;
  companyName: string;
  stageName: string;
  stageType: "OPEN" | "WON" | "LOST";
  enquiryDate: string | null;
  createdAt: string;
}

/** The enquiries of a company (by link, or by name when it has none yet), newest first, within the person's scope. Internal. */
export async function earlierEnquiriesOf(me: Parameters<typeof leadScopeOf>[0], q: { companyId?: string | null; companyName?: string | null; excludeLeadId?: string | null }): Promise<EarlierEnquiry[]> {
  const byName = q.companyName?.trim();
  const match = q.companyId ? eq(leads.companyId, q.companyId) : byName && byName.length >= 3 ? sql`lower(${leads.companyName}) = lower(${byName})` : null;
  if (!match) return [];
  const rows = await db
    .select({ l: leads, stageName: crmStages.name, stageType: crmStages.type })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(and(isNull(leads.deletedAt), match, q.excludeLeadId ? sql`${leads.id} <> ${q.excludeLeadId}` : undefined, leadScopeWhere(leadScopeOf(me))))
    .orderBy(desc(leads.createdAt))
    .limit(30);
  return rows.map(({ l, stageName, stageType }) => ({ id: l.id, leadNo: l.leadNo, title: l.title, companyName: l.companyName, stageName, stageType, enquiryDate: l.enquiryDate, createdAt: l.createdAt.toISOString() }));
}

// ---- The limited customer list (Skill Development and others: companies and contact people only) -----------------------------------

export interface CustomerListRow {
  id: string;
  name: string;
  city: string | null;
  contacts: { id: string; name: string; designation: string | null; phones: string[]; emails: string[] }[];
}

const CUSTOMER_LIST_MAX = 300;

/**
 * Companies and their contact people, nothing else: no enquiries, stages, prices, tags, types or certificates. Internal (the caller checks
 * crm.customer_list). `q` matches the company name, its city, or a contact person's name.
 */
export async function customerListRows(q?: string): Promise<{ rows: CustomerListRow[]; capped: boolean }> {
  const t = (q ?? "").trim().slice(0, 100).replace(/[%_]/g, "");
  const like = `%${t}%`;
  const companies = await db
    .select({ id: crmCompanies.id, name: crmCompanies.name, city: crmCompanies.city })
    .from(crmCompanies)
    .where(
      and(
        isNull(crmCompanies.deletedAt),
        t
          ? or(
              ilike(crmCompanies.name, like),
              ilike(crmCompanies.city, like),
              sql`exists (select 1 from crm_contacts k where k.company_id = ${crmCompanies.id} and k.deleted_at is null and k.name ilike ${like})`,
            )
          : undefined,
      ),
    )
    .orderBy(asc(crmCompanies.name))
    .limit(CUSTOMER_LIST_MAX + 1);
  const capped = companies.length > CUSTOMER_LIST_MAX;
  const list = companies.slice(0, CUSTOMER_LIST_MAX);
  const ids = list.map((c) => c.id);
  if (!ids.length) return { rows: [], capped };
  const contacts = await db
    .select({ id: crmContacts.id, companyId: crmContacts.companyId, name: crmContacts.name, designation: crmContacts.designation })
    .from(crmContacts)
    .where(and(inArray(crmContacts.companyId, ids), isNull(crmContacts.deletedAt)))
    .orderBy(desc(crmContacts.isPrimary), asc(crmContacts.sortOrder));
  const cids = contacts.map((c) => c.id);
  const [phones, emails] = cids.length
    ? await Promise.all([
        db.select({ contactId: crmContactPhones.contactId, number: crmContactPhones.number }).from(crmContactPhones).where(inArray(crmContactPhones.contactId, cids)).orderBy(asc(crmContactPhones.sortOrder)),
        db.select({ contactId: crmContactEmails.contactId, email: crmContactEmails.email }).from(crmContactEmails).where(inArray(crmContactEmails.contactId, cids)).orderBy(asc(crmContactEmails.sortOrder)),
      ])
    : [[], []];
  const rows = list.map((c): CustomerListRow => ({
    id: c.id,
    name: c.name,
    city: c.city,
    contacts: contacts
      .filter((k) => k.companyId === c.id)
      .map((k) => ({
        id: k.id,
        name: k.name,
        designation: k.designation,
        phones: phones.filter((p) => p.contactId === k.id).map((p) => p.number),
        emails: emails.filter((e) => e.contactId === k.id).map((e) => e.email),
      })),
  }));
  return { rows, capped };
}

/** The page's loader: stops with forbidden() unless the person holds crm.customer_list. */
export async function getCustomerList(q?: string) {
  await connection();
  await need(["crm.customer_list"]);
  return customerListRows(q);
}

// ---- What a company's enquiry needs on the form -------------------------------------------------------------------------------

/** Companies matching what was typed, with their contacts, for the enquiry form's picker. Internal (the action checks permission). */
export async function searchCompanies(q: string) {
  const t = q.trim().replace(/[%_]/g, "");
  if (t.length < 2) return [];
  const rows = await db.select().from(crmCompanies).where(and(isNull(crmCompanies.deletedAt), notMadeForTenant(crmCompanies.id), ilike(crmCompanies.name, `%${t}%`))).orderBy(asc(crmCompanies.name)).limit(8);
  const ids = rows.map((r) => r.id);
  if (!ids.length) return [];
  const [contacts, types, tags, typeList] = await Promise.all([
    db.select().from(crmContacts).where(and(inArray(crmContacts.companyId, ids), isNull(crmContacts.deletedAt))).orderBy(desc(crmContacts.isPrimary), asc(crmContacts.sortOrder)),
    db.select({ companyId: crmCompanyTypes.companyId, typeId: crmCompanyTypes.typeId }).from(crmCompanyTypes).where(inArray(crmCompanyTypes.companyId, ids)),
    db.select({ companyId: crmCompanyTags.companyId, name: crmCustomerTags.name }).from(crmCompanyTags).innerJoin(crmCustomerTags, eq(crmCustomerTags.id, crmCompanyTags.tagId)).where(inArray(crmCompanyTags.companyId, ids)),
    db.select({ id: crmCustomerTypes.id, name: crmCustomerTypes.name }).from(crmCustomerTypes),
  ]);
  // A company tagged OEM, Tier 1 or Tier 2 (tags count for the list rate, Issue #113) and with no such type is offered the type of that name.
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const typeIdsOf = (companyId: string) => {
    const own = types.filter((t) => t.companyId === companyId).map((t) => t.typeId);
    if (typeList.some((t) => own.includes(t.id) && decidesRate(t.name))) return own;
    const fromTags = tags.filter((t) => t.companyId === companyId && isOemName(t.name)).flatMap((t) => typeList.filter((x) => sameName(x.name, t.name)).map((x) => x.id));
    return [...new Set([...own, ...fromTags])];
  };
  const cids = contacts.map((c) => c.id);
  const [phones, emails] = cids.length
    ? await Promise.all([db.select().from(crmContactPhones).where(inArray(crmContactPhones.contactId, cids)).orderBy(asc(crmContactPhones.sortOrder)), db.select().from(crmContactEmails).where(inArray(crmContactEmails.contactId, cids)).orderBy(asc(crmContactEmails.sortOrder))])
    : [[], []];
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    city: c.city,
    customerId: c.customerId,
    typeIds: typeIdsOf(c.id),
    gstRegistered: c.gstRegistered,
    gstin: c.gstin,
    ...customerPlace({ stateCode: c.stateCode, gstin: c.gstin, country: c.country }),
    contacts: contacts
      .filter((p) => p.companyId === c.id)
      .map((p) => ({
        id: p.id,
        name: p.name,
        designation: p.designation,
        isSenior: p.isSenior,
        kind: p.kind,
        phone: (phones.filter((x) => x.contactId === p.id).find((x) => x.kind === "MOBILE") ?? phones.find((x) => x.contactId === p.id))?.number ?? "",
        email: emails.find((x) => x.contactId === p.id)?.email ?? "",
      })),
  }));
}
export type CompanyMatch = Awaited<ReturnType<typeof searchCompanies>>[number];

// ---- Extra facts about an enquiry (Module 3) -----------------------------------------------------------------------------------

/** What Module 3 adds to an enquiry's page: items, types, files, emails, NDAs, GST, confirmation and project. Internal. */
async function outsourceOf(l: typeof leads.$inferSelect, me: Parameters<typeof mayDecideFeasibility>[0]) {
  if (!l.isOutsourced) return null;
  const [stage] = await db.select({ type: crmStages.type }).from(crmStages).where(eq(crmStages.id, l.stageId));
  const depts = (await db.select({ code: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, l.id))).map((d) => d.code);
  const open = stage?.type === "OPEN";
  const nobody = open && allSaidNo(await vendorAnswersOf(db, l.id)) && !(await approvedPcsOfLead(db, l.id)).length;
  return {
    open,
    reason: l.outsourcedReason,
    detail: l.outsourcedDetail,
    at: iso(l.outsourcedAt),
    parts: await partsOfLead(db, l.id),
    // Counts only (never a vendor's price): how many vendor enquiries were made and how far the answers are.
    vendors: await getEnquirySummary(l.id),
    /** Every vendor asked said no, and whether this person may mark the enquiry Lost (Not feasible). */
    nobody,
    mayLose: nobody && mayDecideFeasibility(me, depts),
  };
}

export async function leadExtras(leadId: string, l: typeof leads.$inferSelect, me: Parameters<typeof mayOpenCompanyDocuments>[1]) {
  const docsOk = l.companyId ? await mayOpenCompanyDocuments(db, me, [l.companyId]) : false;
  const [items, types, attached, emails, project, company, ndas, stageRow, certs, set] = await Promise.all([
    db
      .select({ i: crmLeadItems, deptName: departments.name, serviceName: services.name })
      .from(crmLeadItems)
      .innerJoin(departments, eq(departments.code, crmLeadItems.deptCode))
      .leftJoin(services, eq(services.id, crmLeadItems.serviceId))
      .where(eq(crmLeadItems.leadId, leadId))
      .orderBy(asc(crmLeadItems.sortOrder)),
    db.select({ id: crmCustomerTypes.id, name: crmCustomerTypes.name }).from(leadCustomerTypes).innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, leadCustomerTypes.typeId)).where(eq(leadCustomerTypes.leadId, leadId)).orderBy(asc(crmCustomerTypes.sortOrder)),
    db.select({ fileId: leadFiles.fileId, label: leadFiles.label, fileName: files.fileName, size: files.size, addedAt: leadFiles.addedAt }).from(leadFiles).innerJoin(files, eq(files.id, leadFiles.fileId)).where(eq(leadFiles.leadId, leadId)).orderBy(asc(leadFiles.addedAt)),
    emailsOfLead(db, leadId),
    l.projectStageId ? projectStagesInOrder(db) : Promise.resolve([]),
    l.companyId ? db.select().from(crmCompanies).where(eq(crmCompanies.id, l.companyId)) : Promise.resolve([]),
    l.companyId ? db.select({ nda: crmNdas, fileName: files.fileName }).from(crmNdas).leftJoin(files, eq(files.id, crmNdas.fileId)).where(eq(crmNdas.companyId, l.companyId)).orderBy(desc(crmNdas.createdAt)) : Promise.resolve([]),
    db.select({ asks: crmStages.asks }).from(crmStages).where(eq(crmStages.id, l.stageId)),
    l.companyId ? db.select().from(crmCertificates).where(eq(crmCertificates.companyId, l.companyId)) : Promise.resolve([]),
    db.select({ days: settings.certificateAlertDays, tpl: settings.ndaTemplateFileId }).from(settings).where(eq(settings.id, 1)),
  ]);
  const alertDays = set[0]?.days ?? 30;
  // Quotations (Module 4): the Test Request Form of this enquiry and the email that carries it.
  const [trfRow] = await db.select().from(trfForms).where(eq(trfForms.leadId, leadId)).orderBy(desc(trfForms.createdAt)).limit(1);
  const [outRow] = trfRow ? await db.select().from(trfOutbox).where(eq(trfOutbox.trfId, trfRow.id)).orderBy(desc(trfOutbox.createdAt)).limit(1) : [];
  const projectStage = project.find((p) => p.id === l.projectStageId);
  // Projects (Module 5): the project of this enquiry, if one has opened.
  const [projectLink] = await db.select({ id: projects.id, ref: projects.ref, status: projects.status }).from(projects).where(eq(projects.leadId, leadId));
  const c = company[0];
  const seesAmounts = can(me, "quotes.view") || can(me, "crm.edit");
  return {
    enquiryDate: l.enquiryDate,
    sourceOtherReason: l.sourceOtherReason,
    customerTypeOther: l.customerTypeOther,
    pendingDetails: l.pendingDetails,
    confirmation: l.confirmedAt ? { kind: l.confirmationKind, note: l.confirmationNote, at: l.confirmedAt.toISOString() } : null,
    /** The customer's PO typed at the confirmation, and the query it raised when it did not match the quotation. */
    po: l.poNumber ? { fileId: seesAmounts ? l.poFileId : null, number: l.poNumber, date: l.poDate, amount: seesAmounts ? l.poAmount : null, query: l.poQuery && !seesAmounts ? "The quotation team has the amounts." : l.poQuery, settledAt: iso(l.poQuerySettledAt), note: l.poQueryNote } : null,
    companyId: l.companyId,
    contactId: l.contactId,
    seniorContactId: l.seniorContactId,
    items: items.map(({ i, deptName, serviceName }) => ({ id: i.id, deptCode: i.deptCode, deptName, serviceId: i.serviceId, serviceName, description: i.description, quantity: i.quantity })),
    customerTypes: types,
    files: attached.map((f) => ({ ...f, addedAt: f.addedAt.toISOString() })),
    emails: emails.map((e) => ({ id: e.id, subject: e.subject, fromName: e.fromName, fromEmail: e.fromEmail, receivedAt: iso(e.receivedAt), body: e.body, hasAttachments: e.hasAttachments, webLink: e.webLink, attachedBy: e.attachedBy })),
    gst: c ? { registered: c.gstRegistered, gstin: c.gstin } : null,
    ndas: ndas.map(({ nda, fileName }) => ({ id: nda.id, kind: nda.kind, status: nda.status, sharedOn: nda.sharedOn, signedOn: nda.signedOn, fileId: docsOk ? nda.fileId : null, fileLocked: !docsOk && !!nda.fileId, fileName: docsOk ? fileName : null, leadId: nda.leadId })),
    project: l.projectStageId ? { stageId: l.projectStageId, stageName: projectStage?.name ?? null, outsourced: l.isOutsourced, startedAt: iso(l.projectStartedAt), closedAt: iso(l.projectClosedAt) } : null,
    isOutsourced: l.isOutsourced,
    projectLink: projectLink ?? null,
    /** Feasible with vendor help: which parts a vendor does and how the vendors answered. Null when the lab does all of it, or when there is a project (the project shows it then). */
    outsource: projectLink ? null : await outsourceOf(l, me),
    /** Material received for a feasibility check, before the project (once there is a project, its page has it). */
    material: projectLink || !(await moduleOn("projects")) ? [] : (await db.select().from(leadInwards).where(eq(leadInwards.leadId, leadId)).orderBy(asc(leadInwards.receivedOn), asc(leadInwards.createdAt))).filter((e) => !e.cancelledAt).map((e) => ({ id: e.id, number: e.number, receivedOn: e.receivedOn, receivedByName: e.receivedByName, returnedOn: e.returnedOn, items: e.items.map((i) => ({ description: i.description, quantity: i.quantity, unit: i.unit, returnable: i.returnable })) })),
    /** Lab work (Module 6): the feasibility form of this enquiry; null when the module is off or the person may not see it. */
    lab: (await moduleOn("lab")) && can(me, "lab.view") ? { feasibility: await feasibilityOfLead(leadId), mayOpen: can(me, "lab.feasibility") } : null,
    stageAsks: cleanAsks(stageRow[0]?.asks),
    /** MSME / MCCIA certificates this enquiry's customer types depend on that are missing, expired or about to expire. */
    certificateAlerts: certificateChecks(types.map((t) => t.name), certs, todayInIndia(), alertDays).filter((x) => x.state !== "valid"),
    ndaTemplateId: set[0]?.tpl ?? null,
    uploadEnv: blobEnv(),
    trf: {
      form: trfRow ? { id: trfRow.id, status: trfRow.status, madeAt: trfRow.createdAt.toISOString(), deptCode: trfRow.deptCode, customer: trfRow.data.customerName, items: trfRow.data.items.length } : null,
      email: outRow ? { id: outRow.id, status: outRow.status, toEmail: outRow.toEmail, error: outRow.error } : null,
      sentOn: l.trfSentOn,
      receivedOn: l.trfReceivedOn,
    },
  };
}

// ---- Outlook inbox ---------------------------------------------------------------------------------------------------------------------

export interface InboxView {
  connected: boolean;
  missing: string[];
  error: string | null;
  emails: (InboxEmail & { attachedTo: { leadId: string; leadNo: string } | null })[];
  /** The latest enquiries the person may see, for "Attach to an enquiry". */
  enquiries: { id: string; leadNo: string; title: string; companyName: string }[];
}

/** The inbox for the page: the real mailbox when its settings exist, else made-up demo emails. */
export async function getInbox(): Promise<InboxView> {
  await connection();
  const me = await need(["crm.edit"]);
  const view = await loadInbox();
  const enquiries = await db
    .select({ id: leads.id, leadNo: leads.leadNo, title: leads.title, companyName: leads.companyName })
    .from(leads)
    .where(and(isNull(leads.deletedAt), leadScopeWhere(leadScopeOf(me))))
    .orderBy(desc(leads.createdAt))
    .limit(150);
  return { ...view, enquiries };
}

/** One message of the inbox by its id (the action re-reads it, so nothing the browser says about an email is trusted). Internal. */
export async function findInboxEmail(messageId: string): Promise<InboxEmail | null> {
  const v = await loadInbox();
  return v.emails.find((e) => e.id === messageId) ?? null;
}

async function loadInbox(): Promise<Omit<InboxView, "enquiries">> {
  const cfg = outlookConfig();
  let emails: InboxEmail[] = [];
  let error: string | null = null;
  if (cfg) {
    try {
      emails = await fetchInbox(cfg);
    } catch (e) {
      error = e instanceof OutlookError ? e.message : "We couldn't reach Outlook just now. Please try again in a minute.";
    }
  } else emails = demoInbox(todayInIndia());
  const taken = await attachedMessages(db, emails.map((e) => e.id));
  return { connected: !!cfg, missing: cfg ? [] : missingOutlookSettings(), error, emails: emails.map((e) => ({ ...e, attachedTo: taken.get(e.id) ?? null })) };
}

// ---- Settings > CRM set-up -------------------------------------------------------------------------------------------------------------

export async function getCrmSetup() {
  await connection();
  const me = await need(["settings.edit"]);
  const [stages, counts, project, projectCounts, people, dir, set] = await Promise.all([
    db.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt)),
    stageLeadCounts(db),
    projectStagesInOrder(db),
    projectStageCounts(db),
    peopleToPick(db),
    loadDirectory(db),
    db.select({ days: settings.certificateAlertDays, tpl: settings.ndaTemplateFileId }).from(settings).where(eq(settings.id, 1)),
  ]);
  const tpl = set[0]?.tpl ? (await db.select({ id: files.id, name: files.fileName }).from(files).where(eq(files.id, set[0].tpl)))[0] ?? null : null;
  const holders = Object.fromEntries(AUTHORITY_LEVELS.map((l) => [l.no, (dir.levelHolders.get(l.no) ?? []).length]));
  return {
    canStages: can(me, "crm.stages"),
    stages: stages.map((s) => ({ id: s.id, name: s.name, type: s.type, key: s.key, ownerLevel: s.ownerLevel, ownerUserId: s.ownerUserId, asks: cleanAsks(s.asks), count: counts[s.id] ?? 0 })),
    project: project.map((p) => ({ id: p.id, key: p.key, name: p.name, color: p.color, path: p.path as "ALL" | "OUTSOURCED", ownerLevel: p.ownerLevel, ownerLevels: ownerLevelsOf(p), ownerUserId: p.ownerUserId, count: projectCounts[p.id] ?? 0 })),
    people,
    levels: AUTHORITY_LEVELS.map((l) => ({ no: l.no, name: l.name, holders: holders[l.no] ?? 0 })),
    certificateAlertDays: set[0]?.days ?? 30,
    ndaTemplate: tpl,
    outlook: { connected: !!outlookConfig(), missing: missingOutlookSettings() },
  };
}
