/**
 * Who hears about a machine, and the notice itself (the bell table Attendance keeps, like the certificate-expiry notice of Issue #25): the
 * head and the assistant managers of the machine's department, and the Purchase / Store / Maintenance department (PSM). One notice per
 * person and key, so a job that runs every 15 minutes never repeats one. Kept free of Next.js imports.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { hrNotifications } from "./schema-attendance";

/** The department of Purchase, Store and Maintenance (lib/org/departments.ts). */
export const PSM_DEPT = "PSM";
export const MNT_NOTICE_KIND = "maintenance";

/** The people for a machine's department, each once. */
export async function recipientsFor(db: DB | Tx, deptCode: string | null): Promise<string[]> {
  const dir = await loadDirectory(db);
  const of = (code: string | null, all: boolean) => (code ? [...(dir.heads.get(code) ?? []), ...(dir.assistants.get(code) ?? []), ...(all ? (dir.members.get(code) ?? []) : [])] : []);
  return [...new Set([...of(deptCode, false), ...of(PSM_DEPT, true)])];
}

/**
 * Who hears that a machine is due for calibration (Pratik's answer 3 for Module 9): the head and the Assistant Managers of the machine's own
 * department. Only when the department has neither (nobody is named yet) do the Purchase / Store / Maintenance people hear it, so the notice
 * is never lost.
 */
export async function calibrationRecipientsFor(db: DB | Tx, deptCode: string | null): Promise<string[]> {
  const dir = await loadDirectory(db);
  const own = deptCode ? [...new Set([...(dir.heads.get(deptCode) ?? []), ...(dir.assistants.get(deptCode) ?? [])])] : [];
  if (own.length) return own;
  return [...new Set([...(dir.heads.get(PSM_DEPT) ?? []), ...(dir.assistants.get(PSM_DEPT) ?? []), ...(dir.members.get(PSM_DEPT) ?? [])])];
}

export interface MntNotice {
  title: string;
  body?: string;
  link: string;
  /** The same event is one notice per person: include the day for a daily reminder. */
  key: string;
}

/** Sends the notice to each person who has not had it yet (one per person and key). Gives back how many people it was new for. */
export async function noticeTo(db: DB | Tx, userIds: string[], n: MntNotice): Promise<number> {
  const people = [...new Set(userIds)];
  if (!people.length) return 0;
  const had = await db
    .select({ userId: hrNotifications.userId })
    .from(hrNotifications)
    .where(and(eq(hrNotifications.dedupeKey, `${MNT_NOTICE_KIND}:${n.key}`), inArray(hrNotifications.userId, people)));
  const have = new Set(had.map((h) => h.userId));
  const list: NoticeInput[] = people.filter((userId) => !have.has(userId)).map((userId) => ({ userId, title: n.title, body: n.body, link: n.link, key: n.key }));
  await sendNotices(db, MNT_NOTICE_KIND, list);
  return list.length;
}
