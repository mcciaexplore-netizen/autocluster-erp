"use client";

import { cn } from "@/lib/utils";

/** The two-way switch at the top of a resolution card (the original's ModeButton). */
export function ModeButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-10 rounded-lg border px-3.5 text-sm font-medium transition",
        active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-primary hover:bg-secondary",
      )}
    >
      {children}
    </button>
  );
}
