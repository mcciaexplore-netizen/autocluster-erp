/**
 * Who may open an uploaded file (app/api/files/[id]). POs and tax invoices show sale prices; supplier bills show stock
 * costs. A job application's CV: only careers.applications (HR and Admin), whatever else the person may see. Any other
 * website upload: only when it is attached to a CRM enquiry the person may see (an HOD: their departments' enquiries).
 */
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { jobApplications, leadFiles, leads, type files } from "@/db/schema";
import { can, type Grants } from "@/lib/auth/can";
import { leadScopeOf, leadScopeWhere } from "@/lib/crm/lead-scope";

type Me = { grants: Grants; teamMemberId: string };

export async function mayOpenFile(db: DB, me: Me, f: Pick<typeof files.$inferSelect, "id" | "kind">): Promise<boolean> {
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
