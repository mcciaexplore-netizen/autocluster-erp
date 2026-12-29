"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * The bell in the ERP's own header, on every page, with the number of the person's unread notices (Issue #125; it used to sit in Attendance only).
 * The count comes with the page. The header stays while people move around, so the bell asks again on every new page, once a minute, and when the
 * tab comes back into view.
 */
export function NoticeBell({ initial }: { initial: number }) {
  const path = usePathname();
  // What the last ask said, for the count the page came with: a newer count from the server (after a refresh) wins over an older answer.
  const [asked, setAsked] = useState<{ base: number; n: number } | null>(null);
  const count = asked && asked.base === initial ? asked.n : initial;
  useEffect(() => {
    let live = true;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/notices/unread", { cache: "no-store" });
        if (res.ok && live) setAsked({ base: initial, n: ((await res.json()) as { count: number }).count });
      } catch {
        // offline: keep what is shown
      }
    };
    void ask();
    const timer = window.setInterval(() => void ask(), 60_000);
    const onVisible = () => void ask();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [initial, path]);
  return (
    <Link href="/notices" className="relative grid size-11 shrink-0 place-items-center rounded-xl text-primary hover:bg-secondary" aria-label={count > 0 ? `Notices: ${count} unread` : "Notices"}>
      <Bell className="size-6" aria-hidden />
      {count > 0 ? (
        <span aria-hidden className="absolute top-0.5 right-0 grid min-w-5 place-items-center rounded-full bg-destructive px-1 text-[0.68rem] leading-5 font-bold text-white">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
