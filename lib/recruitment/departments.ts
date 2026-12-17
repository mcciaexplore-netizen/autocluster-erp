import "server-only";
import { sql } from "drizzle-orm";
import { db, rowsOf } from "./db";
import { RecError } from "./dal";
import { peopleByIds } from "./host-adapter";

export type Department = { id: string; name: string; description: string | null; headUserId: string | null; headName: string | null; isActive: boolean };

export async function listDepartments(opts: { activeOnly?: boolean; ids?: string[] } = {}): Promise<Department[]> {
  if (opts.ids && !opts.ids.length) return [];
  const rows = rowsOf<Record<string, unknown>>(await db.execute(sql`
    select id, name, description, head_user_id, is_active from rec_departments
    where ${opts.activeOnly ? sql`is_active` : sql`true`} ${opts.ids ? sql`and id in (${sql.join(opts.ids.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}
    order by name`));
  const heads = await peopleByIds(rows.map((r) => r.head_user_id as string | null));
  return rows.map((r) => ({
    id: String(r.id), name: String(r.name), description: (r.description as string) ?? null, headUserId: (r.head_user_id as string) ?? null,
    headName: r.head_user_id ? (heads.get(String(r.head_user_id))?.name ?? null) : null, isActive: !!r.is_active,
  }));
}

export async function saveDepartment(id: string | null, v: { name: string; description: string | null; headUserId: string | null }): Promise<string> {
  const [clash] = rowsOf<{ id: string }>(await db.execute(sql`select id from rec_departments where lower(name) = lower(${v.name}) and id is distinct from ${id}::uuid`));
  if (clash) throw new RecError("A department with that name already exists.");
  if (id) {
    await db.execute(sql`update rec_departments set name = ${v.name}, description = ${v.description}, head_user_id = ${v.headUserId}, updated_at = now() where id = ${id}`);
    return id;
  }
  const [r] = rowsOf<{ id: string }>(await db.execute(sql`insert into rec_departments (name, description, head_user_id) values (${v.name}, ${v.description}, ${v.headUserId}) returning id`));
  return r.id;
}

export async function setDepartmentActive(id: string, active: boolean): Promise<void> {
  await db.execute(sql`update rec_departments set is_active = ${active}, updated_at = now() where id = ${id}`);
}

/** Deletes a department that has no jobs (its managers go with it). One with jobs is deactivated instead, so their records stay. */
export async function deleteDepartment(id: string): Promise<"deleted" | "deactivated"> {
  const [x] = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from rec_jobs where department_id = ${id}`));
  if (x.n > 0) {
    await setDepartmentActive(id, false);
    return "deactivated";
  }
  await db.execute(sql`delete from rec_departments where id = ${id}`);
  return "deleted";
}

/** A department manager: one person for one department (someone managing two departments has two rows). */
export type Recruiter = { id: string; userId: string; name: string; email: string; departmentId: string; departmentName: string };

export async function listRecruiters(): Promise<Recruiter[]> {
  return rowsOf<Record<string, unknown>>(await db.execute(sql`
    select a.id, a.user_id, u.full_name as name, coalesce(u.email, '') as email, a.department_id, d.name as department_name
    from rec_dept_admins a join app_users u on u.id = a.user_id join rec_departments d on d.id = a.department_id
    order by d.name, u.full_name`)).map((r) => ({
    id: String(r.id), userId: String(r.user_id), name: String(r.name), email: String(r.email), departmentId: String(r.department_id), departmentName: String(r.department_name),
  }));
}

/** Makes someone a department's manager. Already so: nothing changes. */
export async function addRecruiter(userId: string, departmentId: string, by: string): Promise<void> {
  await db.execute(sql`insert into rec_dept_admins (user_id, department_id, created_by_id) values (${userId}, ${departmentId}, ${by}) on conflict do nothing`);
}

export async function removeRecruiter(id: string): Promise<void> {
  await db.execute(sql`delete from rec_dept_admins where id = ${id}`);
}
