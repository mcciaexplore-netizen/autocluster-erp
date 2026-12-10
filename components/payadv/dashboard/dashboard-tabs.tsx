import Link from "next/link";
import { cn } from "@/lib/utils";

export interface DashboardTab {
  href: string;
  label: string;
  active: boolean;
}

/** The tabs of a dashboard (Pending / History / Executive; Team's branch or department): plain links, the state lives in the address. */
export function DashboardTabs({ tabs, label, children }: { tabs: DashboardTab[]; label: string; children?: React.ReactNode }) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-2 border-b">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={cn("px-4 py-2 text-sm font-medium", t.active ? "border-b-2 border-primary text-primary" : "text-muted-foreground hover:text-primary")}
        >
          {t.label}
        </Link>
      ))}
      {children ? <div className="mb-1.5 ml-auto">{children}</div> : null}
    </nav>
  );
}
