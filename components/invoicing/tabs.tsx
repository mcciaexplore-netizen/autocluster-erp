"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  ["/invoicing", "Overview"],
  ["/invoicing/sales-orders", "Sales orders"],
  ["/invoicing/invoices", "Invoices"],
  ["/invoicing/notes", "Credit and debit notes"],
  ["/invoicing/dues", "Dues"],
  ["/invoicing/outbox", "Outbox"],
] as const;

/** The tabs across the top of every Invoicing page. */
export function InvoicingTabs() {
  const path = usePathname();
  const on = (href: string) => (href === "/invoicing" ? path === href : path === href || path.startsWith(`${href}/`));
  return (
    <nav aria-label="Invoicing" className="mb-5 flex flex-wrap gap-1.5 print:hidden">
      {TABS.map(([href, label]) => (
        <Link key={href} href={href} aria-current={on(href) ? "page" : undefined} className={cn("rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors", on(href) ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
