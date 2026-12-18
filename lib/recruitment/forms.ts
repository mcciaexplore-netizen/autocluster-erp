import "server-only";
import { randomBytes } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { RecFormField } from "@/db/schema-recruitment";
import { db, rowsOf } from "./db";
import { RecError } from "./dal";
import type { FormInput } from "./validation";

/**
 * Application forms. Every form asks for the name, email, phone and resume (plus experience, current company and LinkedIn); `fields` are the
 * extra questions an admin adds. A form linked to a job takes applications for that job; one linked to none asks the applicant to pick
 * an open job. Its public address is /apply/<public_token>.
 */

export type FormRow = {
  id: string; name: string; jobId: string | null; jobTitle: string | null; departmentId: string | null; fields: RecFormField[]; isActive: boolean;
  publicToken: string; submissions: number; createdAt: Date;
};

const toForm = (x: Record<string, unknown>): FormRow => ({
  id: String(x.id), name: String(x.name), jobId: (x.job_id as string) ?? null, jobTitle: (x.job_title as string) ?? null, departmentId: (x.department_id as string) ?? null,
  fields: Array.isArray(x.fields) ? (x.fields as RecFormField[]) : [], isActive: !!x.is_active, publicToken: String(x.public_token),
  submissions: Number(x.submissions ?? 0), createdAt: new Date(x.created_at as string),
});

const SELECT = sql`select f.*, j.title as job_title, j.department_id, (select count(*)::int from rec_candidates c where c.form_id = f.id) as submissions
  from rec_forms f left join rec_jobs j on j.id = f.job_id`;

/** Forms the recruiter may see: those of their departments' jobs, and forms linked to no job (shared). */
export async function listForms(scope: SQL): Promise<FormRow[]> {
  return rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where (f.job_id is null or ${scope}) order by f.created_at desc`)).map(toForm);
}

export async function getForm(id: string): Promise<FormRow | null> {
  const [x] = rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where f.id = ${id}`));
  return x ? toForm(x) : null;
}

export async function formByToken(token: string): Promise<FormRow | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const [x] = rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where f.public_token = ${token}`));
  return x ? toForm(x) : null;
}

export const newToken = () => randomBytes(18).toString("base64url");

export async function saveForm(id: string | null, v: FormInput, by: string): Promise<string> {
  const fields = JSON.stringify(v.fields);
  if (id) {
    const r = rowsOf<{ id: string }>(await db.execute(sql`update rec_forms set name = ${v.name}, job_id = ${v.jobId}, fields = ${fields}::jsonb, is_active = ${v.isActive}, updated_at = now() where id = ${id} returning id`));
    if (!r.length) throw new RecError("That form no longer exists.");
    return id;
  }
  const [r] = rowsOf<{ id: string }>(await db.execute(sql`insert into rec_forms (name, job_id, fields, is_active, public_token, created_by) values (${v.name}, ${v.jobId}, ${fields}::jsonb, ${v.isActive}, ${newToken()}, ${by}) returning id`));
  return r.id;
}

/** Deletes a form with no submissions; one with submissions is switched off instead. */
export async function deleteForm(id: string): Promise<"deleted" | "deactivated"> {
  const [x] = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from rec_candidates where form_id = ${id}`));
  if (x.n > 0) {
    await db.execute(sql`update rec_forms set is_active = false, updated_at = now() where id = ${id}`);
    return "deactivated";
  }
  await db.execute(sql`delete from rec_forms where id = ${id}`);
  return "deleted";
}

/** The open jobs a public form linked to no job offers, by department. */
export async function openJobsForForm(): Promise<{ id: string; title: string; department: string }[]> {
  return rowsOf<{ id: string; title: string; department: string }>(await db.execute(sql`
    select j.id, j.title, d.name as department from rec_jobs j join rec_departments d on d.id = j.department_id
    where j.status = 'open' and d.is_active order by d.name, j.title`));
}
