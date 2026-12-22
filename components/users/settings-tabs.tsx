"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useCan } from "@/components/auth/permissions-provider";
import { SETTINGS_TABS as TABS, tabOpens } from "@/lib/settings-tabs";
import { cn } from "@/lib/utils";


/**
 * Settings' tabs, only the ones the person can open. On phones the strip scrolls inside its own box, and it opens with the active tab in view.
 * `paSetup`: the person may set up their Payment Desk organisation through the organisation's own roles (not only payadv.setup).
 */
export function SettingsTabs({ paSetup = false, hidden = [] }: { paSetup?: boolean; hidden?: readonly string[] }) {
  const pathname = usePathname();
  const can = useCan();
  const strip = useRef<HTMLElement>(null);
  // The active tab may sit off screen on a phone: centre it in the strip, only if it is not fully visible (the page itself never scrolls).
  useEffect(() => {
    const box = strip.current;
    const on = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !on) return;
    const b = box.getBoundingClientRect();
    const t = on.getBoundingClientRect();
    if (t.left < b.left || t.right > b.right) box.scrollLeft += t.left - b.left - (b.width - t.width) / 2;
  }, [pathname]);
  const tabs = TABS.filter((t) => !hidden.includes(t.href) && (tabOpens(t, (p) => can(p)) || (paSetup && t.href === "/settings/payment-desk")));
  if (tabs.length < 2) return null;
  const active = (href: string) => (href === "/settings" ? pathname === "/settings" : pathname === href || pathname.startsWith(`${href}/`));
  return (
    <nav ref={strip} aria-label="Settings" className="-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:px-0">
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
