/**
 * How long a request has been sent back, and whether the submitter's "correct and resubmit" link is
 * still alive. Pure: `now` is always passed in. The "stale" threshold is the organisation's
 * `staleAfterDays` setting (lib/payadv/org-settings.ts), 7 by default as in the original.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_SENT_BACK_STALE_AFTER_DAYS = 7;

export function isEditTokenExpired(editTokenExpiresAt: Date | null, now: Date): boolean {
  return !editTokenExpiresAt || editTokenExpiresAt.getTime() <= now.getTime();
}

export interface SentBackStatus {
  daysAgo: number;
  label: string;
  isStale: boolean;
  isExpired: boolean;
}

export function sentBackStatus(
  sentBackAt: Date | null,
  editTokenExpiresAt: Date | null,
  now: Date,
  staleAfterDays: number = DEFAULT_SENT_BACK_STALE_AFTER_DAYS,
): SentBackStatus | null {
  if (!sentBackAt) return null;
  const daysAgo = Math.max(0, Math.floor((now.getTime() - sentBackAt.getTime()) / DAY_MS));
  return {
    daysAgo,
    label: `Sent back ${daysAgo} ${daysAgo === 1 ? "day" : "days"} ago`,
    isStale: daysAgo > staleAfterDays,
    isExpired: isEditTokenExpired(editTokenExpiresAt, now),
  };
}
