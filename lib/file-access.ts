/**
 * Who may open an uploaded file (app/api/files/[id]). POs and tax invoices show sale prices; supplier bills show stock
 * costs. A job application's CV: only careers.applications (HR and Admin), whatever else the person may see. Any other
 * website upload: only when it is attached to a CRM enquiry the person may see (an HOD: their departments' enquiries).
 * A company's NDA and certificate files are narrower still (mayOpenCompanyDocuments below).
 */
import { and, eq, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { appUsers, crmCertificates, crmNdas, deptPeople, jobApplications, leadFiles, leads, orgLeaders, roles, settings, userDepartments, userRoles, type files } from "@/db/schema";
import { can, type Grants } from "@/lib/auth/can";
import { leadScopeOf, leadScopeWhere } from "@/lib/crm/lead-scope";

type Me = { id: string; grants: Grants; teamMemberId: string };

export async function mayOpenFile(db: DB, me: Me, f: Pick<typeof files.$inferSelect, "id" | "kind">): Promise<boolean> {
  if (f.kind === "CRM") return mayOpenCrmFile(db, me, f.id);
  if (f.kind === "JOB") return can(me, "planning.view");
  if (f.kind === "BILL") return can(me, "inventory.view") && can(me, "money.stock_costs");
  if (f.kind !== "WEBSITE") return can(me, "orders.view") && can(me, "money.sale_prices");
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
 * A CRM file (enquiry attachment, certificate, NDA, ACDRI's NDA template). A company's certificate or NDA file: only the people
 * mayOpenCompanyDocuments allows. An enquiry's files follow the enquiry (an HOD sees their departments' enquiries). ACDRI's own blank
 * NDA template has nothing of a customer in it: anyone who may see the CRM can open it.
 */
async function mayOpenCrmFile(db: DB, me: Me, fileId: string): Promise<boolean> {
  if (!can(me, "crm.view")) return false;
  const [certs, ndas] = await Promise.all([
    db.select({ companyId: crmCertificates.companyId }).from(crmCertificates).where(eq(crmCertificates.fileId, fileId)),
    db.select({ companyId: crmNdas.companyId }).from(crmNdas).where(eq(crmNdas.fileId, fileId)),
  ]);
  // A company document is judged as a company document, even if the same file was also attached to an enquiry.
  if (certs.length || ndas.length) return mayOpenCompanyDocuments(db, me, [...certs, ...ndas].map((x) => x.companyId));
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
