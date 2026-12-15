/**
 * Venues > Insights: how full each hall was, money received and refunded per month, and how
 * bookings ended (website and staff, pencils that turned into bookings). Dates are India time.
 */
import "server-only";
import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { need } from "@/lib/auth/guard";
import { todayInIndia } from "@/lib/tickets";
import { addDaysTo, isDate } from "@/lib/venues/rules";

export interface VenueInsightFilters {
  from: string;
  to: string;
}

export async function venueInsightFilters(sp: Record<string, string | string[] | undefined>): Promise<VenueInsightFilters> {
  await connection();
  await need(["venues.view"]);
  const today = todayInIndia();
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  let from = isDate(one("from")) ? one("from") : addDaysTo(today, -30);
  let to = isDate(one("to")) ? one("to") : today;
  if (from > to) [from, to] = [to, from];
  // At most about two years at a time.
  if (addDaysTo(from, 731) < to) from = addDaysTo(to, -731);
  return { from, to };
}

const daysIn = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000) + 1;

/** How each booking ended, in the words the board uses. */
const OUTCOME = sql`case
  when b.status in ('CONFIRMED','COMPLETED','ADVANCE_PAID') then 'booked'
  when b.status in ('PAYING','PENCIL','REQUESTED','APPROVED') then 'open'
  when b.status = 'DECLINED' then 'declined'
  when b.status = 'CANCELLED' then 'cancelled'
  else 'lapsed' end`;

export async function getVenueInsights(f: VenueInsightFilters) {
  await connection();
  await need(["venues.view"]);
  const span = daysIn(f.from, f.to);
  const [use, money, outcomes, pencils] = await Promise.all([
    // Hall use: days taken by a booking (set-up and dismantling days count), days held by staff or blocked.
    // Halls sharing a floor (Hall A, Hall B, Hall A + B) count a day taken on a linked hall too, once per date.
    db.execute<{ id: string; name: string; booked: number; held: number; blocked: number }>(sql`
      with links as (
        select id as hall_id, id as other from venue_halls
        union all select id, part_of_hall_id from venue_halls where part_of_hall_id is not null
        union all select part_of_hall_id, id from venue_halls where part_of_hall_id is not null
      )
      select h.id, h.name,
        count(distinct d.date) filter (where d.status = 'BOOKED')::int as booked,
        count(distinct d.date) filter (where d.status in ('HELD','PENCILLED'))::int as held,
        count(distinct d.date) filter (where d.status in ('BLOCKED','STAFF_HOLD'))::int as blocked
      from venue_halls h
      left join links l on l.hall_id = h.id
      left join venue_days d on d.hall_id = l.other and d.date between ${f.from}::date and ${f.to}::date
      where h.is_active
      group by h.id, h.name, h.sort_order
      order by h.sort_order, h.name`),
    // Money per month: received (online and recorded) and refunded (done).
    db.execute<{ month: string; received: string; online: string; refunded: string }>(sql`
      with m as (
        select to_char(p.paid_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month, p.amount_paise as received, case when p.method = 'ONLINE' then p.amount_paise else 0 end as online, 0 as refunded
        from venue_payments p where p.status = 'PAID' and (p.paid_at at time zone 'Asia/Kolkata')::date between ${f.from}::date and ${f.to}::date
        union all
        select to_char(r.done_at at time zone 'Asia/Kolkata', 'YYYY-MM'), 0, 0, r.amount_paise
        from venue_refunds r where r.status = 'DONE' and (r.done_at at time zone 'Asia/Kolkata')::date between ${f.from}::date and ${f.to}::date
      )
      select month, sum(received)::text as received, sum(online)::text as online, sum(refunded)::text as refunded from m group by month order by month`),
    // Bookings made in the period, by where they came from and how they ended.
    db.execute<{ source: string; outcome: string; n: number; value: string }>(sql`
      select b.source, ${OUTCOME} as outcome, count(*)::int as n, sum(case when ${OUTCOME} = 'booked' then b.total_paise else 0 end)::text as value
      from venue_bookings b
      where (b.created_at at time zone 'Asia/Kolkata')::date between ${f.from}::date and ${f.to}::date
      group by b.source, 2`),
    // Pencils made in the period (pay later, part payment, staff holds): how many were paid, and how many ran out.
    db.execute<{ made: number; paid: number; lapsed: number; open: number }>(sql`
      select count(*)::int as made,
        count(*) filter (where b.status in ('CONFIRMED','COMPLETED','ADVANCE_PAID'))::int as paid,
        count(*) filter (where b.status in ('EXPIRED','RELEASED'))::int as lapsed,
        count(*) filter (where b.status = 'PENCIL')::int as open
      from venue_bookings b
      where b.payment_choice in ('LATER','PART','STAFF')
        and (b.created_at at time zone 'Asia/Kolkata')::date between ${f.from}::date and ${f.to}::date`),
  ]);

  const bySource = new Map<string, { source: string; made: number; booked: number; open: number; declined: number; cancelled: number; lapsed: number; valuePaise: number }>();
  for (const r of outcomes.rows) {
    const s = bySource.get(r.source) ?? { source: r.source, made: 0, booked: 0, open: 0, declined: 0, cancelled: 0, lapsed: 0, valuePaise: 0 };
    s.made += r.n;
    s[r.outcome as "booked" | "open" | "declined" | "cancelled" | "lapsed"] += r.n;
    s.valuePaise += Number(r.value);
    bySource.set(r.source, s);
  }
  const months = money.rows.map((r) => ({ month: r.month, receivedPaise: Number(r.received), onlinePaise: Number(r.online), refundedPaise: Number(r.refunded) }));
  return {
    ...f,
    span,
    use: use.rows.map((r) => ({ ...r, usePct: span ? (r.booked / span) * 100 : 0 })),
    months,
    totals: {
      receivedPaise: months.reduce((a, m) => a + m.receivedPaise, 0),
      onlinePaise: months.reduce((a, m) => a + m.onlinePaise, 0),
      refundedPaise: months.reduce((a, m) => a + m.refundedPaise, 0),
    },
    sources: [...bySource.values()].sort((a, b) => b.made - a.made),
    pencils: pencils.rows[0],
  };
}
export type VenueInsights = Awaited<ReturnType<typeof getVenueInsights>>;
