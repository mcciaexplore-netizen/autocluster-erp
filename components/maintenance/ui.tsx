"use client";

import { AlertTriangle, Info } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Tag } from "@/components/projects/ui";
import type { AmcStatus } from "@/lib/maintenance/amc";
import { CAL_TONE, type CalStatus } from "@/lib/maintenance/calibration";
import { EQUIPMENT_STATUS_LABEL, EQUIPMENT_STATUS_TONE, REQUEST_KIND_LABEL, REQUEST_STATUS_LABEL, REQUEST_STATUS_TONE, URGENCY_LABEL, type EquipmentStatus, type RequestKind, type RequestStatus, type Urgency } from "@/lib/maintenance/states";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/maintenance", label: "Overview", exact: true },
  { href: "/maintenance/machines", label: "Machines" },
  { href: "/maintenance/calibration", label: "Calibration due" },
  { href: "/maintenance/requests", label: "Requests" },
  { href: "/maintenance/amcs", label: "AMCs" },
];

/** One tab per part of Maintenance. On a phone the strip scrolls sideways inside its own box, and the page itself never does. */
export function MaintenanceNav() {
  const path = usePathname();
  return (
    <nav aria-label="Maintenance sections" className="mb-5 flex gap-1 overflow-x-auto border-b pb-3">
      {TABS.map((t) => {
        const on = t.exact ? path === t.href : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cn("inline-flex h-11 shrink-0 items-center rounded-xl px-4 text-base font-medium", on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-primary")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn"; children: React.ReactNode }) {
  const Icon = tone === "warn" ? AlertTriangle : Info;
  return (
    <div role={tone === "warn" ? "alert" : undefined} className={cn("flex items-start gap-2 rounded-xl border p-3 text-sm", tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900")}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </div>
  );
}

export const StatusTag = ({ status }: { status: EquipmentStatus }) => <Tag tone={EQUIPMENT_STATUS_TONE[status]}>{EQUIPMENT_STATUS_LABEL[status]}</Tag>;
export const RequestStatusTag = ({ status }: { status: string }) => (
  <Tag tone={REQUEST_STATUS_TONE[status as RequestStatus] ?? "plain"}>{REQUEST_STATUS_LABEL[status as RequestStatus] ?? status}</Tag>
);
/** Shows Urgent and Low; a normal request needs no tag. */
export const UrgencyTag = ({ urgency }: { urgency: string }) => (urgency === "URGENT" ? <Tag tone="late">{URGENCY_LABEL.URGENT}</Tag> : urgency === "LOW" ? <Tag tone="plain">{URGENCY_LABEL.LOW}</Tag> : null);
export const kindLabel = (k: string) => REQUEST_KIND_LABEL[k as RequestKind] ?? k;
export const urgencyLabel = (u: string) => URGENCY_LABEL[u as Urgency] ?? u;
export const AmcTag = ({ st }: { st: AmcStatus }) => <Tag tone={st.tone}>{st.label}</Tag>;
export const CalTag = ({ cal }: { cal: CalStatus }) => <Tag tone={CAL_TONE[cal.state]}>{cal.label}</Tag>;

/** A label with its value, for the facts of a record. An empty value shows a dash. */
export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-base wrap-anywhere">{children || "—"}</dd>
    </div>
  );
}

export function Section({ title, hint, children, actions }: { title: string; hint?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-primary wrap-anywhere">{title}</h2>
          {hint ? <p className="text-sm text-muted-foreground wrap-anywhere">{hint}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
