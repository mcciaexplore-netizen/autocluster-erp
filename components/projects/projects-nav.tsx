"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** One tab per part of Projects. Hidden on a project's own page and on a printable challan, which have their own back link. */
export function ProjectsNav() {
  const path = usePathname();
  if (/^\/projects\/(?!plan|inward|challans$)[^/]+/.test(path) || /^\/projects\/challans\/[^/]+/.test(path)) return null;
  const tab = (href: string, label: string, on: boolean) => (
    <Link
      key={href}
      href={href}
      aria-current={on ? "page" : undefined}
      className={cn("inline-flex h-11 items-center rounded-xl px-4 text-base font-medium", on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-primary")}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Projects sections" className="mb-5 flex flex-wrap gap-1 border-b pb-3">
      {tab("/projects", "Project board", path === "/projects")}
      {tab("/projects/plan", "Plans", path.startsWith("/projects/plan"))}
      {tab("/projects/inward", "Inward register", path.startsWith("/projects/inward"))}
      {tab("/projects/challans", "Challans", path.startsWith("/projects/challans"))}
    </nav>
  );
}
