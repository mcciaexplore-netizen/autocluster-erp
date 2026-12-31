/**
 * Who may open an uploaded file (app/api/files/[id]). POs and tax invoices show sale prices; supplier bills show stock
 * costs. A job application's CV: only careers.applications (HR and Admin), whatever else the person may see. Any other
 * website upload: only when it is attached to a CRM enquiry the person may see (an HOD: their departments' enquiries).
 * A company's NDA and certificate files are narrower still (mayOpenCompanyDocuments below).
 */
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { appUsers, crmCertificates, crmNdas, deptPeople, inwardEntries, jobApplications, leadInwards, invoiceSettings, labFeasibilityRows, labJobCardFiles, labReportVersions, labReports, labSignoffs, leadFiles, leads, orgLeaders, projectVendorReports, quoteRateContracts, quoteRevisions, quoteSignoffs, roles, salesOrders, settings, userDepartments, userRoles, type files, mntAmcVisits, mntAmcs, mntCalibrations, mntEquipment } from "@/db/schema";
import { admAgreements, admExpenses, admHistory, admRequests, admVendorBills } from "@/db/schema-admin";
import { docSettings } from "@/db/schema-documents";
import { incProfiles } from "@/db/schema-incubation";
import { incNeedNotes } from "@/db/schema-incubation-more";
import { trnProgrammeFiles } from "@/db/schema-training";
import { moduleIsOn } from "@/db/module-switch";
import { canAdmin } from "@/lib/admin/access";
import { can, type Grants } from "@/lib/auth/can";
import { leadScopeOf, leadScopeWhere } from "@/lib/crm/lead-scope";
import { seesDept, viewDepts } from "@/lib/invoicing/scope";
import { canIncubation } from "@/lib/incubation/access";
import { mayOpenPurchaseFile } from "@/lib/purchase/file-access";
import { canTraining } from "@/lib/training/access";

type Me = { id: string; grants: Grants; teamMemberId: string };

export async function mayOpenFile(db: DB, me: Me, f: Pick<typeof files.$inferSelect, "id" | "kind">): Promise<boolean> {
  if (f.kind === "CRM") return mayOpenCrmFile(db, me, f.id);
  if (f.kind === "JOB") return can(me, "planning.view");
  if (f.kind === "BILL") return can(me, "inventory.view") && can(me, "money.stock_costs");
  // A PO copy or a tax invoice shows the customer's billing amounts (Pratham's list, item 7).
  if (f.kind !== "WEBSITE") return can(me, "orders.view") && can(me, "orders.amounts");
  const [cv] = await db.select({ id: jobApplications.id }).from(jobApplications).where(eq(jobApplications.cvFileId, f.id)).limit(1);
  if (cv) return can(me, "careers.applications");
  if (!can(me, "crm.view")) return false;
  const [onLead] = await db
    .select({ id: leadFiles.leadId })
    .from(leadFiles)
    .innerJoin(leads, eq(leads.id, leadFiles.leadId))
    .where(and(eq(leadFiles.fileId, f.id), leadScopeWhere(leadScopeOf(me))))
    .limit(1);
  return !!onLead;
}

/**
 * ACDRI's authority levels (lib/org/authority-levels.ts) whose holders may open a company's NDA and certificate files: Customer
 * Support (1), Quotation (2), Admin (10), AGM (12) and MD (13). The department's HOD (4) and Assistant Manager (5) may too, but only
 * for companies that have an enquiry in one of their own departments (see mayOpenCompanyDocuments). Decided by Pratik, 19 Dec 2026.
 */
export const COMPANY_DOCUMENT_LEVELS = [1, 2, 10, 12, 13] as const;
export const COMPANY_DOCUMENT_DEPARTMENT_LEVELS = [4, 5] as const;

export const COMPANY_DOCUMENT_REFUSED = "Only Customer Support, Quotation, the department's HOD and Assistant Manager, the AGM, the MD and Admin can open a company's NDA and certificate files. Ask your admin if you need it.";

/**
 * Whether this person may open the NDA and certificate files of a company: they must be able to see the CRM, and be
 * Admin (who can manage users, and so could give themselves any level anyway), hold one of COMPANY_DOCUMENT_LEVELS, be named the AGM or
 * the MD in Settings > Organisation, or be the head or an Assistant Manager of a department the company has an enquiry in (named in
 * Settings > Organisation, or holding Level 4 or 5 with that department, or with all departments). Everyone else, including every
 * other CRM user, is refused. Enquiry attachments are not covered here: they follow the enquiry.
 */
export async function mayOpenCompanyDocuments(db: DB, me: Me, companyIds: string[]): Promise<boolean> {
  if (!can(me, "crm.view")) return false;
  if (can(me, "users.manage")) return true;
  const levels = (
    await db
      .select({ level: roles.authorityLevel })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(userRoles.userId, me.id), sql`${roles.authorityLevel} is not null`))
  ).map((r) => Number(r.level));
  if (levels.some((n) => (COMPANY_DOCUMENT_LEVELS as readonly number[]).includes(n))) return true;
  const [leader] = await db.select({ position: orgLeaders.position }).from(orgLeaders).where(eq(orgLeaders.userId, me.id)).limit(1);
  if (leader) return true;
  const ids = [...new Set(companyIds)];
  if (!ids.length) return false;
  // The departments this person heads (or is Assistant Manager of): named in Settings > Organisation, or Level 4 / 5 in their own departments.
  const named = await db.select({ code: deptPeople.deptCode }).from(deptPeople).where(eq(deptPeople.userId, me.id));
  const isHodLevel = levels.some((n) => (COMPANY_DOCUMENT_DEPARTMENT_LEVELS as readonly number[]).includes(n));
  const own = isHodLevel ? await db.select({ code: userDepartments.deptCode }).from(userDepartments).where(eq(userDepartments.userId, me.id)) : [];
  const [u] = isHodLevel ? await db.select({ all: appUsers.allDepartments }).from(appUsers).where(eq(appUsers.id, me.id)) : [];
  const mine = new Set([...named.map((d) => d.code), ...own.map((d) => d.code)]);
  if (!mine.size && !u?.all) return false;
  // The company's departments: those of its enquiries.
  const rows = await db.execute<{ dept_code: string }>(sql`
    select distinct ld.dept_code from lead_departments ld join leads l on l.id = ld.lead_id
    where l.deleted_at is null and l.company_id = any(${sql.param(ids)}::uuid[])`);
  const theirs = rows.rows.map((r) => r.dept_code);
  if (u?.all && theirs.length) return true;
  return theirs.some((d) => mine.has(d));
}

/**
 * A CRM file (enquiry attachment, certificate, NDA, ACDRI's NDA template, and what a quotation keeps: a revision's customer email and
 * revised PO, a rate contract, a signature picture). A company's certificate or NDA file: only the people mayOpenCompanyDocuments
 * allows. An enquiry's files follow the enquiry (an HOD sees their departments' enquiries). ACDRI's own blank NDA template has nothing
 * of a customer in it: anyone who may see the CRM can open it. A file a quotation keeps follows the quotation's own permission.
 */
async function mayOpenCrmFile(db: DB, me: Me, fileId: string): Promise<boolean> {
  const [certs, ndas, onQuote, onLab, onInvoicing, onPurchase, onVendorReport, onMaintenance, onModule10, onAdmin] = await Promise.all([
    db.select({ companyId: crmCertificates.companyId }).from(crmCertificates).where(eq(crmCertificates.fileId, fileId)),
    db.select({ companyId: crmNdas.companyId }).from(crmNdas).where(eq(crmNdas.fileId, fileId)),
    quotationFilePermissions(db, fileId),
    labFilePermissions(db, fileId),
    invoicingFilePermissions(db, me, fileId),
    mayOpenPurchaseFile(db, me, fileId),
    vendorReportPermissions(db, fileId),
    maintenanceFilePermissions(db, fileId),
    mayOpenModule10File(db, me, fileId),
    mayOpenAdminFile(db, me, fileId),
  ]);
  // A company document is judged as a company document, even if the same file was also attached to an enquiry or a quotation.
  if (certs.length || ndas.length) return mayOpenCompanyDocuments(db, me, [...certs, ...ndas].map((x) => x.companyId));
  // Uploaded with the drag-and-drop box but kept by a quotation (Issue #32): without this rule nobody could open them.
  if (onQuote.some((perm) => can(me, perm))) return true;
  // Uploaded with the same box but kept by Lab work: a feasibility drawing, a job card file, a report photo (lab.view); a signature picture (lab.settings).
  if (onLab.some((perm) => can(me, perm))) return true;
  // Uploaded with the same box but kept by Invoicing: the seal and signature pictures (invoicing.settings), a sales order's customer PO (invoicing.view).
  if (onInvoicing.some((perm) => can(me, perm))) return true;
  // Uploaded with the same box but kept by Purchase (a vendor agreement, a request's files, ...): the Purchase rule decides (lib/purchase/file-access.ts).
  if (onPurchase === true) return true;
  // Uploaded with the same box but kept by a project: the vendor's report of an outsourced job.
  if (onVendorReport.some((perm) => can(me, perm))) return true;
  // Uploaded with the same box but kept by the inward register: photos and papers of the customer's material.
  if (can(me, "projects.view") && (await onInward(db, fileId))) return true;
  // Uploaded with the same box but kept by Maintenance: a machine's photo and a calibration certificate (maintenance.view), an AMC contract and a visit report (maintenance.amc).
  if (onMaintenance.some((perm) => can(me, perm))) return true;
  // Uploaded with the same box but kept by Admin (a tenant's agreement), Incubation (the same) or Skill Development (a programme's papers).
  if (onModule10) return true;
  // Uploaded with the same box but kept by Admin: an expense's bill (stage A4), a housekeeping or security vendor's bill (stage A5), the photo of a request (stage A6).
  if (onAdmin) return true;
  // The NABL mark of Settings > Documents. A controlled document itself is never opened here: only through its own page, which prints the words at its foot.
  if (can(me, "documents.settings") && (await db.select({ id: docSettings.id }).from(docSettings).where(eq(docSettings.nablMarkFileId, fileId)).limit(1)).length) return true;
  if (!can(me, "crm.view")) return false;
  // The customer's PO on an enquiry shows amounts: for those who see the enquiry and its amounts (as lib/crm-m3-data.ts).
  if (can(me, "quotes.view") || can(me, "crm.edit")) {
    const [po] = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.poFileId, fileId), leadScopeWhere(leadScopeOf(me)))).limit(1);
    if (po) return true;
  }
  const [onLead] = await db
    .select({ id: leadFiles.leadId })
    .from(leadFiles)
    .innerJoin(leads, eq(leads.id, leadFiles.leadId))
    .where(and(eq(leadFiles.fileId, fileId), leadScopeWhere(leadScopeOf(me))))
    .limit(1);
  if (onLead) return true;
  const [tpl] = await db.select({ id: settings.id }).from(settings).where(eq(settings.ndaTemplateFileId, fileId)).limit(1);
  return !!tpl;
}

/**
 * What Lab work keeps, uploaded with the same drag-and-drop box, and the permission that opens each: a feasibility drawing, a job card's
 * files and the photos of a test report (and of its earlier versions) follow the Lab work pages ("lab.view"); a signature picture is part
 * of Settings > Lab work ("lab.settings"). Empty when no lab form uses the file.
 */
async function labFilePermissions(db: DB, fileId: string): Promise<("lab.view" | "lab.settings")[]> {
  const [drawings, cardFiles, signoffs, photos, versions] = await Promise.all([
    db.select({ id: labFeasibilityRows.id }).from(labFeasibilityRows).where(eq(labFeasibilityRows.drawingFileId, fileId)).limit(1),
    db.select({ id: labJobCardFiles.id }).from(labJobCardFiles).where(eq(labJobCardFiles.fileId, fileId)).limit(1),
    db.select({ id: labSignoffs.id }).from(labSignoffs).where(eq(labSignoffs.signatureFileId, fileId)).limit(1),
    db.select({ id: labReports.id }).from(labReports).where(sql`${labReports.content}::text like ${`%${fileId}%`}`).limit(1),
    db.select({ id: labReportVersions.id }).from(labReportVersions).where(sql`${labReportVersions.content}::text like ${`%${fileId}%`}`).limit(1),
  ]);
  return [...(drawings.length || cardFiles.length || photos.length || versions.length ? (["lab.view"] as const) : []), ...(signoffs.length ? (["lab.settings"] as const) : [])];
}

/**
 * What Invoicing keeps, uploaded with the same drag-and-drop box, and the permission that opens each: the logo, seal and signature pictures are
 * part of Settings > Invoicing ("invoicing.settings"); a sales order's customer PO follows the sales order pages ("invoicing.view", for the departments the person sees).
 */
async function invoicingFilePermissions(db: DB, me: Me, fileId: string): Promise<("invoicing.view" | "invoicing.settings")[]> {
  // Settings > Modules: while Invoicing is switched off, its pictures and customer POs open for nobody through Invoicing.
  if (!(await moduleIsOn(db, "invoicing"))) return [];
  const [pictures, pos] = await Promise.all([
    db.select({ id: invoiceSettings.id }).from(invoiceSettings).where(or(eq(invoiceSettings.logoFileId, fileId), eq(invoiceSettings.sealFileId, fileId), eq(invoiceSettings.signatureFileId, fileId))).limit(1),
    db.select({ id: salesOrders.id, dept: salesOrders.deptCode }).from(salesOrders).where(eq(salesOrders.poFileId, fileId)),
  ]);
  // The customer PO follows the sales order, so a head of department opens only the POs of their own departments' orders.
  const mayPo = pos.some((o) => seesDept(viewDepts(me), o.dept));
  return [...(pictures.length ? (["invoicing.settings"] as const) : []), ...(mayPo ? (["invoicing.view"] as const) : [])];
}

/** Whether an entry of the inward register (of a project, or of an enquiry's feasibility check) keeps this file. */
async function onInward(db: DB, fileId: string): Promise<boolean> {
  const has = sql`${fileId}::uuid = any(file_ids)`;
  const [a, b] = await Promise.all([db.select({ id: inwardEntries.id }).from(inwardEntries).where(has).limit(1), db.select({ id: leadInwards.id }).from(leadInwards).where(has).limit(1)]);
  return a.length > 0 || b.length > 0;
}

/**
 * What Module 10 keeps: a tenant's agreement opens for Admin's pages (admin.view), an incubatee's agreement for Incubation's too (incubation.view), a training
 * programme's flyer or mail for Skill Development (training.view). Each right counts only where the department may see its own pages, and only while the module is on.
 */
async function mayOpenModule10File(db: DB, me: Me, fileId: string): Promise<boolean> {
  const [agreements, papers, notes] = await Promise.all([
    db.select({ incubatee: incProfiles.tenantId }).from(admAgreements).leftJoin(incProfiles, eq(incProfiles.tenantId, admAgreements.tenantId)).where(eq(admAgreements.fileId, fileId)),
    db.select({ id: trnProgrammeFiles.id }).from(trnProgrammeFiles).where(and(eq(trnProgrammeFiles.fileId, fileId), isNull(trnProgrammeFiles.removedAt))).limit(1),
    db.select({ id: incNeedNotes.id }).from(incNeedNotes).where(eq(incNeedNotes.fileId, fileId)).limit(1),
  ]);
  if (agreements.length && canAdmin(me, "admin.view") && (await moduleIsOn(db, "admin"))) return true;
  if ((notes.length || agreements.some((a) => a.incubatee)) && canIncubation(me, "incubation.view") && (await moduleIsOn(db, "incubation"))) return true;
  return papers.length > 0 && canTraining(me, "training.view") && (await moduleIsOn(db, "training"));
}

/**
 * What Admin keeps besides a tenant's agreement (Module 10, part 1), uploaded with the same box. Each file is judged by what it is attached to, and only while
 * Admin is switched on:
 *  - the bill or voucher of an expense (stage A4) and a vendor's bill in the register of housekeeping and security bills (stage A5) open for whoever may see
 *    Admin's pages (admin.view): the Admin department, Accounts (Level 11), the AGM and the MD. So does the OLD bill of either, kept in its History when a
 *    change replaced or removed it (Issues #189, #190).
 *  - the photo or paper of a request to Admin (stage A6) opens for the person who raised it, the Admin people (admin.manage in the Admin department: Level 10, the
 *    Admin role, the head of the Admin department), the AGM (Level 12) and the MD (Level 13). Accounts and everyone else, including the other heads who raised
 *    requests of their own, are refused.
 * A head of another department, an Assistant Manager of another department, an execution-level login and everyone else are refused.
 */
async function mayOpenAdminFile(db: DB, me: Me, fileId: string): Promise<boolean> {
  const [expenses, bills, replaced, requests] = await Promise.all([
    db.select({ id: admExpenses.id }).from(admExpenses).where(eq(admExpenses.fileId, fileId)).limit(1),
    db.select({ id: admVendorBills.id }).from(admVendorBills).where(eq(admVendorBills.fileId, fileId)).limit(1),
    // The old bill of an expense or a bill that a change replaced or removed stays with that change in History (Issues #189, #190).
    db.select({ id: admHistory.id }).from(admHistory).where(and(eq(admHistory.fileId, fileId), inArray(admHistory.entityKind, ["expense", "vendor_bill"]))).limit(1),
    db.select({ raisedBy: admRequests.raisedBy }).from(admRequests).where(eq(admRequests.fileId, fileId)),
  ]);
  if (!expenses.length && !bills.length && !replaced.length && !requests.length) return false;
  if (!(await moduleIsOn(db, "admin"))) return false;
  if ((expenses.length || bills.length || replaced.length) && canAdmin(me, "admin.view")) return true;
  if (!requests.length) return false;
  if (requests.some((r) => r.raisedBy === me.id) || canAdmin(me, "admin.manage")) return true;
  const levels = (
    await db
      .select({ level: roles.authorityLevel })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(userRoles.userId, me.id), sql`${roles.authorityLevel} is not null`))
  ).map((r) => Number(r.level));
  return levels.some((n) => (REQUEST_FILE_LEVELS as readonly number[]).includes(n));
}

/** The levels, besides the Admin people and whoever raised a request, that may open its photo: the AGM and the MD. */
const REQUEST_FILE_LEVELS = [12, 13] as const;

/** The vendor's report of an outsourced project follows the project ("projects.view"); one that came with a goods receipt opens for Purchase too. */
async function vendorReportPermissions(db: DB, fileId: string): Promise<("projects.view" | "purchase.view")[]> {
  const rows = await db.select({ grnId: projectVendorReports.grnId }).from(projectVendorReports).where(and(eq(projectVendorReports.fileId, fileId), isNull(projectVendorReports.removedAt)));
  return rows.length ? ["projects.view", ...(rows.some((r) => r.grnId) ? (["purchase.view"] as const) : [])] : [];
}

/**
 * What Maintenance keeps, uploaded with the same drag-and-drop box, and the permission that opens each: a machine's photo and a
 * calibration certificate follow the Maintenance pages ("maintenance.view"); an AMC contract and an AMC visit's report are part of the
 * AMC pages ("maintenance.amc"), because the contract carries the amount. Empty when nothing in Maintenance uses the file. A file
 * Maintenance does not keep is never opened by a Maintenance permission.
 */
async function maintenanceFilePermissions(db: DB, fileId: string): Promise<("maintenance.view" | "maintenance.amc")[]> {
  const [photos, certificates, contracts, reports] = await Promise.all([
    db.select({ id: mntEquipment.id }).from(mntEquipment).where(eq(mntEquipment.photoFileId, fileId)).limit(1),
    db.select({ id: mntCalibrations.id }).from(mntCalibrations).where(eq(mntCalibrations.certificateFileId, fileId)).limit(1),
    db.select({ id: mntAmcs.id }).from(mntAmcs).where(eq(mntAmcs.fileId, fileId)).limit(1),
    db.select({ id: mntAmcVisits.id }).from(mntAmcVisits).where(eq(mntAmcVisits.reportFileId, fileId)).limit(1),
  ]);
  return [...(photos.length || certificates.length ? (["maintenance.view"] as const) : []), ...(contracts.length || reports.length ? (["maintenance.amc"] as const) : [])];
}

/**
 * What the quotations keep, uploaded with the same drag-and-drop box as the CRM files, and the permission that opens each: a revision's
 * customer email and revised PO and a rate contract's file follow the quotation pages ("quotes.view"); a signature picture is part of
 * Settings > Quotations ("settings.edit"). Empty when no quotation uses the file.
 */
async function quotationFilePermissions(db: DB, fileId: string): Promise<("quotes.view" | "settings.edit")[]> {
  const [revisions, contracts, signoffs] = await Promise.all([
    db.select({ id: quoteRevisions.id }).from(quoteRevisions).where(or(eq(quoteRevisions.poFileId, fileId), eq(quoteRevisions.emailFileId, fileId))).limit(1),
    db.select({ id: quoteRateContracts.id }).from(quoteRateContracts).where(eq(quoteRateContracts.fileId, fileId)).limit(1),
    db.select({ position: quoteSignoffs.position }).from(quoteSignoffs).where(eq(quoteSignoffs.signatureFileId, fileId)).limit(1),
  ]);
  return [...(revisions.length || contracts.length ? (["quotes.view"] as const) : []), ...(signoffs.length ? (["settings.edit"] as const) : [])];
}
