import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db, rowsOf } from "./db";
import { RecError } from "./dal";
import type { RecJobStatus, RecJobType } from "./rec.manifest";
import type { JobInput } from "./validation";

export type JobRow = {
  id: string; title: string; departmentId: string; department: string; description: string; requirements: string; vacancies: number;
  jobType: RecJobType; status: RecJobStatus; interviewRounds: number; roundNames: string[]; createdAt: Date; updatedAt: Date;
  applicants: number; formId: string | null; formToken: string | null;
};

const SELECT = sql`select j.*, d.name as department,
  (select count(*)::int from rec_candidates c where c.job_id = j.id) as applicants,
  (select f.id from rec_forms f where f.job_id = j.id and f.is_active order by f.created_at limit 1) as form_id,
  (select f.public_token from rec_forms f where f.job_id = j.id and f.is_active order by f.created_at limit 1) as form_token
  from rec_jobs j join rec_departments d on d.id = j.department_id`;

const toJob = (x: Record<string, unknown>): JobRow => ({
  id: String(x.id), title: String(x.title), departmentId: String(x.department_id), department: String(x.department), description: String(x.description ?? ""),
  requirements: String(x.requirements ?? ""), vacancies: Number(x.vacancies), jobType: x.job_type as RecJobType, status: x.status as RecJobStatus,
  interviewRounds: Number(x.interview_rounds), roundNames: Array.isArray(x.round_names) ? (x.round_names as string[]) : [], createdAt: new Date(x.created_at as string),
  updatedAt: new Date(x.updated_at as string), applicants: Number(x.applicants ?? 0), formId: (x.form_id as string) ?? null, formToken: (x.form_token as string) ?? null,
});

export async function listJobs(f: { scope: SQL; departmentId?: string; status?: string; jobType?: string; q?: string }): Promise<JobRow[]> {
  const c: SQL[] = [f.scope];
  if (f.departmentId) c.push(sql`j.department_id = ${f.departmentId}`);
  if (f.status) c.push(sql`j.status = ${f.status}`);
  if (f.jobType) c.push(sql`j.job_type = ${f.jobType}`);
  if (f.q?.trim()) c.push(sql`j.title ilike ${`%${f.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`);
  return rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where ${sql.join(c, sql` and `)} order by (j.status = 'open') desc, j.updated_at desc limit 500`)).map(toJob);
}

export async function getJob(id: string): Promise<JobRow | null> {
  const [x] = rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where j.id = ${id}`));
  return x ? toJob(x) : null;
}

/** Creates or updates a job; links the chosen form to it (a form belongs to at most one job). */
export async function saveJob(id: string | null, v: JobInput, by: string): Promise<string> {
  const names = Array.from({ length: v.interviewRounds }, (_, i) => v.roundNames[i]?.trim() || `Round ${i + 1}`);
  let jobId = id;
  if (id) {
    const res = rowsOf<{ id: string }>(await db.execute(sql`update rec_jobs set title = ${v.title}, department_id = ${v.departmentId}, job_type = ${v.jobType}, vacancies = ${v.vacancies},
      interview_rounds = ${v.interviewRounds}, round_names = ${JSON.stringify(names)}::jsonb, description = ${v.description}, requirements = ${v.requirements}, status = ${v.status},
      updated_at = now() where id = ${id} returning id`));
    if (!res.length) throw new RecError("That job no longer exists.");
  } else {
    const [r] = rowsOf<{ id: string }>(await db.execute(sql`insert into rec_jobs (title, department_id, job_type, vacancies, interview_rounds, round_names, description, requirements, status, created_by)
      values (${v.title}, ${v.departmentId}, ${v.jobType}, ${v.vacancies}, ${v.interviewRounds}, ${JSON.stringify(names)}::jsonb, ${v.description}, ${v.requirements}, ${v.status}, ${by}) returning id`));
    jobId = r.id;
  }
  if (v.formId) await db.execute(sql`update rec_forms set job_id = ${jobId}, updated_at = now() where id = ${v.formId}`);
  return jobId!;
}

export async function setJobStatus(id: string, status: RecJobStatus): Promise<void> {
  await db.execute(sql`update rec_jobs set status = ${status}, updated_at = now() where id = ${id}`);
}

/** Deletes a job that has no applicants (one with applicants is closed instead, so their records stay). */
export async function deleteJob(id: string): Promise<void> {
  const [x] = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from rec_candidates where job_id = ${id}`));
  if (x.n > 0) throw new RecError(`This job has ${x.n} applicant${x.n === 1 ? "" : "s"}, so it can't be deleted. Close it instead.`);
  await db.execute(sql`delete from rec_jobs where id = ${id}`);
}
