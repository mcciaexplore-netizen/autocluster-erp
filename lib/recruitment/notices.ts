import "server-only";
import { sql } from "drizzle-orm";
import { db, rowsOf } from "./db";
import { UUID_RE } from "./dal";

/**
 * The bell's list (ERP addition: the App Hub's bell was the hub's own page). One person's own notices from hr_notifications (the table the
 * HR modules share, see drizzle/recruitment/0001_recruitment.sql), newest first; only their own rows can be read or marked. Written as plain
 * SQL so this module does not need the table's definition from another module.
 */

export type Notice = { id: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: Date };

export async function listNotices(userId: string, limit = 50): Promise<Notice[]> {
  const res = await db.execute(sql`
    select id, title, body, link, read_at, created_at from hr_notifications where user_id = ${userId} order by created_at desc limit ${limit}`);
  return rowsOf<{ id: string; title: string; body: string | null; link: string | null; read_at: Date | null; created_at: Date }>(res).map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    link: r.link,
    read: !!r.read_at,
    createdAt: new Date(r.created_at),
  }));
}

/** Marks one notice, or all of the person's unread ones, as read. Only their own rows can be touched. */
export async function markNoticesRead(userId: string, id?: string): Promise<void> {
  if (id !== undefined && !UUID_RE.test(id)) return;
  await db.execute(sql`
    update hr_notifications set read_at = now() where user_id = ${userId} and read_at is null ${id ? sql`and id = ${id}` : sql``}`);
}
