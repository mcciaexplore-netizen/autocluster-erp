import Link from "next/link";
import { AppWindow, ArrowRight, ArrowUpRight, Banknote, Clock, UserCheck, Users, Wallet, type LucideIcon } from "lucide-react";

/**
 * Module-local copy of the hub's AppCard (src/components/AppCard.tsx), the card the Approval System page shows for each form.
 * Differences from the hub's, all because the hub's own pieces do not exist in ERP: the icon is looked up in the short list below (the hub's
 * Icon component reads its whole icon list; the Approval System only names UserCheck, Wallet and Banknote, anything else is AppWindow, as there),
 * there are no application logos (the hub's logo is only for its Attendance application), and a built-in application opens as a plain link (the hub
 * also recorded the launch for its activity log).
 *
 * `path` is set for an application built into the hub (its address is a page of this site): it opens there directly.
 */
export type CardApp = { id: string; name: string; description: string | null; icon: string; status?: "active" | "testing" | "unavailable"; ssoSlug?: string | null; path?: string | null };

const ICONS: Record<string, LucideIcon> = { UserCheck, Wallet, Banknote, AppWindow };

/** One of six colour palettes (see .tile-0 to .tile-5 in approvals-theme.css), picked from the application's id so it always keeps its own. */
const palette = (id: string) => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 6;
};

const STATUS = {
  active: { label: "Active", cls: "bg-green-tint text-brand-green-text" },
  testing: { label: "Under testing", cls: "bg-[#fff7e6] text-[#b7791f]" },
  unavailable: { label: "Unavailable", cls: "bg-alt text-subtle" },
} as const;

/**
 * A card for an application or a part of the hub: a strip and badge in the application's own colour with its icon, its name and what it is
 * for, its status, its category, when this person last opened it, and (for those who manage access) how many people have it. An external
 * application opens in a new tab (↗); a part of the hub opens in the same tab (→). An unavailable application is faded and cannot be opened.
 */
export function AppCard({ app, deptName, canOpenUnavailable = false, href, cta, kind = "Application", lastOpened, people, waiting }: {
  app: CardApp; /** The application's category (Finance, Car Booking, ...). */ deptName?: string; canOpenUnavailable?: boolean;
  /** A page inside the hub to open directly, in the same tab (instead of an application, through /go). */ href?: string;
  /** The words on the right of the footer; defaults to "Open". */ cta?: string;
  /** What it is, when there is no category. */ kind?: string;
  /** "2 days ago": when this person last opened it. */ lastOpened?: string;
  /** How many people have been given it (shown to those who manage access). */ people?: number;
  /** Requests waiting for this person (the Approval System card). */ waiting?: number;
}) {
  const status = app.status;
  const AppIcon = ICONS[app.icon] ?? AppWindow;
  const blocked = status === "unavailable" && !canOpenUnavailable;
  const builtIn = !!app.path && !app.ssoSlug;
  const external = !href && !builtIn;
  // Shown at once with the page, every card together (no staggered entrance: the hub should be all there the moment it opens). On hover it
  // lifts 3px with a deeper shadow and a teal edge (its coloured top stays); pressed, it gives a little.
  const cls = `tile-${palette(app.id)} group flex min-h-52 flex-col overflow-hidden rounded-[14px] border border-gray-200 border-t-[3px] border-t-[color:var(--tile-ink)] bg-white p-5 transition-[translate,scale,box-shadow,border-color] duration-150 ease-out ${blocked ? "opacity-55" : "hover:-translate-y-[3px] hover:border-[color:var(--c-primary)] hover:border-t-[color:var(--tile-ink)] hover:shadow-[0_8px_24px_rgba(15,23,42,0.10)] active:scale-[0.98] active:duration-100"}`;
  const inner = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] bg-[color:var(--tile-ink)] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
          <AppIcon size={22} aria-hidden />
        </span>
        <span className="flex flex-wrap justify-end gap-1.5">
          {!!waiting && <span className="rounded-pill bg-brand-red px-2.5 py-0.5 text-xs font-bold text-white">{waiting} waiting for you</span>}
          {status && <span className={`rounded-pill px-2.5 py-0.5 text-xs font-semibold ${STATUS[status].cls}`}>{STATUS[status].label}</span>}
        </span>
      </span>
      <span className="mt-4 block break-words text-lg font-semibold leading-snug text-ink">{app.name}</span>
      {app.description && <span className="mt-1 line-clamp-2 text-sm text-subtle">{app.description}</span>}
      <span className="mt-3 flex flex-wrap gap-1.5">
        <span className="rounded-pill border border-line bg-alt px-2.5 py-0.5 text-xs text-muted">{deptName ?? kind}</span>
        {people !== undefined && <span className="inline-flex items-center gap-1 rounded-pill border border-line bg-alt px-2.5 py-0.5 text-xs text-muted"><Users size={12} aria-hidden />{people} {people === 1 ? "person has" : "people have"} access</span>}
      </span>
      <span className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">{lastOpened ? <><Clock size={13} aria-hidden />You opened it {lastOpened}</> : external ? "Not opened yet" : ""}</span>
        <span className={`inline-flex items-center gap-1 text-sm font-semibold ${blocked ? "text-subtle" : "text-primary"}`}>
          {blocked ? "Cannot be opened right now" : <>{cta ?? "Open"}{external ? <ArrowUpRight size={15} aria-label="opens in a new tab" /> : <ArrowRight size={15} aria-hidden />}</>}
        </span>
      </span>
    </>
  );
  if (blocked) return <div className={cls} title={app.description ?? app.name} aria-disabled="true">{inner}</div>;
  // A part of the hub, or an application built into it, opens in the same tab without reloading the page. (ERP has no /go or /launch route, so
  // an application with neither is shown as a plain, unclickable card.)
  if (href) return <Link href={href} title={app.description ?? app.name} className={cls}>{inner}</Link>;
  if (builtIn) return <Link href={app.path!} title={app.description ?? app.name} className={cls}>{inner}</Link>;
  return <div className={cls} title={app.description ?? app.name}>{inner}</div>;
}
