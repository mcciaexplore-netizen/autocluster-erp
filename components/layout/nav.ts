import { can, type Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";
import { AudioLines, Building2, CalendarClock, ClipboardCheck, FileText, Handshake, Home, Package, ReceiptText, Settings, SquareKanban, Tags, Users, UsersRound, type LucideIcon } from "lucide-react";

/**
 * `short` is used in the phone bottom bar. `bar: true` items sit in the phone bottom bar;
 * the rest are under "More" there. The sidebar shows all of them in this order.
 */
export const NAV: { href: string; label: string; short?: string; icon: LucideIcon; bar?: boolean; perms: Permission[] }[] = [
  { href: "/", label: "Home", icon: Home, bar: true, perms: [] },
  { href: "/crm", label: "CRM", icon: Handshake, bar: true, perms: ["crm.view"] },
  { href: "/customers", label: "Customers", icon: Users, perms: ["customers.view"] },
  { href: "/quotations", label: "Quotations", icon: FileText, perms: ["quotes.view"] },
  { href: "/orders", label: "Orders & Billing", short: "Orders", icon: SquareKanban, bar: true, perms: ["orders.view"] },
  { href: "/planning", label: "Planning", icon: CalendarClock, perms: ["planning.view"] },
  { href: "/inventory", label: "Inventory", short: "Stock", icon: Package, bar: true, perms: ["inventory.view"] },
  { href: "/venues", label: "Venues", icon: Building2, perms: ["venues.view"] },
  { href: "/rate-card", label: "Rate Card", icon: Tags, perms: ["ratecard.view"] },
  { href: "/payment-desk", label: "Payment Desk", short: "Payments", icon: ReceiptText, perms: ["payadv.access", "payadv.platform"] },
  // Approval System (ported from the MCCIA App Hub): the forms are for everyone who signs in, so no permission is needed to see the menu item;
  // what a person sees inside is decided by the module's own roles (lib/approvals/host-adapter.ts).
  { href: "/approvals", label: "Approvals", short: "Approvals", icon: ClipboardCheck, perms: [] },
  // HR Studio (copied from the MCCIA HR Studio): everyone signed in to ERP1 can open it; what they see inside is their HR Studio access (owner, HR or employee).
  { href: "/hr", label: "HR", short: "HR", icon: UsersRound, perms: [] },
  { href: "/audio-translation", label: "Audio Translation", short: "Audio", icon: AudioLines, perms: ["audio.use"] },
  { href: "/settings", label: "Settings", icon: Settings, perms: ["settings.edit", "users.manage", "crm.routing.view", "venues.view", "openings.manage"] },
];

/** The menu for someone with these grants: only the areas they can view. */
export function navFor(grants: Grants): string[] {
  return NAV.filter((n) => !n.perms.length || n.perms.some((p) => can({ grants }, p))).map((n) => n.href);
}

export function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
