/**
 * Short notices to people (the bell table the Attendance module already keeps, hr_notifications): a request waiting for them, a
 * form to look at, a reminder. Kept free of Next.js imports. A notice never undoes what caused it, so a failure is swallowed.
 */
import type { DB, Tx } from "./client";
import { hrNotifications } from "./schema-attendance";

export interface NoticeInput {
  userId: string;
  title: string;
  body?: string;
  /** A page of this site. */
  link?: string;
  /** The same event is one notice per person. */
  key: string;
}

/** Stores the notices; gives how many were actually stored (one that was already there, or that could not be saved, is not counted). */
export async function sendNotices(db: DB | Tx, kind: string, notices: NoticeInput[]): Promise<number> {
  if (!notices.length) return 0;
  try {
    const stored = await db
      .insert(hrNotifications)
      .values(notices.map((n) => ({ userId: n.userId, kind, title: n.title.slice(0, 200), body: n.body?.slice(0, 500) ?? null, link: n.link ?? null, dedupeKey: `${kind}:${n.key}` })))
      .onConflictDoNothing()
      .returning({ id: hrNotifications.id });
    return stored.length;
  } catch {
    // the page the notice points at still has the work
    return 0;
  }
}
