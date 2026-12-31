"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Tag } from "@/components/projects/ui";
import type { AgreementState } from "@/lib/admin/rules";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/admin", label: "Overview", exact: true },
  { href: "/admin/tenants", label: "Tenants" },
  { href: "/admin/spaces", label: "Spaces" },
  { href: "/admin/bills", label: "Rent bills" },
  { href: "/admin/expenses", label: "Expenses" },
  { href: "/admin/vendor-bills", label: "Vendor bills" },
  { href: "/admin-requests", label: "Requests" },
];

/** One tab per part of Admin. On a phone the strip scrolls sideways inside its own box, and the page itself never does. */
export function AdminNav() {
  const path = usePathname();
  return (
    <nav aria-label="Admin sections" className="mb-5 flex gap-1 overflow-x-auto border-b pb-3">
      {TABS.map((t) => {
        const on = t.exact ? path === t.href : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cn("inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-base font-medium", on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** A label with its value, for the facts of a record. An empty value shows a dash. */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-base wrap-anywhere">{children || "—"}</dd>
    </div>
  );
}

export function Section({ title, hint, children, actions }: { title: string; hint?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-primary wrap-anywhere">{title}</h2>
          {hint ? <p className="text-sm text-muted-foreground wrap-anywhere">{hint}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export const AgreementTag = ({ state }: { state: AgreementState }) => <Tag tone={state.tone}>{state.label}</Tag>;
