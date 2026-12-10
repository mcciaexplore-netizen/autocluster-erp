import "server-only";
import { getDirectoryUsers } from "./host-adapter";
import { absoluteLink, mailHtml, sendMail } from "./mail";
import { logError } from "./host/log-error";
import { countUnreadNotifications, insertNotification, listRecentNotifications, markNotificationsRead } from "./store/notifications";
import { isNotConnected } from "./store/not-connected";

export type Notice = {
  userId: string;
  requestId?: string | null;
  title: string;
  /** One short line under the title, in the bell and in the email. */
  body?: string;
  /** A path inside the module, for example /approvals/requests/<id>. */
  link?: string;
  /** Also send an email (when SMTP is set up). */
  email?: boolean;
};

/**
 * Tells one person something: a row for the bell, and optionally an email. It never throws: a notification that cannot be saved or
 * sent must not undo the submission or decision that caused it.
 */
export async function notify(n: Notice): Promise<void> {
  try {
    await insertNotification({ userId: n.userId, requestId: n.requestId ?? null, title: n.title, body: n.body ?? null, link: n.link ?? null });
  } catch (e) {
    // No database connected yet: the bell cannot save anything, and that is not worth a log line on every call.
    if (!isNotConnected(e)) logError("[approvals] could not save notification", e);
  }
  if (!n.email) return;
  try {
    const [person] = await getDirectoryUsers([n.userId]);
    if (!person?.email) return;
    await sendMail(person.email, n.title, mailHtml(n.title, n.body ? [n.body] : [], n.link ? { label: "Open the request", href: absoluteLink(n.link) } : undefined));
  } catch (e) {
    logError("[approvals] could not email notification", e);
  }
}

export type BellItem = { id: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: Date };

export async function unreadCount(userId: string): Promise<number> {
  return countUnreadNotifications(userId);
}

export async function recentNotifications(userId: string, limit = 20): Promise<BellItem[]> {
  const rows = await listRecentNotifications(userId, limit);
  return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, link: r.link, read: !!r.readAt, createdAt: r.createdAt }));
}

/** Marks one notification, or all of the person's unread ones, as read. Only their own rows can be touched. */
export async function markRead(userId: string, id?: string): Promise<void> {
  await markNotificationsRead(userId, id);
}
