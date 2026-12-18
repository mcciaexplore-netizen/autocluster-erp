"use client";

import { Check, Copy, ExternalLink, Globe } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

function CopyLine({ label, value, note }: { label: string; value: string; note: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="text-sm font-medium">{label}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 rounded-lg bg-secondary px-3 py-2 text-sm break-all">{value}</code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              /* the address is selectable text; nothing else to do */
            }
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy"}
        </Button>
        <Button asChild variant="ghost" size="sm">
          <a href={value} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label}`}>
            <ExternalLink aria-hidden /> Open
          </a>
        </Button>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{note}</p>
    </div>
  );
}

/** The two addresses the main website's team needs. `origin` is where this ERP is open from (localhost now, the live address later). */
export function WebsitePanel({ origin }: { origin: string }) {
  return (
    <section className="mt-8 rounded-2xl border bg-card p-5 md:p-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
          <Globe className="size-5" aria-hidden />
        </span>
        <div>
          <h2 className="text-lg font-semibold text-primary">Website connection</h2>
          <p className="text-sm text-muted-foreground">
            Events you register here, with “Website” switched on, reach the Events page of the main website by themselves, within about a minute. Nothing is typed twice.
          </p>
        </div>
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <CopyLine label="Events page" value={`${origin}/website/events`} note="A ready page with the same look as this ERP. Link to it or show it inside the website." />
        <CopyLine label="Events feed (for the website's own page)" value={`${origin}/api/public/events`} note="JSON, open to any site. Add ?when=past, ?category= or ?limit= to narrow it." />
      </div>
    </section>
  );
}
