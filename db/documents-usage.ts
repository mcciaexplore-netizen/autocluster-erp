/**
 * How much the ERP is used (Module 11, Usage): counts only, from the ERP's own records, over a period in India time.
 * An account kept out of HR (the system Admin sign-in) and anything done by the system are left out. Kept free of Next.js imports.
 */
import { sql } from "drizzle-orm";
import type { DB, Tx } from "./client";

export interface UsageView {
  days: string[];
  website: { day: string; enquiries: number; applications: number; bookings: number }[];
  people: { id: string; name: string; signIns: number; perDay: number[]; daysActive: number; actions: number; lastAt: string | null }[];
  modules: { area: string; actions: number; people: number; lastAt: string }[];
  matrix: { area: string; name: string; actions: number }[];
}

const day = (col: string) => sql.raw(`to_char(${col} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`);

export async function usageBetween(db: DB | Tx, from: string, to: string): Promise<UsageView> {
  const within = (col: string) => sql`${sql.raw(col)} >= (${from}::date::timestamp at time zone 'Asia/Kolkata') and ${sql.raw(col)} < ((${to}::date + 1)::timestamp at time zone 'Asia/Kolkata')`;
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
  const perDay = async (table: string, extra: string) =>
    new Map((await db.execute<{ d: string; n: number }>(sql`select ${day("t.created_at")} as d, count(*)::int as n from ${sql.raw(table)} t where ${within("t.created_at")} ${sql.raw(extra)} group by 1`)).rows.map((r) => [r.d, r.n]));
  const [enquiries, applications, bookings] = await Promise.all([
    perDay("leads", "and t.deleted_at is null and exists (select 1 from activity_log a where a.entity_type = 'lead' and a.entity_id = t.id::text and a.action = 'created via website')"),
    perDay("job_applications", ""),
    perDay("venue_bookings", "and t.source = 'WEBSITE'"),
  ]);
  const people = (
    await db.execute<{ id: string; name: string; d: string | null; sign_ins: number; actions: number; last_at: Date | string | null }>(sql`
      select u.id, u.full_name as name, ${day("a.created_at")} as d,
             count(a.id) filter (where a.area = 'Sign-in' and a.action = 'signed in')::int as sign_ins,
             count(a.id) filter (where a.area <> 'Sign-in')::int as actions,
             max(a.created_at) as last_at
      from app_users u left join activity_log a on a.user_id = u.id and a.action <> 'failed sign-in' and ${within("a.created_at")}
      where u.deactivated_at is null and u.can_sign_in and not u.keep_out_of_hr
      group by 1, 2, 3 order by 2`)
  ).rows;
  const byPerson = new Map<string, UsageView["people"][number]>();
  for (const r of people) {
    const p = byPerson.get(r.id) ?? { id: r.id, name: r.name, signIns: 0, perDay: days.map(() => 0), daysActive: 0, actions: 0, lastAt: null };
    if (r.d) {
      const at = new Date(r.last_at!).toISOString();
      const i = days.indexOf(r.d);
      if (i >= 0) p.perDay[i] = r.sign_ins;
      p.signIns += r.sign_ins;
      p.actions += r.actions;
      p.daysActive += 1;
      if (!p.lastAt || at > p.lastAt) p.lastAt = at;
    }
    byPerson.set(r.id, p);
  }
  const matrix = (
    await db.execute<{ area: string; name: string; id: string; n: number; last_at: Date | string }>(sql`
      select a.area, u.id, u.full_name as name, count(*)::int as n, max(a.created_at) as last_at
      from activity_log a join app_users u on u.id = a.user_id
      where a.area <> 'Sign-in' and not u.keep_out_of_hr and ${within("a.created_at")}
      group by 1, 2, 3 order by 1, 4 desc`)
  ).rows;
  const modules = new Map<string, UsageView["modules"][number]>();
  for (const r of matrix) {
    const at = new Date(r.last_at).toISOString();
    const m = modules.get(r.area) ?? { area: r.area, actions: 0, people: 0, lastAt: at };
    modules.set(r.area, { ...m, actions: m.actions + r.n, people: m.people + 1, lastAt: at > m.lastAt ? at : m.lastAt });
  }
  return {
    days,
    website: days.map((d) => ({ day: d, enquiries: enquiries.get(d) ?? 0, applications: applications.get(d) ?? 0, bookings: bookings.get(d) ?? 0 })),
    people: [...byPerson.values()].sort((a, b) => b.actions + b.signIns - (a.actions + a.signIns) || a.name.localeCompare(b.name)),
    modules: [...modules.values()].sort((a, b) => b.actions - a.actions),
    matrix: matrix.map((r) => ({ area: r.area, name: r.name, actions: r.n })),
  };
}
