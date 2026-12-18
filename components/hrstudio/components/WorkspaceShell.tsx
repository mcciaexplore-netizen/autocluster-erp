"use client";

import {
  useState,
  type CSSProperties,
  type ReactNode,
  type ComponentType,
} from "react";
import { Bell, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { navigationLabel } from "../i18n";
import type { SessionUser, CompanySettings } from "../types";

/**
 * HR Studio's frame inside ERP1. The original had its own sidebar, header, theme switch and sign-out; here ERP1's header, menu and user
 * menu do those jobs, so what is left is HR Studio's own section list (as a tab strip, the way Inventory and Settings do it) and its
 * notification bell. The sections, their order and their names are the original's.
 */
type NavItem = {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  staff: boolean;
};
const order = [
  // Workspace
  "dashboard",
  "erpmodules", // ERP1 link: every module's data next to HR Studio's people (components/hr-link)
  "employees",
  "leaves",
  "attendanceadmin", // ERP1 link: the Attendance admin screens (components/hr-link)
  "payroll",
  // People operations
  "operations",
  "recruitment",
  "recruitmentmodule", // ERP1 link: the Recruitment module (components/hr-link)
  "performance",
  "orgchart",
  // Resources
  "documents",
  "assets",
  "idcard",
  "emailhub",
  "settings",
];

export type ShellNotice = {
  id: string;
  title: string;
  message: string;
  target: string;
};

export function WorkspaceShell({
  notices = [],
  onNotice,
  onDismissNotice,
  user,
  items,
  active,
  language,
  busy,
  onNavigate,
  children,
}: {
  notices?: ShellNotice[];
  onNotice?: (notice: ShellNotice) => void;
  onDismissNotice?: (id: string) => void;
  user: SessionUser;
  company?: CompanySettings;
  items: NavItem[];
  active: string;
  language: string;
  busy: boolean;
  onNavigate: (id: string) => void;
  children: ReactNode;
}) {
  const [bellOpen, setBellOpen] = useState(false);
  const role =
    user.accessRole === "owner"
      ? "Administrator"
      : user.accessRole === "hr"
        ? "HR Manager"
        : "Employee";
  // The sections the original's sidebar listed, in its order (My profile was reached from the Overview, not the sidebar).
  const tabs = items
    .filter((item) => order.includes(item.id))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const count = notices.length;
  // Even rows: with an odd number of sections the bell joins the grid as the last tile; with an even number it sits beside the grid.
  const bellInGrid = tabs.length % 2 === 1;
  const cells = tabs.length + (bellInGrid ? 1 : 0);
  const columns = cells > 8 ? cells / 2 : cells;
  // The open notification list. One panel serves both bell placements below; only the visible one is on screen.
  const panel = bellOpen && (
    <div
      role="dialog"
      aria-label="Notifications"
      className="absolute top-[calc(100%+8px)] right-0 z-40 w-80 max-w-[85vw] rounded-2xl border bg-card p-2 shadow-lg"
    >
      {notices.length ? (
        notices.map((n) => (
          <div key={n.id} className="border-b p-3 last:border-b-0">
            <strong className="text-sm text-primary">{n.title}</strong>
            <p className="mt-0.5 mb-2 text-sm text-muted-foreground">
              {n.message}
            </p>
            <Button
              variant="link"
              size="sm"
              className="h-auto px-0"
              onClick={() => {
                setBellOpen(false);
                onNotice?.(n);
              }}
            >
              View
            </Button>{" "}
            <Button
              variant="link"
              size="sm"
              className="h-auto px-2"
              onClick={() => onDismissNotice?.(n.id)}
            >
              Dismiss
            </Button>
          </div>
        ))
      ) : (
        <p className="p-3 text-sm text-muted-foreground">
          No new notifications.
        </p>
      )}
    </div>
  );
  const badge = count > 0 && (
    <span
      aria-hidden="true"
      className="absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-success px-1 text-[11px] font-semibold text-success-foreground"
    >
      {count}
    </span>
  );
  return (
    <div className="min-w-0">
      <div className="relative mb-6 flex items-start gap-3 print:hidden">
        {/* Every section is a tile of the same size with the same gap, so the row reads as even steps; on wide screens the tiles fill
            two even rows, on narrower ones the row scrolls sideways with the same tile size. */}
        <nav
          aria-label="HR Studio"
          className="-mx-4 min-w-0 flex-1 overflow-x-auto px-4 py-1 md:mx-0 md:px-1 lg:overflow-visible lg:px-0"
        >
          <ul
            style={{ "--hrs-cols": columns } as CSSProperties}
            className="grid auto-cols-[9.5rem] grid-flow-col gap-2 lg:auto-cols-auto lg:grid-flow-row lg:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] xl:grid-cols-[repeat(var(--hrs-cols),minmax(0,1fr))]"
          >
            {tabs.map((item) => (
              <li key={item.id} className="min-w-0">
                <button
                  type="button"
                  aria-current={active === item.id ? "page" : undefined}
                  onClick={() => onNavigate(item.id)}
                  className={cn(
                    "flex h-12 w-full items-center justify-center rounded-xl border px-2 text-center text-sm leading-tight font-medium transition",
                    active === item.id
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "bg-card text-foreground hover:border-primary/40 hover:bg-secondary hover:text-primary",
                  )}
                >
                  {navigationLabel(language, item.id, item.label)}
                </button>
              </li>
            ))}
            {bellInGrid && (
              <li className="relative hidden min-w-0 lg:block">
                <button
                  type="button"
                  aria-label={`Notifications (${count})`}
                  aria-expanded={bellOpen}
                  onClick={() => setBellOpen(!bellOpen)}
                  className="relative flex h-12 w-full items-center justify-center gap-2 rounded-xl border bg-card px-2 text-sm font-medium text-foreground transition hover:border-primary/40 hover:bg-secondary hover:text-primary"
                >
                  <Bell className="size-4 shrink-0" aria-hidden />
                  Notifications
                  {badge}
                </button>
                {panel}
              </li>
            )}
          </ul>
        </nav>
        <div
          className={cn("relative shrink-0 py-1 lg:flex lg:self-stretch", bellInGrid && "lg:hidden")}
        >
          <Button
            variant="outline"
            size="icon"
            aria-label={`Notifications (${count})`}
            aria-expanded={bellOpen}
            onClick={() => setBellOpen(!bellOpen)}
            className="relative size-12 rounded-xl lg:h-auto"
          >
            <Bell className="size-5" aria-hidden />
            {badge}
          </Button>
          {panel}
        </div>
        <span
          role="status"
          className="absolute top-full right-0 mt-1 text-xs text-muted-foreground"
        >
          {busy ? "Saving…" : ""}
        </span>
      </div>
      {user.demo && (
        <p
          className="mb-6 flex items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground print:hidden"
          aria-label="Demo workspace"
        >
          <Info className="size-4 shrink-0 text-primary" aria-hidden />
          <span>
            <strong className="font-semibold text-primary">
              Demo workspace
            </strong>{" "}
            · Fictional data · {role} view. Use “Switch role” at the top to see
            another view.
          </span>
        </p>
      )}
      <div id="workspace-content" className="workspace-main min-w-0">
        {children}
      </div>
    </div>
  );
}
