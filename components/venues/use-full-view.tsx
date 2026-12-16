"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/** What a page's wrapper gets in Full view: it covers the whole screen (above the header and menus, below dialogs). */
export const FULL_VIEW_CLASS = "fixed inset-0 z-40 overflow-auto bg-background p-4 md:p-6";

/** Full view: the page's content over the whole screen. Esc leaves it, and the page behind does not scroll meanwhile. */
export function useFullView() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    document.addEventListener("keydown", onKey);
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = was;
    };
  }, [full]);
  return { full, toggle: () => setFull((v) => !v) };
}

export function FullViewButton({ full, onToggle, what }: { full: boolean; onToggle: () => void; what: string }) {
  return (
    <Button variant={full ? "default" : "outline"} size="sm" onClick={onToggle} aria-pressed={full} title={full ? "Leave full view (Esc)" : `Show the ${what} over the whole screen`}>
      {full ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />} {full ? "Exit full view" : "Full view"}
    </Button>
  );
}
