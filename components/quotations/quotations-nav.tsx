"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Can } from "@/components/auth/permissions-provider";
import { cn } from "@/lib/utils";

/** One tab per part of Quotations. Hidden on a quotation's own pages and on the form, which have their own back link. */
export function QuotationsNav() {
  const path = usePathname();
  const own = /^\/quotations\/(?!rates|outbox)[^/]+/.test(path);
  if (own) return null;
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
    <nav aria-label="Quotations sections" className="mb-5 flex flex-wrap gap-1 border-b pb-3">
      {tab("/quotations", "Quotations", path === "/quotations")}
      <Can perm="quotes.view">{tab("/quotations/rates", "Rates", path.startsWith("/quotations/rates"))}</Can>
      <Can perm="quotes.trf">{tab("/quotations/outbox", "Test Request Form outbox", path.startsWith("/quotations/outbox"))}</Can>
    </nav>
  );
}
