/**
 * Rate limits for the website API, counted in the database so every server copy shares them.
 * Fixed 10-minute windows; old windows are removed by the nightly clean-up.
 */
import { sql } from "drizzle-orm";
import type { DB } from "@/db";
import { apiRateHits } from "@/db/schema";

export const WINDOW_MS = 10 * 60 * 1000;

/** Requests per 10 minutes, per visitor connection, for each kind of call (mirrors the website's own limits). */
export const PER_VISITOR = {
  read: 120,
  enquiry: 5,
  gst: 20,
  upload: 10,
  /** The later parts of attached files (a 25 MB file is 10 parts of 2.5 MB). */
  uploadPart: 100,
  booking: 8,
  payment: 10,
} as const;
export type LimitKind = keyof typeof PER_VISITOR;

/** All calls from the website's key together, per 10 minutes. */
export const PER_KEY = 3000;

/** Counts one hit; returns the count in this window (so the caller can compare with its limit). */
export async function countHit(db: DB, bucket: string, now: Date): Promise<number> {
  const windowStart = new Date(Math.floor(now.getTime() / WINDOW_MS) * WINDOW_MS);
  const [row] = await db
    .insert(apiRateHits)
    .values({ bucket, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [apiRateHits.bucket, apiRateHits.windowStart], set: { count: sql`${apiRateHits.count} + 1` } })
    .returning({ count: apiRateHits.count });
  return row.count;
}

/** Seconds until the current window ends (for Retry-After). */
export const secondsLeft = (now: Date) => Math.ceil((WINDOW_MS - (now.getTime() % WINDOW_MS)) / 1000);
