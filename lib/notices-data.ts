/** The notices page: only the signed-in person's own notices, whatever modules they may open (Issue #125). */
import "server-only";
import { forbidden } from "next/navigation";
import type { NoticeRow } from "@/components/notices/notice-list";
import { db } from "@/db";
import { listNotices } from "@/db/notice-reader";
import { need } from "@/lib/auth/guard";
import { switchedOffModules } from "@/lib/module-switches";
import { noticeTarget } from "@/lib/notices";

export async function getMyNotices(): Promise<NoticeRow[]> {
  const me = await need();
  if (me.floor) forbidden(); // a PIN session on a shared shop-floor device shows Today's work only
  const [rows, off] = await Promise.all([listNotices(db, me.id), switchedOffModules()]);
  return rows.map((n) => ({ id: n.id, title: n.title, body: n.body, read: n.read, at: n.createdAt.toISOString(), ...noticeTarget(n.link, off) }));
}
