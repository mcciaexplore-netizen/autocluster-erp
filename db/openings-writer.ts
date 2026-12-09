/**
 * Job openings: add and change, publish (on the website's /careers), retire (off the website, kept).
 * Nothing is ever deleted, so an application that named a role still makes sense later.
 */
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { jobOpenings } from "./schema";

export const OPENING_STATUSES = ["DRAFT", "PUBLISHED", "RETIRED"] as const;
export type OpeningStatus = (typeof OPENING_STATUSES)[number];

const text = (max: number, msg: string) => z.string().trim().max(max, msg);

export const openingSchema = z.object({
  id: z.string().uuid().nullable(),
  title: text(120, "Keep the job title under 120 characters.").min(3, "Enter the job title."),
  qualification: text(200, "Keep the qualification under 200 characters."),
  experience: text(200, "Keep the experience under 200 characters."),
  summary: text(1500, "Keep the summary under 1,500 characters.").min(10, "Write a line or two about the work."),
  vacancies: z.number().int().min(1, "Posts: 1 or more, or leave it empty.").max(500, "Posts: up to 500.").nullable(),
  publish: z.boolean(),
});
export type OpeningInput = z.input<typeof openingSchema>;

/** Adds or changes an opening. A new one is a draft unless "publish" is ticked. */
export async function saveOpening(db: DB, input: OpeningInput, by: string, now = new Date()) {
  const parsed = openingSchema.safeParse(input);
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Some details need a second look.");
  const d = parsed.data;
  const fields = { title: d.title, qualification: d.qualification, experience: d.experience, summary: d.summary, vacancies: d.vacancies, updatedBy: by, updatedAt: now };
  if (d.id) {
    const [old] = await db.select().from(jobOpenings).where(eq(jobOpenings.id, d.id));
    if (!old) throw new UserFacingError("That opening could not be found.");
    const publish = d.publish && old.status !== "PUBLISHED" ? { status: "PUBLISHED", publishedAt: now, retiredAt: null } : {};
    const [row] = await db.update(jobOpenings).set({ ...fields, ...publish }).where(eq(jobOpenings.id, d.id)).returning();
    return { row, created: false };
  }
  const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${jobOpenings.sortOrder}), 0)::int` }).from(jobOpenings);
  const [row] = await db
    .insert(jobOpenings)
    .values({ ...fields, status: d.publish ? "PUBLISHED" : "DRAFT", publishedAt: d.publish ? now : null, sortOrder: n + 1, createdAt: now })
    .returning();
  return { row, created: true };
}

/** Publish, take off the website (back to draft), or retire. */
export async function setOpeningStatus(db: DB, id: string, status: OpeningStatus, by: string, now = new Date()) {
  if (!OPENING_STATUSES.includes(status)) throw new UserFacingError("Choose what to do with this opening.");
  const [old] = await db.select().from(jobOpenings).where(eq(jobOpenings.id, id));
  if (!old) throw new UserFacingError("That opening could not be found.");
  if (old.status === status) return old;
  const [row] = await db
    .update(jobOpenings)
    .set({
      status,
      publishedAt: status === "PUBLISHED" ? now : old.publishedAt,
      retiredAt: status === "RETIRED" ? now : null,
      updatedBy: by,
      updatedAt: now,
    })
    .where(eq(jobOpenings.id, id))
    .returning();
  return row;
}

/** Published openings, in the order staff set (for the website). */
export async function publishedOpenings(db: DB | Tx) {
  const rows = await db.select().from(jobOpenings).where(eq(jobOpenings.status, "PUBLISHED")).orderBy(asc(jobOpenings.sortOrder), asc(jobOpenings.title));
  return rows.map((o) => ({
    id: o.id,
    title: o.title,
    qualification: o.qualification,
    experience: o.experience,
    summary: o.summary,
    vacancies: o.vacancies,
    publishedAt: o.publishedAt?.toISOString() ?? null,
  }));
}
