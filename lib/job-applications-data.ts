/** Settings > Job openings > Applications: job applications from the website's careers form, for HR and Admin only. */
import "server-only";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { files, jobApplications, jobOpenings } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { isApplicationStatus, type ApplicationStatus } from "@/lib/careers/applications";
import { todayInIndia } from "@/lib/tickets";

export async function getJobApplications(filter: { opening?: string; status?: string } = {}) {
  await connection();
  await need(["careers.applications"]);
  const where: SQL[] = [];
  if (filter.opening === "none") where.push(sql`${jobApplications.openingId} is null`);
  else if (filter.opening && /^[0-9a-f-]{36}$/i.test(filter.opening)) where.push(eq(jobApplications.openingId, filter.opening));
  if (isApplicationStatus(filter.status)) where.push(eq(jobApplications.status, filter.status));
  const rows = await db
    .select({ a: jobApplications, openingTitle: jobOpenings.title, cvName: files.fileName })
    .from(jobApplications)
    .leftJoin(jobOpenings, eq(jobOpenings.id, jobApplications.openingId))
    .leftJoin(files, eq(files.id, jobApplications.cvFileId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(jobApplications.createdAt))
    .limit(500);
  const openings = (
    await db.execute<{ id: string | null; title: string | null; total: number; fresh: number }>(sql`
      select a.opening_id as id, o.title, count(*)::int as total, count(*) filter (where a.status = 'NEW')::int as fresh
      from job_applications a left join job_openings o on o.id = a.opening_id
      group by a.opening_id, o.title order by o.title nulls last`)
  ).rows;
  return {
    openings: openings.map((o) => ({ id: o.id ?? "none", title: o.title ?? "Not matched to an opening", total: o.total, fresh: o.fresh })),
    applications: rows.map(({ a, openingTitle, cvName }) => ({
      id: a.id,
      applicationNo: a.applicationNo,
      name: a.name,
      email: a.email,
      phone: a.phone,
      collegeOrCompany: a.collegeOrCompany,
      applicantType: a.applicantType,
      qualification: a.qualification,
      message: a.message,
      position: openingTitle ?? a.position,
      cv: a.cvFileId ? { href: `/api/files/${a.cvFileId}`, name: cvName ?? "CV" } : null,
      status: a.status as ApplicationStatus,
      statusChangedBy: a.statusChangedBy,
      appliedOn: todayInIndia(a.createdAt),
      movedFrom: a.movedFrom,
    })),
  };
}
export type JobApplications = Awaited<ReturnType<typeof getJobApplications>>;
export type JobApplicationRow = JobApplications["applications"][number];

/** For the Job openings page: applications in all, and how many are still New. */
export async function applicationCounts() {
  const [r] = (await db.execute<{ total: number; fresh: number }>(sql`select count(*)::int as total, count(*) filter (where status = 'NEW')::int as fresh from job_applications`)).rows;
  return { total: r?.total ?? 0, fresh: r?.fresh ?? 0 };
}
