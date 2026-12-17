import "server-only";
import { sql } from "drizzle-orm";
import { db, rowsOf } from "./db";

/** One line on a candidate's Timeline (and the dashboard's recent activity). Never throws: a missed line never fails the action. */
export async function logActivity(a: {
  candidateId?: string | null; jobId?: string | null; departmentId?: string | null; actor?: { id: string; name: string } | null;
  kind: string; message: string; details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.execute(sql`insert into rec_activity (candidate_id, job_id, department_id, actor_id, actor_name, kind, message, details)
      values (${a.candidateId ?? null}, ${a.jobId ?? null}, ${a.departmentId ?? null}, ${a.actor?.id ?? null}, ${a.actor?.name ?? null}, ${a.kind}, ${a.message},
      ${JSON.stringify(a.details ?? {})}::jsonb)`);
  } catch (e) {
    console.warn("[recruitment] activity not recorded:", e instanceof Error ? e.message : "unknown");
  }
}

export type ActivityRow = { id: string; kind: string; message: string; actorName: string | null; createdAt: Date; candidateId: string | null };

export async function candidateTimeline(candidateId: string): Promise<ActivityRow[]> {
  return rowsOf<Record<string, unknown>>(await db.execute(sql`
    select id, kind, message, actor_name, created_at, candidate_id from rec_activity where candidate_id = ${candidateId} order by created_at desc limit 200`)).map(toRow);
}

/** The latest lines across the departments in `scope` (SQL on rec_activity a). */
export async function recentActivity(scope: ReturnType<typeof sql>, limit = 15): Promise<ActivityRow[]> {
  return rowsOf<Record<string, unknown>>(await db.execute(sql`
    select a.id, a.kind, coalesce(c.name || ': ', '') || a.message as message, a.actor_name, a.created_at, a.candidate_id
    from rec_activity a left join rec_candidates c on c.id = a.candidate_id where ${scope} order by a.created_at desc limit ${limit}`)).map(toRow);
}

const toRow = (x: Record<string, unknown>): ActivityRow => ({
  id: String(x.id), kind: String(x.kind), message: String(x.message), actorName: (x.actor_name as string) ?? null,
  createdAt: new Date(x.created_at as string), candidateId: (x.candidate_id as string) ?? null,
});
