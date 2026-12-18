import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db, rowsOf } from "./db";
import { REC_STAGES, type RecStage } from "./rec.manifest";

/** The admin dashboard's figures and charts, for the departments in `scope(column)`. "This month" and "this week" are India time. */
export type Dashboard = {
  openPositions: number; applicationsThisMonth: number; interviewsThisWeek: number; offersPending: number;
  byDepartment: { department: string; count: number }[]; funnel: { stage: RecStage; count: number }[]; hiredByMonth: { month: string; count: number }[];
};

export async function dashboard(scope: (col: SQL) => SQL): Promise<Dashboard> {
  const [k] = rowsOf<Record<string, number>>(await db.execute(sql`
    select
      (select coalesce(sum(j.vacancies), 0)::int from rec_jobs j where j.status = 'open' and ${scope(sql`j.department_id`)}) as open_positions,
      (select count(*)::int from rec_candidates c where ${scope(sql`c.department_id`)}
        and date_trunc('month', c.created_at at time zone 'Asia/Kolkata') = date_trunc('month', now() at time zone 'Asia/Kolkata')) as apps_month,
      (select count(*)::int from rec_interviews i join rec_candidates c on c.id = i.candidate_id where ${scope(sql`c.department_id`)} and i.status <> 'cancelled'
        and date_trunc('week', i.scheduled_at at time zone 'Asia/Kolkata') = date_trunc('week', now() at time zone 'Asia/Kolkata')) as interviews_week,
      (select count(*)::int from rec_offers o where ${scope(sql`o.department_id`)} and o.status in ('draft', 'sent')) as offers_pending`));
  const byDepartment = rowsOf<{ department: string; count: number }>(await db.execute(sql`
    select d.name as department, count(c.id)::int as count from rec_departments d left join rec_candidates c on c.department_id = d.id
    where d.is_active and ${scope(sql`d.id`)} group by d.name order by count desc, d.name`));
  const stages = rowsOf<{ status: RecStage; count: number }>(await db.execute(sql`select c.status, count(*)::int as count from rec_candidates c where ${scope(sql`c.department_id`)} group by c.status`));
  const hired = rowsOf<{ month: string; count: number }>(await db.execute(sql`
    select to_char(m, 'Mon YYYY') as month, coalesce((select count(*)::int from rec_offers o where ${scope(sql`o.department_id`)} and o.status = 'accepted'
      and date_trunc('month', o.responded_at at time zone 'Asia/Kolkata') = m), 0) as count
    from generate_series(date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '5 months', date_trunc('month', now() at time zone 'Asia/Kolkata'), interval '1 month') m
    order by m`));
  return {
    openPositions: k?.open_positions ?? 0, applicationsThisMonth: k?.apps_month ?? 0, interviewsThisWeek: k?.interviews_week ?? 0, offersPending: k?.offers_pending ?? 0,
    byDepartment, funnel: REC_STAGES.map((s) => ({ stage: s, count: stages.find((x) => x.status === s)?.count ?? 0 })), hiredByMonth: hired,
  };
}
