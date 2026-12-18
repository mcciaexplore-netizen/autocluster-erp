import "server-only";
import { ApprovalsError } from "./errors";
import { countRateLimitHitsSince, deleteRateLimitHitsBefore, insertRateLimitHit } from "./store/ratelimit";

/**
 * Counts a hit for a person on a named route and refuses once they have made more than `max` in the last `windowSeconds`.
 * The counter is a table, because serverless instances do not share memory.
 */
export async function rateLimit(bucket: string, userId: string, max: number, windowSeconds: number): Promise<void> {
  const since = new Date(Date.now() - windowSeconds * 1000);
  await insertRateLimitHit(bucket, userId);
  const n = await countRateLimitHitsSince(bucket, userId, since);
  if (n > max) throw new ApprovalsError("You are doing that too quickly. Please wait a moment and try again.", 429);
  // Housekeeping: one hit in fifty also clears rows older than an hour.
  if (Math.random() < 0.02) await deleteRateLimitHitsBefore(new Date(Date.now() - 3600 * 1000));
}
