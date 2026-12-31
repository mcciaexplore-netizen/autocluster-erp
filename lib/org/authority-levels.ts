/**
 * The 13 authority levels (Foundation). A level is a SET OF PERMISSIONS, not a job title: one person can hold several, and it is
 * given to a person like any role (Settings > Users). Each level is a role called "Level N: <name>" (lib/auth/permissions.ts
 * DEFAULT_ROLES builds the roles from this list), so Settings > Roles shows and edits them, and the approval table
 * (lib/org/approval-table.ts) refers to them by number.
 *
 * What each level may do comes from ACDRI's own answers. Where the work belongs to a module that is not built yet (purchase orders,
 * goods receipt, e-invoices, test reports...), the level carries no permission for it yet: that module adds its own permission to the
 * right level when it arrives. The doors every role opens, and seeing prices and costs (ACDRI: "yes" for all 13), are added for
 * every level in permissions.ts, so they are not repeated here.
 *
 * Plain data: no imports at run time, so permissions.ts can build its roles from it.
 */
import type { Permission } from "@/lib/auth/permissions";

export interface AuthorityLevel {
  /** 1 to 13: what the approval table and the database call it. */
  no: number;
  /** The name staff see in the approval table and lists. */
  name: string;
  /** The role's name (Settings > Roles). */
  roleName: string;
  /** Where this level works, in ACDRI's words (shown in the description). */
  works: string;
  /** What this level does, in plain words (the role's description). Under 200 characters. */
  summary: string;
  /** "Can only act on their own departments". */
  scopeOwnDepartments: boolean;
  /** Permissions on top of the doors and price views every level has. */
  permissions: Permission[];
}

const level = (no: number, name: string, works: string, summary: string, scopeOwnDepartments: boolean, permissions: Permission[]): AuthorityLevel => ({
  no,
  name,
  roleName: `Level ${no}: ${name}`,
  works,
  summary,
  scopeOwnDepartments,
  permissions,
});

/** Level 12 (AGM) and 13 (MD) see everything and change nothing; what they approve is set by the approval table. */
const SEE_EVERYTHING: Permission[] = [
  "crm.view", "customers.view", "quotes.view", "orders.view", "planning.view", "inventory.view", "ratecard.view", "venues.view", "crm.routing.view",
  "insights.crm", "insights.orders", "insights.planning", "insights.inventory", "approvals.view_all", "projects.view", "lab.view", "invoicing.view", "purchase.view", "maintenance.view",
];

/** The AGM and MD open the Management dashboard (Module 11). They see and change nothing else here (not even the spend they may see is theirs to set): the targets and budgets are set by Finance and the Admin role. */
const DASHBOARD_MANAGEMENT: Permission[] = ["dashboard.view", "dashboard.view_spend"];

/** The AGM and MD open Admin (Module 10) and see it; they change nothing there. A rent or electricity rate change comes to them through the approval table (row 21). */
const ADMIN_MANAGEMENT: Permission[] = ["admin.view", "training.view", "incubation.view"];

export const AUTHORITY_LEVELS: AuthorityLevel[] = [
  level(1, "Customer Support", "BDCO", "New enquiries, contacting customers and customer communication.", false,
    ["crm.view", "crm.edit", "customers.view", "customers.edit", "quotes.view", "quotes.trf", "ratecard.view", "projects.view", "projects.edit", "projects.steps", "lab.view", "lab.send", "invoicing.view", "invoicing.send"]),
  level(2, "Quotation", "BDCO", "Prepares and shares quotations, negotiates them and checks feasibility, in-house or outsourced.", false,
    ["crm.view", "crm.edit", "customers.view", "quotes.view", "quotes.edit", "quotes.status", "quotes.rates", "quotes.trf", "ratecard.view", "planning.view", "projects.view", "projects.edit", "projects.steps", "lab.view", "lab.feasibility"]),
  level(3, "ERP / Sales Order", "BDCO", "Checks the customer's PO against the quotation amount and makes the sales order.", false,
    ["crm.view", "crm.edit", "customers.view", "quotes.view", "orders.view", "orders.po", "planning.view", "projects.view", "projects.steps", "lab.view", "invoicing.view", "invoicing.so", "invoicing.raise", "invoicing.cancel"]),
  level(4, "HOD", "Own department", "Head of department: feasibility, follows won enquiries, deadlines, purchase and stock requests, planning, machine schedule, utilisation and report approval.", true,
    ["crm.view", "crm.edit", "customers.view", "quotes.view", "quotes.rates", "orders.view", "planning.view", "planning.book", "planning.blocks", "planning.operate", "planning.machines",
      "inventory.view", "inventory.use", "ratecard.view", "insights.crm", "insights.planning", "insights.inventory", "projects.view", "projects.edit", "projects.steps", "projects.plan", "projects.run",
      "lab.view", "lab.feasibility", "lab.prepare", "lab.review", "lab.authorise", "lab.send", "invoicing.view", "invoicing.cancel", "purchase.view", "purchase.request", "maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "dashboard.view", "admin.view", "admin.manage", "admin.request", "training.view", "incubation.view", "training.manage", "incubation.manage"]),
  level(5, "Assistant Manager", "Own department", "Responsibility after the HOD: feasibility, follows won enquiries, deadlines, utilisation, machine schedule and report approval.", true,
    ["crm.view", "crm.edit", "customers.view", "quotes.view", "orders.view", "planning.view", "planning.book", "planning.blocks", "inventory.view", "ratecard.view", "insights.planning", "projects.view", "projects.edit", "projects.steps", "projects.run", "lab.view", "lab.feasibility", "lab.review", "invoicing.view", "purchase.view", "maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "dashboard.view", "admin.view", "admin.manage", "training.view", "incubation.view", "training.manage", "incubation.manage"]),
  level(6, "Execution Team", "Own department", "Sees the plan and schedule, runs the project, records output, quality checks and utilisation, and the cost of materials used.", true,
    ["orders.view", "planning.view", "planning.operate", "inventory.view", "inventory.use_own_jobs", "ratecard.view", "insights.planning", "projects.view", "projects.steps", "projects.run", "lab.view", "lab.prepare", "maintenance.view"]),
  level(7, "Material Planning", "Store", "Material planning and management: inward and outward dispatch.", false,
    ["orders.view", "planning.view", "inventory.view", "inventory.receive", "projects.view", "projects.steps", "projects.material", "lab.view", "purchase.view", "maintenance.view"]),
  level(8, "Store", "Store", "Goods received (GRN) and inventory management.", false,
    ["orders.view", "planning.view", "inventory.view", "inventory.receive", "inventory.use", "inventory.adjust", "inventory.count", "inventory.items", "ratecard.view", "insights.inventory", "projects.view", "projects.steps", "projects.material", "lab.view", "purchase.view", "purchase.grn", "purchase.emergency", "purchase.import", "maintenance.view", "maintenance.manage"]),
  level(9, "Purchase", "Purchase", "All purchase management, outsourced work and its quality check, and vendor management.", false,
    ["orders.view", "planning.view", "inventory.view", "inventory.reorder", "inventory.suppliers", "ratecard.view", "projects.view", "projects.steps", "lab.view", "purchase.view", "purchase.vendors", "purchase.quotes", "purchase.po", "purchase.emergency", "maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.manage", "maintenance.amc"]),
  level(10, "Admin", "Admin", "Hall bookings, purchase and maintenance requests, AMCs, rate contracts and urgent buying or service requests.", false,
    ["venues.view", "venues.availability", "venues.bookings", "venues.bookings.approve", "inventory.view", "purchase.view", "purchase.request", "maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "maintenance.manage", "maintenance.amc", "admin.view", "admin.manage", "admin.request", "admin.rates", "training.view", "incubation.view"]),
  level(11, "Finance", "Accounts", "Sees sales orders; all invoices, credit and debit notes, e-invoice, GST, vendor registration, vendor payments and payments received.", false,
    ["crm.view", "crm.edit", "customers.view", "quotes.view", "orders.view", "orders.billing", "orders.payments", "orders.cancel", "planning.view", "inventory.view", "venues.view",
      "venues.payments.record", "payadv.finance", "ratecard.view", "insights.orders", "projects.view", "projects.steps", "lab.view",
      "invoicing.view", "invoicing.raise", "invoicing.notes", "invoicing.einvoice", "invoicing.payments", "invoicing.cancel", "invoicing.settings", "invoicing.override", "purchase.view", "dashboard.view", "dashboard.view_spend", "dashboard.targets", "admin.view", "training.view", "incubation.view", "incubation.money"]),
  level(12, "AGM", "All departments", "Sees everything; approves what the approval table gives to the AGM.", false, [...SEE_EVERYTHING, ...DASHBOARD_MANAGEMENT, ...ADMIN_MANAGEMENT]),
  level(13, "MD", "All departments", "Sees everything; approves what the approval table gives to the MD.", false, [...SEE_EVERYTHING, ...DASHBOARD_MANAGEMENT, ...ADMIN_MANAGEMENT]),
];

/** The level's number for a role name made from it ("Level 4: HOD" -> 4), or null. */
export const levelOfRoleName = (roleName: string): number | null => AUTHORITY_LEVELS.find((l) => l.roleName === roleName)?.no ?? null;

export const LEVEL_NUMBERS = AUTHORITY_LEVELS.map((l) => l.no);
export const isLevelNo = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= AUTHORITY_LEVELS.length;
export const levelName = (n: number): string => AUTHORITY_LEVELS.find((l) => l.no === n)?.name ?? `Level ${n}`;
