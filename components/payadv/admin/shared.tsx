import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** "< Back to ..." link at the top of a back-office page. */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
      <Link href={href}>
        <ArrowLeft aria-hidden /> {children}
      </Link>
    </Button>
  );
}

/** Green "Active" / grey "Switched off" pill. */
export function ActiveChip({ active, on = "Active", off = "Switched off" }: { active: boolean; on?: string; off?: string }) {
  return (
    <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", active ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-slate-100 text-slate-700")}>{active ? on : off}</span>
  );
}

/** A native drop-down in the look of the rest of the form (an empty value means "none"). */
export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return <select {...props} className={cn("h-11 w-full rounded-lg border border-input bg-card px-3 text-base text-foreground disabled:opacity-60", className)} />;
}

/** A card that groups related fields. */
export function Panel({ title, description, children, className }: { title?: string; description?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border bg-card p-4 sm:p-6", className)}>
      {title ? <h2 className="mb-1 text-lg font-semibold">{title}</h2> : null}
      {description ? <p className="mb-4 text-sm text-muted-foreground">{description}</p> : title ? <div className="mb-3" /> : null}
      {children}
    </section>
  );
}

/** The when-format used in the back office: India time. */
export const whenIst = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
