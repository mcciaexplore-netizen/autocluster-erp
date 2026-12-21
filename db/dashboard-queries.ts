/**
 * The money figures the Management dashboard reads (Module 11): revenue by department, what the Payment Desk has paid through the Purchase
 * links, and what has been ordered and not yet paid. Read-only. Amounts are whole paise. Kept free of Next.js imports so tests can use it.
 *
 *   Revenue            = tax invoices + debit notes - credit notes, RAISED, before GST, by invoice date, by the invoice's department.
 *   Purchase spend     = money the Payment Desk has PAID on advices that Purchase has linked to an order or a goods receipt. An advice linked to
 *                        several is counted once, in the department of its first link. Cash: the whole amount on the day it was paid. NEFT:
 *                        each part on the day it was paid (older advices without parts: what was paid, on the day the payment was completed).
 *                        Salaries, Admin bills and anything not linked are NOT in this figure.
 *   Ordered, not paid  = approved orders (by the date approved) less what the Payment Desk has paid on advices linked to that order or to its
 *                        receipts; never below nothing for an order.
 * Only totals leave this file: no advice, vendor or payee.
 */
import { sql } from "drizzle-orm";
import { toPaise } from "../lib/pricing";
import type { DB, Tx } from "./client";

type Rows<T> = { rows: T[] };

export async function revenueByDept(db: DB | Tx, from: string, to: string): Promise<Map<string, number>> {
  const r = (await db.execute(sql`
    select dept_code as dept,
           coalesce(sum(case kind when 'TAX' then taxable_total when 'DEBIT' then taxable_total when 'CREDIT' then -taxable_total else 0 end), 0)::text as net
      from invoice_docs
     where status = 'RAISED' and doc_date between ${from}::date and ${to}::date
     group by dept_code`)) as unknown as Rows<{ dept: string; net: string }>;
  return new Map(r.rows.map((x) => [x.dept, toPaise(x.net)]));
}

/** What was paid in the dates, by department (null: the linked order or receipt has no department). */
export async function purchaseSpendByDept(db: DB | Tx, from: Date, to: Date): Promise<Map<string | null, number>> {
  const r = (await db.execute(sql`
    with first_link as (
      select distinct on (l.payment_request_id) l.payment_request_id as req_id, coalesce(o.dept_code, g.dept_code) as dept
        from pur_payment_links l
        left join pur_orders o on o.id = l.order_id
        left join pur_grns g on g.id = l.grn_id
       order by l.payment_request_id, l.created_at, l.id
    )
    select f.dept as dept,
           coalesce(sum(
             case
               when r.payment_mode = 'CASH' then
                 case when r.payment_done_at >= ${from} and r.payment_done_at < ${to} then r.amount else 0 end
               when exists (select 1 from pa_payment_entries e where e.request_id = r.id) then
                 (select coalesce(sum(e.amount), 0) from pa_payment_entries e where e.request_id = r.id and e.paid_at >= ${from} and e.paid_at < ${to})
               else
                 case when r.payment_done_at >= ${from} and r.payment_done_at < ${to} then least(r.total_paid, r.amount) else 0 end
             end), 0)::text as paid
      from first_link f
      join pa_requests r on r.id = f.req_id
     group by f.dept`)) as unknown as Rows<{ dept: string | null; paid: string }>;
  return new Map(r.rows.map((x) => [x.dept, toPaise(x.paid)]));
}

/** Approved orders in the dates, and what is still unpaid on them, by department. */
export async function orderedNotPaidByDept(db: DB | Tx, from: Date, to: Date): Promise<Map<string, number>> {
  const r = (await db.execute(sql`
    with paid_adv as (
      select r.id,
             case when r.payment_mode = 'CASH' then (case when r.payment_done_at is not null then r.amount else 0 end)
                  else least(r.total_paid, r.amount) end as paid
        from pa_requests r
    ),
    per_order as (
      select o.id as order_id, a.id as adv_id, a.paid
        from pur_orders o
        join pur_payment_links l on l.order_id = o.id
        join paid_adv a on a.id = l.payment_request_id
      union
      select o.id, a.id, a.paid
        from pur_orders o
        join pur_grns g on g.order_id = o.id
        join pur_payment_links l on l.grn_id = g.id
        join paid_adv a on a.id = l.payment_request_id
    ),
    paid_per_order as (select order_id, sum(paid) as paid from per_order group by order_id)
    select o.dept_code as dept,
           coalesce(sum(greatest(o.total_paise - round(coalesce(p.paid, 0) * 100), 0)), 0)::text as unpaid
      from pur_orders o
      left join paid_per_order p on p.order_id = o.id
     where o.status = 'APPROVED' and o.approved_at >= ${from} and o.approved_at < ${to}
     group by o.dept_code`)) as unknown as Rows<{ dept: string; unpaid: string }>;
  return new Map(r.rows.map((x) => [x.dept, Math.round(Number(x.unpaid))]));
}
