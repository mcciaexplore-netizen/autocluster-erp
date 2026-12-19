import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "./db";
import { hrNotifications } from "@/db/schema-attendance";
import { isUuid } from "./att.manifest";

/**
 * The bell's list (ERP addition: the App Hub's bell was the hub's own page). One person's own notices from hr_notifications, newest first;
 * only their own rows can be read or marked.
 */

export type Notice = { id: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: Date };

export async function listNotices(userId: string, limit = 50): Promise<Notice[]> {
  const rows = await db.select().from(hrNotifications).where(eq(hrNotifications.userId, userId)).orderBy(desc(hrNotifications.createdAt)).limit(limit);
  return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, link: r.link, read: !!r.readAt, createdAt: r.createdAt }));
}

/** Marks one notice, or all of the person's unread ones, as read. Only their own rows can be touched. */
export async function markNoticesRead(userId: string, id?: string): Promise<void> {
  if (id !== undefined && !isUuid(id)) return;
  const own = and(eq(hrNotifications.userId, userId), isNull(hrNotifications.readAt), id ? eq(hrNotifications.id, id) : undefined);
  await db.update(hrNotifications).set({ readAt: new Date() }).where(own);
}
