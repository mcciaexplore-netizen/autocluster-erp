import "server-only";
import { connection } from "next/server";
import { sql } from "drizzle-orm";
import { assertRecruiter } from "./dal";
import { db, rowsOf } from "./db";
import { orgProfile, siteUrl } from "./host-adapter";
import { listJobs } from "./jobs";
import { JOB_TYPE_LABEL, type RecJobStatus, type RecJobType } from "./rec.manifest";
import { jobsScope } from "./scope";

/**
 * Openings: the jobs people can apply for, in two forms. Both are ADDITIONS, not in the App Hub.
 *
 *  - publicOpenings(): for the public feed (/api/public/jobs) and the public page (/website/careers). No sign-in, so it carries ONLY what
 *    the public application page (/apply/<token>) already shows: the title, the department, the kind of job, the description and the
 *    requirements, and the link to apply. Never a count, a candidate, a note, an id, or anything the hub keeps internal. A job is in it only
 *    when its application form works: the job is open, its department is active, and an active form is linked to it (the same test the
 *    public page and the submit action apply, candidates.ts openJob and the apply page). Closed, on hold and draft jobs are never in it.
 *
 *  - listOpeningsWithApplicationCounts(): for staff (the next task shows it inside HR Studio's Recruitment tab). Needs "Use Recruitment"
 *    or "Run Recruitment as HR" (or the ERP Admin), and sees exactly what the hub's jobs list shows that person: HR every job, a department
 *    manager their own departments' jobs. Each opening comes with the number of applications it has received (the hub's jobs list has had
 *    that "Applicants" column all along; this is the same number).
 */

export type PublicOpening = {
  title: string;
  department: string;
  /** "full_time" | "part_time" | "contract" | "internship" */
  employmentType: RecJobType;
  employmentTypeLabel: string;
  description: string;
  requirements: string;
  /** The page to apply on, on this site ("/apply/<token>"). */
  applyPath: string;
  /** The same as an absolute address (APP_URL; a Vercel preview's own address; http://localhost:3000 in local development); just the path when production has no APP_URL. */
  applyUrl: string;
};

/** The open jobs that have a working public application form, newest change first. Reads at request time (never at build). */
export async function publicOpenings(): Promise<PublicOpening[]> {
  await connection();
  const rows = rowsOf<{ title: string; department: string; job_type: RecJobType; description: string | null; requirements: string | null; token: string }>(await db.execute(sql`
    select j.title, d.name as department, j.job_type, j.description, j.requirements,
      (select f.public_token from rec_forms f where f.job_id = j.id and f.is_active order by f.created_at limit 1) as token
    from rec_jobs j join rec_departments d on d.id = j.department_id
    where j.status = 'open' and d.is_active
      and exists (select 1 from rec_forms f where f.job_id = j.id and f.is_active)
    order by j.updated_at desc, j.title limit 200`));
  // siteUrl() refuses to guess in production when APP_URL is missing; a feed must still answer, so the link is then just the path.
  let base = "";
  try { base = siteUrl().replace(/\/+$/, ""); } catch { base = ""; }
  return rows.map((r) => ({
    title: r.title,
    department: r.department,
    employmentType: r.job_type,
    employmentTypeLabel: JOB_TYPE_LABEL[r.job_type],
    description: r.description ?? "",
    requirements: r.requirements ?? "",
    applyPath: `/apply/${r.token}`,
    applyUrl: `${base}/apply/${r.token}`,
  }));
}

/** The organisation's name for the public page: empty when none is set (Settings > Organisation profile). */
export async function publicOrgName(): Promise<string> {
  await connection();
  return (await orgProfile()).name;
}

export type OpeningWithCount = {
  id: string;
  title: string;
  department: string;
  departmentId: string;
  employmentType: RecJobType;
  status: RecJobStatus;
  vacancies: number;
  /** All applications the job has received (the hub's "Applicants" column on the jobs list). */
  applications: number;
  /** "/apply/<token>" of the job's active form, or null when it has none (then it cannot take applications). */
  applyPath: string | null;
};

/**
 * The openings the signed-in person may see, each with the number of applications received. Open jobs by default; `all: true` adds closed,
 * on-hold and draft ones. Throws HttpError 401 (signed out) or 403 (no Recruitment permission, or a "Use Recruitment" holder who manages no
 * department): callers show that message or hide the section.
 */
export async function listOpeningsWithApplicationCounts(opts: { all?: boolean } = {}): Promise<OpeningWithCount[]> {
  const u = await assertRecruiter();
  const jobs = await listJobs({ scope: jobsScope(u), status: opts.all ? undefined : "open" });
  return jobs.map((j) => ({
    id: j.id,
    title: j.title,
    department: j.department,
    departmentId: j.departmentId,
    employmentType: j.jobType,
    status: j.status,
    vacancies: j.vacancies,
    applications: j.applicants,
    applyPath: j.formToken ? `/apply/${j.formToken}` : null,
  }));
}
