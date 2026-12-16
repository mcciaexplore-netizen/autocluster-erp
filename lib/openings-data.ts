/** Settings > Job openings: every opening (drafts, published, retired), and (for HR and Admin) how many job applications came in. */
import "server-only";
import { asc, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { jobOpenings } from "@/db/schema";
import { need } from "@/lib/auth/guard";
import { can } from "@/lib/auth/can";
import { applicationCounts } from "@/lib/job-applications-data";

export async function getOpenings() {
  await connection();
  const me = await need(["openings.manage"]);
  const rows = await db.select().from(jobOpenings).orderBy(sql`case ${jobOpenings.status} when 'PUBLISHED' then 0 when 'DRAFT' then 1 else 2 end`, asc(jobOpenings.sortOrder), asc(jobOpenings.title));
  // Job applications (the website's careers form) are for HR and Admin only: nobody else even sees the count.
  return {
    applications: can(me, "careers.applications") ? await applicationCounts() : null,
    openings: rows.map((o) => ({
      id: o.id,
      title: o.title,
      qualification: o.qualification,
      experience: o.experience,
      summary: o.summary,
      vacancies: o.vacancies,
      status: o.status as "DRAFT" | "PUBLISHED" | "RETIRED",
      publishedAt: o.publishedAt?.toISOString() ?? null,
      retiredAt: o.retiredAt?.toISOString() ?? null,
      updatedBy: o.updatedBy,
      updatedAt: o.updatedAt.toISOString(),
    })),
  };
}
export type Openings = Awaited<ReturnType<typeof getOpenings>>;
export type OpeningRow = Openings["openings"][number];
