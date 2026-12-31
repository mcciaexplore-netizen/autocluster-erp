/**
 * A returnable challan whose items have not come back from the vendor by the expected date: one bell notice a day, from 09:00 India time, to the Purchase
 * desk and the person who made the challan, until everything is back or the challan is cancelled. Names the project number, never the customer.
 * Free of Next.js imports.
 */
import { and, eq, inArray, lt } from "drizzle-orm";
import { istMinutes } from "../lib/attendance/time";
import { formatDate } from "../lib/format";
import { daysLate } from "../lib/projects/challan";
import { todayInIndia } from "../lib/tickets";
import type { DB, Tx } from "./client";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { holding, NOTICE_FROM_MINUTE, purchaseDesk } from "./purchase-notices";
import { projectChallans, projects } from "./schema";

export async function sendLateChallanNotices(db: DB | Tx, now: Date = new Date()): Promise<{ late: number }> {
  if (istMinutes(now) < NOTICE_FROM_MINUTE) return { late: 0 };
  const today = todayInIndia(now);
  const rows = await db
    .select({ c: projectChallans, ref: projects.ref })
    .from(projectChallans)
    .innerJoin(projects, eq(projects.id, projectChallans.projectId))
    .where(and(eq(projectChallans.direction, "OUT"), inArray(projectChallans.status, ["OPEN", "PARTLY_RETURNED"]), lt(projectChallans.expectedReturnOn, today)))
    .limit(500);
  if (!rows.length) return { late: 0 };
  const desk = await purchaseDesk(db);
  // The challan is a page of Projects: only people who may open it are sent there. Purchase people who may not are sent to the vendor's order.
  const opens = new Set(await holding(db, [...desk, ...rows.flatMap((r) => (r.c.createdBy ? [r.c.createdBy] : []))], "projects.view"));
  const notices: NoticeInput[] = [];
  for (const { c, ref } of rows) {
    const days = daysLate(today, c.expectedReturnOn, c.status);
    for (const userId of new Set([...desk, ...(c.createdBy ? [c.createdBy] : [])])) {
      const link = opens.has(userId) ? `/projects/challans/${c.id}` : c.orderId && desk.includes(userId) ? `/purchase/orders/${c.orderId}` : null;
      if (!link) continue;
      notices.push({
        userId,
        title: `Not back from the vendor: challan ${c.number}`,
        body: `${c.status === "PARTLY_RETURNED" ? "Some items" : "The items"} of project ${ref} sent to ${c.vendorName} were expected back on ${formatDate(c.expectedReturnOn!)} (${days === 1 ? "1 day" : `${days} days`} ago).`,
        link,
        key: `${c.id}:${today}`,
      });
    }
  }
  await sendNotices(db, "challan_late", notices);
  return { late: rows.length };
}
