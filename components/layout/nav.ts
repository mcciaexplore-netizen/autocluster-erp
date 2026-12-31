import { can, type Grants } from "@/lib/auth/can";
import type { Permission } from "@/lib/auth/permissions";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { AudioLines, BadgeCheck, Briefcase, Building2, Contact, LayoutDashboard, UtensilsCrossed, CalendarCheck, CalendarClock, CalendarDays, ClipboardCheck, FileCheck2, FileText, FlaskConical, FolderKanban, GraduationCap, Handshake, Home, Package, ReceiptIndianRupee, Rocket, ReceiptText, Settings, ShoppingCart, SquareKanban, Tags, Users, UsersRound, Wrench, type LucideIcon } from "lucide-react";

/** Who sees Settings in the menu: anyone with one of its tabs (components/users/settings-tabs.tsx). */
export const SETTINGS_PERMS: Permission[] = ["settings.edit", "users.manage", "documents.settings", "training.settings", "incubation.settings", "crm.routing.view", "venues.view", "openings.manage", "payadv.setup", "approvals.setup", "hr.setup", "attendance.admin", "org.setup", "lab.settings", "invoicing.settings", "purchase.settings", "purchase.import", "maintenance.settings", "dashboard.settings", "dashboard.targets", "admin.settings"];

/**
 * `short` is used in the phone bottom bar. `bar: true` items sit in the phone bottom bar;
 * the rest are under "More" there. The sidebar shows all of them in this order. One entry per module, for daily work:
 * each module's set-up screens are under Settings.
 */
export const NAV: { href: string; label: string; short?: string; icon: LucideIcon; bar?: boolean; perms: Permission[]; /** Not shown to anyone who holds one of these (they have a fuller screen of their own). */ hideWith?: Permission[]; /** Shown only to people who hold one of the perms in one of these departments (a right limited to own departments is true "anywhere" for every head of department). */ depts?: readonly string[] }[] = [
  { href: "/", label: "Home", icon: Home, bar: true, perms: [] },
  { href: "/crm", label: "CRM", icon: Handshake, bar: true, perms: ["crm.view"] },
  // Skill Development and others who only need to look up a company or contact: companies and contact people, nothing else.
  { href: "/customer-list", label: "Customer list", short: "Customers", icon: Contact, perms: ["crm.customer_list"], hideWith: ["crm.view"] },
  { href: "/customers", label: "Customers", icon: Users, perms: ["customers.view"] },
  { href: "/quotations", label: "Quotations", icon: FileText, perms: ["quotes.view"] },
  { href: "/projects", label: "Projects", icon: FolderKanban, perms: ["projects.view"] },
  { href: "/lab", label: "Lab work", icon: FlaskConical, perms: ["lab.view"] },
  { href: "/invoicing", label: "Invoicing", icon: ReceiptIndianRupee, perms: ["invoicing.view"] },
  { href: "/maintenance", label: "Maintenance", icon: Wrench, perms: ["maintenance.view"] },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, perms: ["dashboard.view"] },
  // Admin (Module 10): the Admin department, Accounts, the AGM and the MD. Rights of a head of department or an Assistant Manager are limited to their own departments, so only the Admin department counts.
  { href: "/admin", label: "Admin", icon: Briefcase, perms: ["admin.view"], depts: ADMIN_DEPT_CODES },
  // A head of department raises a maintenance request to the Admin department here without opening Admin (A6). The Admin department finds it in its own tab too.
  { href: "/admin-requests", label: "Admin requests", short: "Requests", icon: Wrench, perms: ["admin.request"] },
  { href: "/documents", label: "Documents & NABL", short: "Documents", icon: FileCheck2, perms: ["documents.view"] },
  { href: "/training", label: "Skill Development", short: "Training", icon: GraduationCap, perms: ["training.view"] },
  { href: "/incubation", label: "Incubation", icon: Rocket, perms: ["incubation.view"] },
  { href: "/my-approvals", label: "My approvals", short: "Approvals", icon: BadgeCheck, perms: ["org.requests"] },
  { href: "/orders", label: "Orders & Billing", short: "Orders", icon: SquareKanban, bar: true, perms: ["orders.view"] },
  { href: "/planning", label: "Planning", icon: CalendarClock, perms: ["planning.view"] },
  { href: "/inventory", label: "Inventory", short: "Stock", icon: Package, bar: true, perms: ["inventory.view"] },
  // Purchase: vendors, purchase requests, quotations and the PCS, purchase orders and goods receipts (tabs inside the area).
  { href: "/purchase", label: "Purchase", icon: ShoppingCart, perms: ["purchase.view"] },
  { href: "/venues", label: "Venues", icon: Building2, perms: ["venues.view"] },
  { href: "/rate-card", label: "Rate Card", icon: Tags, perms: ["ratecard.view"] },
  // Events: registered here, shown automatically on the main website's Events page (public feed /api/public/events, public page /website/events).
  { href: "/events", label: "Events", icon: CalendarDays, perms: ["events.view"] },
  { href: "/payment-desk", label: "Payment Desk", short: "Payments", icon: ReceiptText, perms: ["payadv.access", "payadv.platform"] },
  // Approval System: every role has approvals.use (the forms); what a person may do inside is the module's role, given by the approvals.*
  // permissions (lib/approvals/host-adapter.ts).
  { href: "/approvals", label: "Approvals", short: "Approvals", icon: ClipboardCheck, perms: ["approvals.use", "approvals.hr_approve", "approvals.spend_approve", "approvals.final", "approvals.view_all"] },
  // HR Studio: every role has hr.use; the HR Studio access level (owner, HR, employee) follows hr.setup / hr.manage (lib/hrstudio/sso.ts).
  { href: "/hr", label: "HR", short: "HR", icon: UsersRound, perms: ["hr.use", "hr.manage", "hr.setup"] },
  // Attendance (ported from the MCCIA App Hub): check in and out, leave, time. Everyone with the "Use Attendance" permission; HR gets more inside.
  { href: "/attendance", label: "Attendance", icon: CalendarCheck, perms: ["attendance.use", "attendance.admin"] },
  // Meals: opens the meal management app in a new tab once it is linked (Settings > Meals); until then the ERPOne Meals page.
  { href: "/meals", label: "Meals", icon: UtensilsCrossed, perms: ["meals.open"] },
  { href: "/audio-translation", label: "Audio Translation", short: "Audio", icon: AudioLines, perms: ["audio.use"] },
  { href: "/settings", label: "Settings", icon: Settings, perms: SETTINGS_PERMS },
];

/** The menu for someone with these grants: only the areas they can view, without the modules that are switched off. */
export function navFor(grants: Grants, hidden: readonly string[] = []): string[] {
  return NAV.filter((n) => !hidden.includes(n.href) && (!n.perms.length || n.perms.some((p) => can({ grants }, p, n.depts ? { dept: [...n.depts] } : {}))) && !n.hideWith?.some((p) => can({ grants }, p))).map((n) => n.href);
}

export function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
