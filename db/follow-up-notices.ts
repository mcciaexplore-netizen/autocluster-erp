/**
 * Follow-up reminders on the bell, from the 15-minute job, not before 09:00 India time:
 *   - a quotation that was sent and has no answer (lib/quotes/follow-up.ts says when): the quotation person(s) and the head of its department;
 *   - a follow-up planned on an enquiry for today: the person it is assigned to.
 * A person gets ONE notice a day, with everything in it. Kept free of Next.js imports.
 */
import { and, asc, eq, gte, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { formatDate } from "@/lib/format";
import { followUpDue, followUpNotice } from "@/lib/quotes/follow-up";
import { todayInIndia } from "@/lib/tickets";
import { quotationPeople } from "./activity-writer";
import type { DB } from "./client";
import { sendNotices } from "./notice-writer";
import { appUsers, crmActivities, crmStages, leads, quotations } from "./schema";

export const FOLLOW_UP_KIND = "follow_up";
const NOT_BEFORE_HOUR = 9;
const istHour = (now: Date): number => new Date(now.getTime() + 330 * 60_000).getUTCHours();

export async function sendFollowUpNotices(db: DB, now: Date = new Date(), on: { crm: boolean; quotations: boolean } = { crm: true, quotations: true }): Promise<{ quotations: number; people: number }> {
  if (istHour(now) < NOT_BEFORE_HOUR) return { quotations: 0, people: 0 };
  const today = todayInIndia(now);
  return db.transaction(async (tx) => {
    // Two runs at the same moment: the second waits, and finds the work done.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('follow_up_notices'))`);
    const forUser = new Map<string, { text: string; link: string }[]>();
    const add = (userId: string, item: { text: string; link: string }) => forUser.set(userId, [...(forUser.get(userId) ?? []), item]);

    const sentOn = sql<string>`coalesce(${quotations.sentOn}, ${quotations.quoteDate})::text`;
    const open = on.quotations
      ? await tx
          .select({ id: quotations.id, no: quotations.quoteNo, dept: quotations.deptCode, company: quotations.companySnapshot, sentOn, remindedOn: quotations.followUpRemindedOn, validUntil: quotations.validUntil })
          .from(quotations)
          .leftJoin(leads, eq(leads.id, quotations.leadId))
          .leftJoin(crmStages, eq(crmStages.id, leads.stageId))
          .where(and(eq(quotations.layout, "ACDRI"), eq(quotations.status, "SENT"), isNull(quotations.cancelledAt), isNull(quotations.deletedAt), gte(quotations.validUntil, today), isNull(leads.deletedAt), or(isNull(crmStages.type), notInArray(crmStages.type, ["WON", "LOST"]))))
          .orderBy(asc(quotations.quoteDate), asc(quotations.quoteNo))
      : [];
    const due = open.filter((q) => followUpDue(q, today));
    if (due.length) await tx.update(quotations).set({ followUpRemindedOn: today }).where(inArray(quotations.id, due.map((q) => q.id)));
    const peopleOf = new Map<string, string[]>();
    for (const q of due) {
      const dept = q.dept ?? "";
      if (!peopleOf.has(dept)) peopleOf.set(dept, [...(await quotationPeople(tx, dept ? [dept] : [])).keys()]);
      for (const u of peopleOf.get(dept)!) add(u, { text: `Quotation ${q.no} (${q.company?.name ?? "customer"}), sent on ${formatDate(q.sentOn)}, has no answer yet`, link: `/quotations/${q.id}` });
    }

    const planned = on.crm
      ? await tx
          .select({ userId: appUsers.id, leadId: leads.id, leadNo: leads.leadNo, company: leads.companyName })
          .from(crmActivities)
          .innerJoin(leads, eq(leads.id, crmActivities.leadId))
          .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
          .innerJoin(appUsers, and(eq(appUsers.teamMemberId, crmActivities.assignedTo), isNull(appUsers.deactivatedAt)))
          .where(and(eq(crmActivities.type, "FOLLOW_UP"), eq(crmActivities.dueDate, today), isNull(crmActivities.doneAt), isNull(leads.deletedAt), sql`${crmStages.type} <> 'LOST'`))
          .orderBy(asc(leads.leadNo))
      : [];
    const seen = new Set<string>();
    for (const p of planned) {
      if (seen.has(`${p.userId}:${p.leadId}`)) continue;
      seen.add(`${p.userId}:${p.leadId}`);
      add(p.userId, { text: `Enquiry ${p.leadNo} (${p.company}): follow-up planned for today`, link: `/crm/enquiries/${p.leadId}` });
    }
    await sendNotices(tx, FOLLOW_UP_KIND, [...forUser].map(([userId, items]) => ({ userId, ...followUpNotice(items), key: today })));
    return { quotations: due.length, people: forUser.size };
  });
}
