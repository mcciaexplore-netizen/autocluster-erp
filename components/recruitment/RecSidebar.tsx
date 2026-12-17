"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { REC_NAV } from "@/lib/recruitment/rec.manifest";

const row = (active: boolean) =>
  `flex min-h-10 items-center gap-2 border-l-2 pl-4 pr-3 text-sm font-semibold transition-colors ${active ? "border-primary bg-blue-tint text-primary" : "border-transparent text-ink hover:bg-alt"}`;

/** The current page: the dashboard matches only itself; any other line matches its own pages too (a candidate under Candidates). */
const isActive = (pathname: string, href: string) => (href === "/recruitment/admin" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));

/** The Recruitment sidebar, the same on every /recruitment page. Settings shows to HR (Recruitment Admin) and the ERP Admin only. "Home" goes to the ERP home (the App Hub had "App Hub" here). */
export function RecSidebar({ global }: { global: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Recruitment" className="rounded-[12px] border border-line bg-white py-3">
      <Link href="/" data-erp-chrome className="mb-2 inline-flex items-center gap-1 px-4 text-xs text-muted transition-colors hover:text-primary">
        <ChevronLeft size={14} aria-hidden /> Home
      </Link>
      <p className="px-4 pb-2 text-[0.66rem] font-bold uppercase tracking-widest text-subtle">Recruitment</p>
      <ul>
        {REC_NAV.filter((i) => !i.globalOnly || global).map((i) => {
          const on = isActive(pathname, i.href);
          return (
            <li key={i.href}>
              <Link href={i.href} aria-current={on ? "page" : undefined} className={row(on)}><span className="flex-1 py-2">{i.label}</span></Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
