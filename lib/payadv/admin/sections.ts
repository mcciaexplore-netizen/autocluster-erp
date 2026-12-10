/**
 * The sections of the back office (pure): what the hub at /payment-desk/admin lists, and which
 * organisation permission opens each. Sections owned by other screens are linked by address only.
 */
import type { PaPermission } from "../permissions";

export type SectionIcon = "building" | "hash" | "file" | "list" | "layers" | "map" | "badge" | "users" | "shield" | "flow" | "id" | "store" | "history";

export interface AdminSection {
  href: string;
  title: string;
  description: string;
  perm: PaPermission;
  icon: SectionIcon;
}

export const ADMIN_SECTIONS: AdminSection[] = [
  { href: "/payment-desk/admin/organisation", title: "Organisation", description: "Name, address, GSTIN, letterhead and logo, and the limits the Payment Desk works to.", perm: "org.settings", icon: "building" },
  { href: "/payment-desk/admin/request-types", title: "Request types", description: "Switch request types on or off, rename them and choose how their numbers start.", perm: "org.settings", icon: "hash" },
  { href: "/payment-desk/admin/documents", title: "Documents", description: "Which documents each request must have attached, and how many.", perm: "org.settings", icon: "file" },
  { href: "/payment-desk/admin/lists", title: "Dropdown lists", description: "The choices people pick from, such as the TDS percentages.", perm: "org.settings", icon: "list" },
  { href: "/payment-desk/admin/departments", title: "Departments", description: "The departments of your organisation and who heads each one.", perm: "org.settings", icon: "layers" },
  { href: "/payment-desk/admin/branches", title: "Branches", description: "The branches or offices of your organisation.", perm: "org.settings", icon: "map" },
  { href: "/payment-desk/admin/designations", title: "Designations", description: "The job titles used in the staff roster.", perm: "org.settings", icon: "badge" },
  { href: "/payment-desk/admin/members", title: "People", description: "Who can sign in to the Payment Desk, which roles each person has, and passwords.", perm: "org.users", icon: "users" },
  { href: "/payment-desk/admin/roles", title: "Roles", description: "What each role is allowed to do. Make your own roles or change the ready-made ones.", perm: "org.users", icon: "shield" },
  { href: "/payment-desk/admin/workflows", title: "Approval workflows", description: "Who has to approve a request, and in which order.", perm: "org.workflows", icon: "flow" },
  { href: "/payment-desk/staff", title: "Staff roster", description: "The people who submit requests, their departments and Recommending Authorities.", perm: "staff.manage", icon: "id" },
  { href: "/payment-desk/vendors", title: "Vendors", description: "Vendors and their bank accounts, and requests to add new vendors.", perm: "vendors.manage", icon: "store" },
  { href: "/payment-desk/admin/audit", title: "Audit log", description: "Who did what and when, for every request and every change here.", perm: "org.audit", icon: "history" },
  { href: "/payment-desk/admin/emails", title: "Email previews", description: "The emails the Payment Desk sends or would send, with their links.", perm: "org.settings", icon: "history" },
];

/** The sections a person with these permissions may open. */
export function sectionsFor(has: (perm: PaPermission) => boolean): AdminSection[] {
  return ADMIN_SECTIONS.filter((s) => has(s.perm));
}
