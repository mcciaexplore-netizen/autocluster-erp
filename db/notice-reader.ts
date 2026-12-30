/**
 * The bell on every page (Issue #125): one person's own notices, newest first. The Approval System keeps its notices in its own table
 * (apr_notifications); they are read, counted and marked here together with the rest, so there is one bell. Only their own rows can be read, counted or marked. The table is the
 * one the Attendance module brought (hr_notifications); every module writes to it through db/notice-writer.ts.
 */
import { and, count, desc, eq, isNull } from "drizzle-orm";
import type { DB } from "./client";
import { aprNotifications } from "./schema-approvals";
import { hrNotifications } from "./schema-attendance";

export type Notice = { id: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: Date };

export async function listNotices(db: DB, userId: string, limit = 50): Promise<Notice[]> {
  const [own, approvals] = await Promise.all([
    db.select().from(hrNotifications).where(eq(hrNotifications.userId, userId)).orderBy(desc(hrNotifications.createdAt)).limit(limit),
    db.select().from(aprNotifications).where(eq(aprNotifications.userId, userId)).orderBy(desc(aprNotifications.createdAt)).limit(limit),
  ]);
  const rows = [...own, ...approvals].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit);
  return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, link: r.link, read: !!r.readAt, createdAt: r.createdAt }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Marks one notice, or all of the person's unread ones, as read. */
export async function markNoticesRead(db: DB, userId: string, id?: string): Promise<void> {
  if (id !== undefined && !UUID.test(id)) return;
  for (const t of [hrNotifications, aprNotifications]) await db.update(t).set({ readAt: new Date() }).where(and(eq(t.userId, userId), isNull(t.readAt), id ? eq(t.id, id) : undefined));
}

/** How many unread notices the person has. Never throws: the bell must not take a page down. */
export async function unreadNotices(db: DB, userId: string): Promise<number> {
  try {
    const each = await Promise.all([hrNotifications, aprNotifications].map((t) => db.select({ n: count() }).from(t).where(and(eq(t.userId, userId), isNull(t.readAt)))));
    return each.reduce((sum, [r]) => sum + (r?.n ?? 0), 0);
  } catch (e) {
    console.error("could not count notices", e instanceof Error ? e.message.split("\n")[0] : "");
    return 0;
  }
}
