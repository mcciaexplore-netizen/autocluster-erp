/**
 * Settings' tabs and who may open each (no React, so the Settings page on the server and the tab strip in the
 * browser use the same list). The Settings menu item shows for anyone holding one of these permissions
 * (components/layout/nav.ts SETTINGS_PERMS), so /settings must send everyone without General to a tab they can open.
 */
import type { Permission } from "@/lib/auth/permissions";

export const SETTINGS_TABS: { href: string; label: string; perm: Permission }[] = [
  { href: "/settings", label: "General", perm: "settings.edit" },
  { href: "/settings/users", label: "Users", perm: "users.manage" },
  { href: "/settings/roles", label: "Roles", perm: "users.manage" },
  { href: "/settings/organisation", label: "Organisation", perm: "org.setup" },
  { href: "/settings/lists", label: "Lists", perm: "settings.edit" },
  { href: "/settings/modules", label: "Modules", perm: "settings.edit" },
  { href: "/settings/activity", label: "Activity log", perm: "users.manage" },
  { href: "/settings/website", label: "Website", perm: "crm.routing.view" },
  // One tab per module, holding its set-up screens (CRM: numbers and messages, lists, stages and owners, certificates and NDA).
  { href: "/settings/crm", label: "CRM", perm: "settings.edit" },
  { href: "/settings/quotations", label: "Quotations", perm: "settings.edit" },
  { href: "/settings/projects", label: "Projects", perm: "settings.edit" },
  { href: "/settings/lab", label: "Lab work", perm: "lab.settings" },
  { href: "/settings/invoicing", label: "Invoicing", perm: "invoicing.settings" },
  { href: "/settings/venues", label: "Venues", perm: "venues.view" },
  { href: "/settings/openings", label: "Job openings", perm: "openings.manage" },
  // One tab per module, holding its set-up screens.
  { href: "/settings/payment-desk", label: "Payment Desk", perm: "payadv.setup" },
  { href: "/settings/approvals", label: "Approvals", perm: "approvals.setup" },
  { href: "/settings/hr", label: "HR", perm: "hr.setup" },
  { href: "/settings/attendance", label: "Attendance", perm: "attendance.admin" },
  { href: "/settings/meals", label: "Meals", perm: "settings.edit" },
  { href: "/settings/connections", label: "Connections", perm: "settings.edit" },
];

/**
 * Where /settings should send someone who may not open General: their first tab, e.g. Job openings for HR, Website for
 * Marketing, Venues for a Venue manager. Null when they may open General (or no tab at all).
 */
export function settingsLanding(may: (p: Permission) => boolean): string | null {
  if (may("settings.edit")) return null;
  return SETTINGS_TABS.find((t) => t.href !== "/settings" && may(t.perm))?.href ?? null;
}
