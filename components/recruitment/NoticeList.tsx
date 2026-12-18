"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { CheckCheck } from "lucide-react";
import { markNoticesReadAction } from "@/lib/recruitment/actions/admin";
import { Empty } from "./ui";

export type NoticeRow = { id: string; title: string; body: string | null; link: string | null; read: boolean; at: string };

/**
 * The bell's list: the person's notices, newest first (ERP addition: the App Hub's bell was the hub's own page). Opening one marks it read
 * and goes to its page; "Mark all read" clears the count.
 */
export function NoticeList({ notices }: { notices: NoticeRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const unread = notices.filter((n) => !n.read).length;
  if (!notices.length) return <Empty>No notifications yet. Applications, interview feedback and offer answers appear here.</Empty>;
  return (
    <div className="glass overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <p className="text-sm text-muted">{unread ? `${unread} unread` : "All read"}</p>
        {unread > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => start(async () => { await markNoticesReadAction(); router.refresh(); })}>
            <CheckCheck size={15} aria-hidden /> Mark all read
          </button>
        )}
      </div>
      <ul className="divide-y divide-line">
        {notices.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className="flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-alt"
              onClick={() => start(async () => {
                if (!n.read) await markNoticesReadAction(n.id);
                if (n.link) router.push(n.link);
                else router.refresh();
              })}
            >
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-primary"}`} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className={`block text-sm text-ink ${n.read ? "" : "font-bold"}`}>{n.title}</span>
                {n.body && <span className="block text-sm text-muted">{n.body}</span>}
                <span className="block text-xs text-subtle">{new Date(n.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
