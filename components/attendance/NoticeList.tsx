"use client";

import { useRouter } from "next/navigation";
import { BellOff, CheckCheck } from "lucide-react";
import { markNoticesReadAction } from "@/lib/attendance/actions/staff";
import { Card, Empty } from "./ui";
import { useAct } from "./use-act";

export type NoticeRow = { id: string; title: string; body: string | null; link: string | null; read: boolean; at: string };

/** The bell's list: the person's notices, newest first. Opening one marks it read and goes to its page; "Mark all read" clears the count. */
export function NoticeList({ notices }: { notices: NoticeRow[] }) {
  const router = useRouter();
  const { act, pending } = useAct();
  const unread = notices.filter((n) => !n.read).length;
  if (!notices.length) return <Empty title="No notifications yet">Reminders, decisions on your requests and requests waiting for you appear here.</Empty>;
  return (
    <Card
      title="Notifications"
      subtitle={unread ? `${unread} unread` : "All read"}
      icon={BellOff}
      iconTone="grey"
      actions={
        unread > 0 ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => void act(() => markNoticesReadAction(), { quiet: true })}>
            <CheckCheck size={15} aria-hidden /> Mark all read
          </button>
        ) : undefined
      }
      pad={false}
    >
      <ul className="divide-y divide-[var(--att-line)]">
        {notices.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="flex w-full items-start gap-3 px-6 py-3 text-left hover:bg-[var(--att-hover)]"
              onClick={async () => {
                if (!n.read) await act(() => markNoticesReadAction(n.id), { quiet: true, noRefresh: true });
                if (n.link) router.push(n.link);
                else router.refresh();
              }}
            >
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-[var(--att-primary)]"}`} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className={`block text-sm ${n.read ? "" : "font-bold"}`}>{n.title}</span>
                {n.body && <span className="block text-sm att-muted">{n.body}</span>}
                <span className="block text-xs att-muted">{new Date(n.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
