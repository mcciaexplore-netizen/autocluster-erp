"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { stamp, Tag } from "@/components/projects/ui";
import { VERSION_STATUS_LABEL, VERSION_STATUS_TONE, type VersionStatus } from "@/lib/documents/rules";
import { cn } from "@/lib/utils";

/** One tab per part. On a phone the strip scrolls sideways inside its own box, and the page itself never does. */
export function DocumentsNav({ manage }: { manage: boolean }) {
  const path = usePathname();
  const tabs = [
    { href: "/documents", label: "Documents" },
    { href: "/documents/nabl", label: "NABL scope" },
    { href: "/documents/audits", label: "Audits and NCs" },
    ...(manage ? [{ href: "/documents/usage", label: "Usage" }] : []),
  ];
  const onPart = tabs.slice(1).some((t) => path.startsWith(t.href));
  return (
    <nav aria-label="Documents sections" className="mb-5 flex gap-1 overflow-x-auto border-b pb-3">
      {tabs.map((t, i) => {
        const on = i === 0 ? !onPart : path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={cn("inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-base font-medium", on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-primary")}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export const VersionTag = ({ status }: { status: VersionStatus }) => <Tag tone={VERSION_STATUS_TONE[status]}>{VERSION_STATUS_LABEL[status]}</Tag>;

export function HistoryList({ rows }: { rows: { id: number; detail: string; by: string; at: string }[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nothing yet.</p>;
  return (
    <ul className="flex flex-col divide-y rounded-xl border">
      {rows.map((h) => (
        <li key={h.id} className="p-3 text-sm">
          <p className="whitespace-pre-line wrap-anywhere">{h.detail}</p>
          <p className="text-xs text-muted-foreground">
            {stamp(h.at)} · {h.by}
          </p>
        </li>
      ))}
    </ul>
  );
}
