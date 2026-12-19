/**
 * Who may open an uploaded file (app/api/files/[id]). POs and tax invoices show sale prices; supplier bills show stock
 * costs. A job application's CV: only careers.applications (HR and Admin), whatever else the person may see. Any other
 * website upload: only when it is attached to a CRM enquiry the person may see (an HOD: their departments' enquiries).
 */
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { crmCertificates, crmNdas, jobApplications, leadFiles, leads, settings, type files } from "@/db/schema";
import { can, type Grants } from "@/lib/auth/can";
import { leadScopeOf, leadScopeWhere } from "@/lib/crm/lead-scope";

type Me = { grants: Grants; teamMemberId: string };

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
 * A CRM file (enquiry attachment, certificate, NDA, ACDRI's NDA template). An enquiry's files follow the enquiry (an HOD sees their
 * departments' enquiries). A company's certificate or NDA, and ACDRI's NDA template, may be opened by anyone who may see the CRM.
 */
async function mayOpenCrmFile(db: DB, me: Me, fileId: string): Promise<boolean> {
  if (!can(me, "crm.view")) return false;
  const [onLead] = await db
    .select({ id: leadFiles.leadId })
    .from(leadFiles)
    .innerJoin(leads, eq(leads.id, leadFiles.leadId))
    .where(and(eq(leadFiles.fileId, fileId), leadScopeWhere(leadScopeOf(me))))
    .limit(1);
  if (onLead) return true;
  const [cert] = await db.select({ id: crmCertificates.id }).from(crmCertificates).where(eq(crmCertificates.fileId, fileId)).limit(1);
  if (cert) return true;
  const [nda] = await db.select({ id: crmNdas.id }).from(crmNdas).where(eq(crmNdas.fileId, fileId)).limit(1);
  if (nda) return true;
  const [tpl] = await db.select({ id: settings.id }).from(settings).where(eq(settings.ndaTemplateFileId, fileId)).limit(1);
  return !!tpl;
}
