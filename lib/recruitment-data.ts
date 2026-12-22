/**
 * HR > Recruitment (Issue #92): the one list of job openings, and the applicant pipeline. The same rows the website uses: the
 * /careers page shows the openings with "Show on website" on (job_openings PUBLISHED), and its careers form adds applications under
 * Applied (job_applications NEW). For HR and Admin only (careers.applications): applicants' personal details and CVs are not for sales.
 */
import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { departments, files, jobApplications, jobOpenings } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { isApplicationStatus, type ApplicationStatus } from "@/lib/careers/applications";
import { todayInIndia } from "@/lib/tickets";

export async function getRecruitment() {
  await connection();
  await need(["careers.applications"]);
  const [openingRows, appRows, deptRows] = await Promise.all([
    db
      .select()
      .from(jobOpenings)
      .orderBy(sql`case ${jobOpenings.status} when 'PUBLISHED' then 0 when 'DRAFT' then 1 else 2 end`, asc(jobOpenings.sortOrder), asc(jobOpenings.title)),
    db
      .select({ a: jobApplications, cvName: files.fileName })
      .from(jobApplications)
      .leftJoin(files, eq(files.id, jobApplications.cvFileId))
      .orderBy(desc(jobApplications.createdAt))
      .limit(1000),
    db.select({ name: departments.name, isActive: departments.isActive }).from(departments).orderBy(asc(departments.sortOrder)),
  ]);
  const titles = new Map(openingRows.map((o) => [o.id, o.title]));
  const applications = appRows.map(({ a, cvName }) => ({
    id: a.id,
    applicationNo: a.applicationNo,
    openingId: a.openingId,
    // The opening's title as it is now; the role the applicant typed when no opening matched.
    position: (a.openingId ? titles.get(a.openingId) : null) ?? a.position,
    name: a.name,
    email: a.email,
    phone: a.phone,
    collegeOrCompany: a.collegeOrCompany,
    applicantType: a.applicantType,
    qualification: a.qualification,
    message: a.message,
    cv: a.cvFileId ? { href: `/api/files/${a.cvFileId}`, name: cvName ?? "CV" } : null,
    // An unknown stored value (none today) shows under Applied rather than vanishing from the board.
    stage: (isApplicationStatus(a.status) ? a.status : "NEW") as ApplicationStatus,
    statusChangedBy: a.statusChangedBy,
    appliedOn: todayInIndia(a.createdAt),
    fromWebsite: !!a.consentAt,
    cameFrom: a.cameFrom,
    movedFrom: a.movedFrom,
  }));
  const counts = new Map<string, { total: number; applied: number }>();
  for (const a of applications) {
    if (!a.openingId) continue;
    const c = counts.get(a.openingId) ?? { total: 0, applied: 0 };
    c.total += 1;
    if (a.stage === "NEW") c.applied += 1;
    counts.set(a.openingId, c);
  }
  const used = openingRows.map((o) => o.department).filter(Boolean);
  const deptNames = [...new Set([...deptRows.filter((d) => d.isActive).map((d) => d.name), ...used])];
  return {
    departments: deptNames,
    openings: openingRows.map((o) => ({
      id: o.id,
      title: o.title,
      department: o.department,
      location: o.location,
      employmentType: o.employmentType,
      qualification: o.qualification,
      experience: o.experience,
      summary: o.summary,
      vacancies: o.vacancies,
      status: o.status as "DRAFT" | "PUBLISHED" | "RETIRED",
      publishedAt: o.publishedAt?.toISOString() ?? null,
      retiredAt: o.retiredAt?.toISOString() ?? null,
      updatedBy: o.updatedBy,
      applicants: counts.get(o.id) ?? { total: 0, applied: 0 },
    })),
    applications,
  };
}
export type Recruitment = Awaited<ReturnType<typeof getRecruitment>>;
export type RecruitmentOpening = Recruitment["openings"][number];
export type RecruitmentApplication = Recruitment["applications"][number];

/** For HR Studio's Overview card "Open positions": openings that are open (on the website or not). */
export async function openPositionsCount() {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(jobOpenings).where(sql`${jobOpenings.status} <> 'RETIRED'`);
  return r?.n ?? 0;
}
