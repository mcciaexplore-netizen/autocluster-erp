"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export interface DeskTab {
  href: string;
  label: string;
}

/** The Payment Desk's tabs, already filtered on the server to what the person may open. On phones the strip scrolls inside its own box. */
export function DeskTabs({ tabs }: { tabs: DeskTab[] }) {
  const pathname = usePathname();
  if (tabs.length < 2) return null;
  // The most specific tab wins, so "/payment-desk" is active only on the home page.
  const best = [...tabs].sort((a, b) => b.href.length - a.href.length).find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`))?.href;
  return (
    <nav aria-label="Payment Desk" className="-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="flex w-max min-w-full gap-1 rounded-xl bg-secondary p-1">
        {tabs.map((t) => (
          <li key={t.href} className="flex-1">
            <Link
              href={t.href}
              aria-current={best === t.href ? "page" : undefined}
              className={cn("flex h-10 items-center justify-center rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition", best === t.href ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary")}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
