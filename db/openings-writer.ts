/**
 * Job openings: HR > Recruitment's one list (Issue #92). Add and change; "Show on website" on (PUBLISHED, on the website's /careers)
 * or off (DRAFT); close (RETIRED: off the website, kept) and reopen. Nothing is ever deleted, so an application that named a role
 * still makes sense later.
 */
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { jobOpenings } from "./schema";

export const OPENING_STATUSES = ["DRAFT", "PUBLISHED", "RETIRED"] as const;
export type OpeningStatus = (typeof OPENING_STATUSES)[number];

/** Recruitment's employment types (HR Studio's own list). Empty when not stated (the openings that came before Recruitment). */
export const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Remote"] as const;

const text = (max: number, msg: string) => z.string().trim().max(max, msg);

export const openingSchema = z.object({
  id: z.string().uuid().nullable(),
  title: text(120, "Keep the job title under 120 characters.").min(3, "Enter the job title."),
  qualification: text(200, "Keep the qualification under 200 characters."),
  experience: text(200, "Keep the experience under 200 characters."),
  summary: text(1500, "Keep the summary under 1,500 characters.").min(10, "Write a line or two about the work."),
  vacancies: z.number().int().min(1, "Posts: 1 or more, or leave it empty.").max(500, "Posts: up to 500.").nullable(),
  department: text(80, "Keep the department under 80 characters.").default(""),
  location: text(120, "Keep the location under 120 characters.").default(""),
  employmentType: z.union([z.enum(EMPLOYMENT_TYPES), z.literal("")], { message: "Choose Full-time, Part-time, Contract or Remote." }).default(""),
  /** "Show on website". On a change: true shows it (a closed opening is reopened), false takes it off; left out, it stays as it is. */
  publish: z.boolean().optional(),
});
export type OpeningInput = z.input<typeof openingSchema>;

/** Adds or changes an opening. A new one is a draft unless "publish" is ticked. */
export async function saveOpening(db: DB, input: OpeningInput, by: string, now = new Date()) {
  const parsed = openingSchema.safeParse(input);
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Some details need a second look.");
  const d = parsed.data;
  const fields = {
    title: d.title,
    qualification: d.qualification,
    experience: d.experience,
    summary: d.summary,
    vacancies: d.vacancies,
    department: d.department,
    location: d.location,
    employmentType: d.employmentType,
    updatedBy: by,
    updatedAt: now,
  };
  if (d.id) {
    const [old] = await db.select().from(jobOpenings).where(eq(jobOpenings.id, d.id));
    if (!old) throw new UserFacingError("That opening could not be found.");
    const publish =
      d.publish === true && old.status !== "PUBLISHED"
        ? { status: "PUBLISHED", publishedAt: now, retiredAt: null }
        : d.publish === false && old.status === "PUBLISHED"
          ? { status: "DRAFT" }
          : {};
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
  // Only the columns the website gets, named: the feed keeps working on a database where Recruitment's new columns are not added yet.
  const rows = await db
    .select({
      id: jobOpenings.id,
      title: jobOpenings.title,
      qualification: jobOpenings.qualification,
      experience: jobOpenings.experience,
      summary: jobOpenings.summary,
      vacancies: jobOpenings.vacancies,
      publishedAt: jobOpenings.publishedAt,
    })
    .from(jobOpenings)
    .where(eq(jobOpenings.status, "PUBLISHED"))
    .orderBy(asc(jobOpenings.sortOrder), asc(jobOpenings.title));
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
