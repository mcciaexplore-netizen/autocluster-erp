"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export interface SubnavLink {
  href: string;
  label: string;
  /** Also active on these address beginnings (a page reached from this one). */
  also?: string[];
}

/** The second row inside a module's Settings tab: its set-up screens. The first link is the tab's own start page. */
export function ModuleSubnav({ label, links }: { label: string; links: SubnavLink[] }) {
  const pathname = usePathname();
  const isOn = (l: SubnavLink, i: number) =>
    i === 0 ? pathname === l.href : [l.href, ...(l.also ?? [])].some((h) => pathname === h || pathname.startsWith(`${h}/`));
  return (
    <nav aria-label={label} className="-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="flex w-max gap-1 border-b">
        {links.map((l, i) => {
          const on = isOn(l, i);
          return (
            <li key={l.href}>
              <Link
                href={l.href}
                aria-current={on ? "page" : undefined}
                className={cn("-mb-px flex h-10 items-center border-b-2 px-3 text-sm whitespace-nowrap transition", on ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-primary")}
              >
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
