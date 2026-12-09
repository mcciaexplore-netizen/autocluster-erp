/** Settings > Job openings: every opening (drafts, published, retired), and how many applications came in for careers. */
import "server-only";
import { asc, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { jobOpenings } from "@/db/schema";
import { need } from "@/lib/auth/guard";

export async function getOpenings() {
  await connection();
  await need(["openings.manage"]);
  const rows = await db.select().from(jobOpenings).orderBy(sql`case ${jobOpenings.status} when 'PUBLISHED' then 0 when 'DRAFT' then 1 else 2 end`, asc(jobOpenings.sortOrder), asc(jobOpenings.title));
  // Applications are careers enquiries in the CRM (the website's careers form).
  const [apps] = (await db.execute<{ total: number; recent: number }>(sql`select count(*)::int as total, count(*) filter (where created_at > now() - interval '30 days')::int as recent from leads where website_topic = 'careers'`)).rows;
  return {
    applications: { total: apps?.total ?? 0, last30Days: apps?.recent ?? 0 },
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
