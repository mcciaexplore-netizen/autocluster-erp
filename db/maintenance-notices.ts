/**
 * Who hears about a machine, and the notice itself (the bell table Attendance keeps, like the certificate-expiry notice of Issue #25): the
 * head and the assistant managers of the machine's department, and the Purchase / Store / Maintenance department (PSM). One notice per
 * person and key, so a job that runs every 15 minutes never repeats one. Kept free of Next.js imports.
 */
import type { DB, Tx } from "./client";
import { sendNotices, type NoticeInput } from "./notice-writer";
import { loadDirectory } from "./org-writer";

/** The department of Purchase, Store and Maintenance (lib/org/departments.ts). */
export const PSM_DEPT = "PSM";
export const MNT_NOTICE_KIND = "maintenance";

/** The people for a machine's department, each once. */
export async function recipientsFor(db: DB | Tx, deptCode: string | null): Promise<string[]> {
  const dir = await loadDirectory(db);
  const of = (code: string | null, all: boolean) => (code ? [...(dir.heads.get(code) ?? []), ...(dir.assistants.get(code) ?? []), ...(all ? (dir.members.get(code) ?? []) : [])] : []);
  return [...new Set([...of(deptCode, false), ...of(PSM_DEPT, true)])];
}

export interface MntNotice {
  title: string;
  body?: string;
  link: string;
  /** The same event is one notice per person: include the day for a daily reminder. */
  key: string;
}

export async function noticeTo(db: DB | Tx, userIds: string[], n: MntNotice): Promise<number> {
  const list: NoticeInput[] = userIds.map((userId) => ({ userId, title: n.title, body: n.body, link: n.link, key: n.key }));
  await sendNotices(db, MNT_NOTICE_KIND, list);
  return list.length;
}
