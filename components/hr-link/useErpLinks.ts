"use client";
import { useEffect, useState } from "react";
import type { ErpLinks } from "@/lib/hr-link/types";

/**
 * Asks ERP1 once which of its modules this person may open from HR Studio (app/api/hr-link/access). Null until the answer comes, and
 * "nothing" if it cannot be had: HR Studio then looks exactly as it did before the link.
 */
export function useErpLinks(): ErpLinks | null {
  const [links, setLinks] = useState<ErpLinks | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/hr-link/access", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ErpLinks>) : { recruitment: false, attendanceAdmin: false, hub: false }))
      .then((l) => live && setLinks({ recruitment: !!l.recruitment, attendanceAdmin: !!l.attendanceAdmin, hub: !!l.hub }))
      .catch(() => live && setLinks({ recruitment: false, attendanceAdmin: false, hub: false }));
    return () => {
      live = false;
    };
  }, []);
  return links;
}
