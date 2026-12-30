/**
 * The bell on every page (Issue #125): one person's own notices, newest first. Only their own rows can be read, counted or marked. The table is the
 * one the Attendance module brought (hr_notifications); every module writes to it through db/notice-writer.ts.
 */
import { and, count, desc, eq, isNull } from "drizzle-orm";
import type { DB } from "./client";
import { hrNotifications } from "./schema-attendance";

export type Notice = { id: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: Date };

export async function listNotices(db: DB, userId: string, limit = 50): Promise<Notice[]> {
  const rows = await db.select().from(hrNotifications).where(eq(hrNotifications.userId, userId)).orderBy(desc(hrNotifications.createdAt)).limit(limit);
  return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, link: r.link, read: !!r.readAt, createdAt: r.createdAt }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Marks one notice, or all of the person's unread ones, as read. */
export async function markNoticesRead(db: DB, userId: string, id?: string): Promise<void> {
  if (id !== undefined && !UUID.test(id)) return;
  await db.update(hrNotifications).set({ readAt: new Date() }).where(and(eq(hrNotifications.userId, userId), isNull(hrNotifications.readAt), id ? eq(hrNotifications.id, id) : undefined));
}

/** How many unread notices the person has. Never throws: the bell must not take a page down. */
export async function unreadNotices(db: DB, userId: string): Promise<number> {
  try {
    const [r] = await db.select({ n: count() }).from(hrNotifications).where(and(eq(hrNotifications.userId, userId), isNull(hrNotifications.readAt)));
    return r?.n ?? 0;
  } catch (e) {
    console.error("could not count notices", e instanceof Error ? e.message.split("\n")[0] : "");
    return 0;
  }
}
