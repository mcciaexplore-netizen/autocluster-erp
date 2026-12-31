/**
 * "Coming soon" modules: shown in the sidebar and on /soon/<slug> so people can see the full plan.
 * Nothing here is a working feature and nothing touches the database.
 */
import type { LucideIcon } from "lucide-react";

/** The shape of the faded sketch on the module's page (grey placeholders only, no data). */
export type SketchKind = "register" | "calendar" | "approvals" | "dashboard" | "portal" | "sync" | "documents" | "batches" | "venues" | "milestones";

export interface ComingSoonModule {
  slug: string;
  name: string;
  icon: LucideIcon;
  summary: string;
  /** Empty while the scope is still to be agreed (the page says so). */
  bullets: string[];
  /** Modules it will work with: live ones link to their pages; coming-soon ones to their /soon page (and show "Soon"). */
  worksWith: { label: string; href: string }[];
  sketch: SketchKind;
}

/** Empty since Incubation was built: the sidebar then shows no "Coming soon" part. */
export const COMING_SOON: ComingSoonModule[] = [];

/** Is this "Works with" link another coming-soon module? (It then shows the "Soon" badge.) */
export const isSoonHref = (href: string) => href.startsWith("/soon/");

export const comingSoonBySlug = (slug: string) => COMING_SOON.find((m) => m.slug === slug);
