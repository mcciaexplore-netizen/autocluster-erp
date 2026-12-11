"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCan } from "@/components/auth/permissions-provider";
import type { Permission } from "@/lib/auth/permissions";
import { cn } from "@/lib/utils";

const TABS: { href: string; label: string; perm: Permission }[] = [
  { href: "/settings", label: "General", perm: "settings.edit" },
  { href: "/settings/users", label: "Users", perm: "users.manage" },
  { href: "/settings/roles", label: "Roles", perm: "users.manage" },
  { href: "/settings/lists", label: "Lists", perm: "settings.edit" },
  { href: "/settings/modules", label: "Modules", perm: "settings.edit" },
  { href: "/settings/activity", label: "Activity log", perm: "users.manage" },
  { href: "/settings/website", label: "Website", perm: "crm.routing.view" },
  { href: "/settings/venues", label: "Venues", perm: "venues.view" },
  { href: "/settings/openings", label: "Job openings", perm: "openings.manage" },
  // One tab per module, holding its set-up screens.
  { href: "/settings/payment-desk", label: "Payment Desk", perm: "payadv.setup" },
  { href: "/settings/approvals", label: "Approvals", perm: "approvals.setup" },
  { href: "/settings/hr", label: "HR", perm: "hr.setup" },
  { href: "/settings/meals", label: "Meals", perm: "settings.edit" },
  { href: "/settings/connections", label: "Connections", perm: "settings.edit" },
];

/**
 * Settings' tabs, only the ones the person can open. On phones the strip scrolls inside its own box.
 * `paSetup`: the person may set up their Payment Desk organisation through the organisation's own roles (not only payadv.setup).
 */
export function SettingsTabs({ paSetup = false, hidden = [] }: { paSetup?: boolean; hidden?: readonly string[] }) {
  const pathname = usePathname();
  const can = useCan();
  const tabs = TABS.filter((t) => !hidden.includes(t.href) && (can(t.perm) || (paSetup && t.href === "/settings/payment-desk")));
  if (tabs.length < 2) return null;
  const active = (href: string) => (href === "/settings" ? pathname === "/settings" : pathname === href || pathname.startsWith(`${href}/`));
  return (
    <nav aria-label="Settings" className="-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="flex w-max min-w-full gap-1 rounded-xl bg-secondary p-1">
        {tabs.map((t) => (
          <li key={t.href} className="flex-1">
            <Link
              href={t.href}
              aria-current={active(t.href) ? "page" : undefined}
              className={cn("flex h-10 items-center justify-center rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition", active(t.href) ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary")}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
