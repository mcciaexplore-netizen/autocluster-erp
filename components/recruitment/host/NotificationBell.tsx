"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Bell } from "lucide-react";

/**
 * The bell in the Recruitment frame, with the number of unread notices (ERP addition: the App Hub's bell sat in the hub's own header; copied from Attendance's).
 * The count comes with the page; while a page stays open it asks /api/recruitment/notifications/unread now and then, and when the tab
 * comes back into view.
 */
export function NotificationBell({ initial }: { initial: number }) {
  // What the last ask said, for the count the page came with: a newer count from the server (after a refresh) wins over an older answer.
  const [asked, setAsked] = useState<{ base: number; n: number } | null>(null);
  const count = asked && asked.base === initial ? asked.n : initial;
  useEffect(() => {
    let live = true;
    const ask = async () => {
      try {
        const res = await fetch("/api/recruitment/notifications/unread", { cache: "no-store" });
        if (res.ok && live) setAsked({ base: initial, n: ((await res.json()) as { count: number }).count });
      } catch {
        // offline: keep what is shown
      }
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void ask();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void ask();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [initial]);
  return (
    <Link href="/recruitment/admin/notifications" className="btn btn-ghost btn-sm relative" aria-label={count > 0 ? `Notifications: ${count} unread` : "Notifications"}>
      <Bell size={18} aria-hidden />
      {count > 0 && <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-[var(--rec-red)] px-1 text-[0.68rem] font-bold leading-5 text-white">{count > 99 ? "99+" : count}</span>}
    </Link>
  );
}
