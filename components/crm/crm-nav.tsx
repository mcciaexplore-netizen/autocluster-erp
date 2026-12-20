"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Can } from "@/components/auth/permissions-provider";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/crm", label: "Enquiries", match: (p: string) => p === "/crm" || p === "/crm/list" },
  { href: "/crm/companies", label: "Companies", match: (p: string) => p.startsWith("/crm/companies") },
];

/** One tab per part of the CRM. Hidden on the enquiry's own pages (form and details), which have their own back link. */
export function CrmNav() {
  const path = usePathname();
  if (path.startsWith("/crm/enquiries")) return null;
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
    <nav aria-label="CRM sections" className="mb-5 flex flex-wrap gap-1 border-b pb-3">
      {TABS.map((t) => tab(t.href, t.label, t.match(path)))}
      <Can perm="crm.edit">{tab("/crm/inbox", "Inbox", path.startsWith("/crm/inbox"))}</Can>
    </nav>
  );
}
