"use client";
import { useEffect, useState } from "react";
import type { ErpLinks } from "@/lib/hr-link/types";

/**
 * Asks ERP1 once which of its modules this person may open from HR Studio (app/api/hr-link/access). Null until the answer comes, and
 * "nothing" if it cannot be had: HR Studio then looks exactly as it did before the link.
 */
const NONE: ErpLinks = { attendanceAdmin: false, hub: false, recruitment: false, openPositions: null };

export function useErpLinks(): ErpLinks | null {
  const [links, setLinks] = useState<ErpLinks | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/hr-link/access", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ErpLinks>) : NONE))
      .then((l) => live && setLinks({ attendanceAdmin: !!l.attendanceAdmin, hub: !!l.hub, recruitment: !!l.recruitment, openPositions: typeof l.openPositions === "number" ? l.openPositions : null }))
      .catch(() => live && setLinks(NONE));
    return () => {
      live = false;
    };
  }, []);
  return links;
}
