import { cn } from "@/lib/utils";

/** The small pieces the Quotations screens share (a boxed section, a label, and the look of a plain select). */
export const selectCls =
  "h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 py-2 text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";
export const textareaCls =
  "min-h-20 w-full min-w-0 rounded-xl border border-input bg-card px-3.5 py-2 text-base outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";

export function Panel({ title, icon: Icon, action, children, className }: { title: string; icon?: React.ComponentType<{ className?: string }>; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border bg-card p-5", className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-primary">
          {Icon ? <Icon className="size-5" aria-hidden /> : null}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Labelled({ label, hint, children, className }: { label: string; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5 text-base font-medium", className)}>
      <span>{label}</span>
      {children}
      {hint ? <span className="text-sm font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export const STATUS_TONE: Record<string, string> = {
  WAITING: "bg-amber-100 text-amber-900 border-amber-300",
  TO_ASK: "bg-amber-100 text-amber-900 border-amber-300",
  APPROVED: "bg-emerald-100 text-emerald-900 border-emerald-300",
  REJECTED: "bg-red-100 text-red-900 border-red-300",
  CANCELLED: "bg-neutral-100 text-neutral-700 border-neutral-300",
  APPLIED: "bg-emerald-100 text-emerald-900 border-emerald-300",
  ACTIVE: "bg-emerald-100 text-emerald-900 border-emerald-300",
  DRAFT: "bg-neutral-100 text-neutral-700 border-neutral-300",
  SENT: "bg-sky-100 text-sky-900 border-sky-300",
  ACCEPTED: "bg-emerald-100 text-emerald-900 border-emerald-300",
  RECEIVED: "bg-emerald-100 text-emerald-900 border-emerald-300",
  FAILED: "bg-red-100 text-red-900 border-red-300",
};

export function Chip({ status, label }: { status: string; label?: string }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", STATUS_TONE[status] ?? "bg-neutral-100 text-neutral-700 border-neutral-300")}>{label ?? status.charAt(0) + status.slice(1).toLowerCase()}</span>;
}
