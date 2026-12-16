/**
 * Venues > Holidays: adds a holiday with its type, and changes the type of one. Removing one is the Planning
 * writer's deleteHoliday (the list is shared). Works on any database handle (the app, scripts and tests).
 */
import { eq } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { holidays } from "./schema";
import { UserFacingError } from "./quote-writer";
import { holidaySchema, type HolidayInput, type HolidayKind } from "@/lib/venues/holidays";

export async function addVenueHoliday(db: DB | Tx, input: HolidayInput) {
  const parsed = holidaySchema.safeParse(input);
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Some details need a second look.");
  const { date, name, kind } = parsed.data;
  const [same] = await db.select().from(holidays).where(eq(holidays.date, date));
  if (same) throw new UserFacingError(`${same.name} is already on that date.`);
  const [h] = await db.insert(holidays).values({ date, name, kind }).returning();
  return h;
}

export async function setHolidayKind(db: DB | Tx, id: number, kind: HolidayKind) {
  const [h] = await db.update(holidays).set({ kind }).where(eq(holidays.id, id)).returning();
  if (!h) throw new UserFacingError("That holiday could not be found. Please reload the page.");
  return h;
}
