"use client";

import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Real browser-history back (not a fixed address), so the tab, filters and page the list was on are kept without passing any state
 * around. Falls back to a known address only when there is nothing to go back to (the page was opened directly).
 */
export function BackLink({ label, fallbackHref, className }: { label: string; fallbackHref: string; className?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push(fallbackHref);
      }}
      className={cn("w-fit text-sm font-medium text-muted-foreground hover:text-primary", className)}
    >
      ← {label}
    </button>
  );
}
