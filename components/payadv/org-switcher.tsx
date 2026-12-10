"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { switchOrganizationAction } from "@/lib/payadv/actions/session";

/** Shown only to people who belong to more than one organisation. */
export function OrgSwitcher({ current, orgs }: { current: { id: string; name: string }; orgs: { id: string; name: string }[] }) {
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      Working in
      <select
        aria-label="Organisation"
        disabled={pending}
        value={current.id}
        onChange={(e) =>
          start(async () => {
            const r = await switchOrganizationAction(e.target.value);
            if (!r.ok) toast.error(r.message ?? "We couldn't switch organisation.");
          })
        }
        className="h-9 rounded-lg border border-input bg-card px-2 text-sm text-foreground"
      >
        {[current, ...orgs].map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}
