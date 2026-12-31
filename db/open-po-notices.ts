/**
 * Customer POs that are not fully billed, on Monday from 9 in the morning (India): one notice a person, to whoever recorded the PO and to Accounts
 * (the people who handle payments). A PO is open when a confirmed sales order under it has something left to bill, or when it was recorded on an
 * enquiry and no confirmed sales order was made from it yet. Kept free of Next.js imports.
 */
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { todayInIndia } from "../lib/tickets";
import type { DB } from "./client";
import { financePeople } from "./invoicing-pay-writer";
import { moduleIsOn } from "./module-switch";
import { sendNotices } from "./notice-writer";
import { appUsers, crmStages, leads, salesOrders } from "./schema";

export interface OpenPo {
  poNumber: string;
  company: string;
  /** Who recorded it. */
  by: string | null;
}

export async function openCustomerPos(db: DB): Promise<OpenPo[]> {
  const billed = sql`coalesce((select sum(il.qty) from invoice_doc_lines il join invoice_docs d on d.id = il.doc_id where il.sales_order_line_id = l.id and d.kind = 'TAX' and d.status = 'RAISED'), 0)`;
  const orders = await db
    .select({ poNumber: salesOrders.poNumber, company: sql<string>`(select c.name from crm_companies c where c.id = ${salesOrders.companyId})`, by: sql<string | null>`coalesce(${salesOrders.confirmedBy}, ${salesOrders.createdBy})` })
    .from(salesOrders)
    .where(and(eq(salesOrders.status, "CONFIRMED"), sql`trim(${salesOrders.poNumber}) <> ''`, sql`exists (select 1 from sales_order_lines l where l.sales_order_id = ${salesOrders.id} and l.qty - ${billed} > 0.0005)`))
    .orderBy(salesOrders.soDate);
  const enquiries = await db
    .select({ poNumber: leads.poNumber, company: leads.companyName, by: leads.poRecordedBy })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(
      and(
        isNotNull(leads.poNumber),
        isNull(leads.deletedAt),
        sql`${crmStages.type} <> 'LOST'`,
        sql`not exists (select 1 from sales_orders so join quotations q on q.id = so.quotation_id where q.lead_id = ${leads.id} and so.status = 'CONFIRMED')`,
      ),
    )
    .orderBy(leads.poDate);
  // The same PO on two sales orders is one PO to its reader.
  const seen = new Set<string>();
  return [...orders, ...enquiries.map((e) => ({ ...e, poNumber: e.poNumber ?? "" }))].filter((o) => {
    const k = `${o.company}|${o.poNumber}|${o.by}`;
    return seen.has(k) ? false : !!seen.add(k);
  });
}

export async function sendOpenPoNotices(db: DB, now: Date = new Date()): Promise<{ openPos: number }> {
  const today = todayInIndia(now);
  const hour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
  if (hour < 9 || new Date(`${today}T00:00:00Z`).getUTCDay() !== 1 || !(await moduleIsOn(db, "invoicing"))) return { openPos: 0 };
  const open = await openCustomerPos(db);
  if (!open.length) return { openPos: 0 };
  const finance = new Set(await financePeople(db));
  const recorders = [...new Set(open.flatMap((o) => (o.by ? [o.by] : [])))];
  const active = recorders.length ? (await db.select({ id: appUsers.id }).from(appUsers).where(and(inArray(appUsers.id, recorders), isNull(appUsers.deactivatedAt)))).map((u) => u.id) : [];
  const notices = [...new Set([...finance, ...active])].map((userId) => {
    const all = finance.has(userId) ? open : open.filter((o) => o.by === userId);
    const mine = [...new Map(all.map((o) => [`${o.company}|${o.poNumber}`, o])).values()];
    return {
      userId,
      title: `${mine.length} customer ${mine.length === 1 ? "PO is" : "POs are"} not fully billed`,
      body: `${mine.slice(0, 5).map((o) => `${o.poNumber} (${o.company})`).join(", ")}${mine.length > 5 ? ` and ${mine.length - 5} more` : ""}.`,
      link: finance.has(userId) ? "/invoicing/sales-orders" : "/crm",
      key: `open-pos:${today}`,
    };
  });
  await sendNotices(db, "invoicing", notices);
  return { openPos: new Set(open.map((o) => `${o.company}|${o.poNumber}`)).size };
}
