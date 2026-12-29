/**
 * The bell notice about a new enquiry: the head and the Assistant Managers of each department it is for (Settings > Organisation) are told,
 * except the person who added it. For an enquiry staff add on the form and one from the website; not for an Excel import (that would be one
 * notice per old row), nor for a quick add, which has no department. A notice never stops an enquiry, so a failure is swallowed.
 * Kept free of Next.js imports.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "./client";
import { sendNotices } from "./notice-writer";
import { holding } from "./purchase-notices";
import { departments, deptPeople, leadDepartments, leads } from "./schema";

export const CRM_NOTICE_KIND = "crm";

export async function noticeNewEnquiry(db: DB, leadId: string, addedBy: string | null = null): Promise<{ noticed: number }> {
  try {
    const [lead] = await db.select({ leadNo: leads.leadNo, title: leads.title, company: leads.companyName }).from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
    if (!lead) return { noticed: 0 };
    const depts = await db
      .select({ code: departments.code, name: departments.name })
      .from(leadDepartments)
      .innerJoin(departments, eq(departments.code, leadDepartments.deptCode))
      .where(eq(leadDepartments.leadId, leadId))
      .orderBy(departments.code);
    if (!depts.length) return { noticed: 0 };
    const people = await db.selectDistinct({ id: deptPeople.userId }).from(deptPeople).where(inArray(deptPeople.deptCode, depts.map((d) => d.code)));
    // Only active people who may open the enquiry.
    const tell = await holding(db, people.map((p) => p.id).filter((id) => id !== addedBy), "crm.view");
    await sendNotices(
      db,
      CRM_NOTICE_KIND,
      tell.map((userId) => ({
        userId,
        title: `New enquiry ${lead.leadNo}`,
        body: `${lead.company}: ${lead.title} (${depts.map((d) => d.name).join(", ")}).`,
        link: `/crm/enquiries/${leadId}`,
        key: `new-enquiry:${leadId}`,
      })),
    );
    return { noticed: tell.length };
  } catch {
    return { noticed: 0 };
  }
}
