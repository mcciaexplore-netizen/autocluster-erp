/**
 * Module switches (Settings > Modules): an admin turns whole modules on or off. Off means hidden, never deleted: the module's
 * permissions are dropped from everyone's access while it is off (lib/auth/access.ts), so its menu entry, Settings tab, pages,
 * actions and APIs all disappear or refuse at once, and come back as they were when it is switched on again.
 * Settings (and Home) are always on. Plain module: safe in the browser, the server and scripts.
 */
import type { Permission } from "@/lib/auth/permissions";

export type ModuleKey =
  | "crm" | "customers" | "quotations" | "projects" | "lab" | "invoicing" | "orders" | "planning" | "inventory" | "ratecard"
  | "events" | "venues" | "openings" | "payment-desk" | "approvals" | "hr" | "attendance" | "audio" | "meals" | "organisation" | "purchase" | "maintenance" | "dashboard" | "admin" | "documents" | "training" | "incubation";

export interface ModuleInfo {
  key: ModuleKey;
  label: string;
  description: string;
  /** Its permissions: exact names, or a prefix ending in "." for all of them. */
  permissions: string[];
}

export const MODULES: ModuleInfo[] = [
  { key: "crm", label: "CRM", description: "Enquiries (website enquiries included), activities and follow-ups.", permissions: ["crm.", "insights.crm"] },
  { key: "customers", label: "Customers", description: "The customer list.", permissions: ["customers."] },
  { key: "quotations", label: "Quotations", description: "ACDRI's quotation sheet made from an enquiry, revisions, rate cards and discounts, the customer history, and the automatic Test Request Form.", permissions: ["quotes."] },
  { key: "projects", label: "Projects", description: "The Project board: a confirmed enquiry moves from Material in to Payment, with one timeline per project, the inward register, each department's plan, challans for outsourced jobs, and delivery.", permissions: ["projects."] },
  { key: "lab", label: "Lab work", description: "Feasibility forms, job cards, raw data sheets and test reports (one per sample), with sample retention, the outbox and each form's document-control details.", permissions: ["lab."] },
  { key: "invoicing", label: "Invoicing", description: "Sales orders from accepted quotations, proforma and tax invoices with GST, e-invoice details, credit and debit notes, payments received, dues and reminders, and the invoice outbox. Money in; Payment Desk is money out.", permissions: ["invoicing."] },
  { key: "maintenance", label: "Maintenance", description: "The equipment register, calibration with certificates and due dates, maintenance and breakdown requests, downtime, preventive schedules and AMC contracts.", permissions: ["maintenance."] },
  { key: "dashboard", label: "Management dashboard", description: "One page of cards for management: enquiries, quotations, projects, lab work, invoicing, purchase and stock, maintenance and approvals, by day, week, month, quarter, half-year, year or any dates. It only reads what the other modules already hold.", permissions: ["dashboard."] },
  { key: "admin", label: "Admin", description: "The Admin department's own records: tenants, spaces and agreements with every rent period kept, rent and electricity, space-wise expenses, housekeeping and security bills, and Admin maintenance requests.", permissions: ["admin."] },
  { key: "documents", label: "Documents & NABL", description: "Controlled documents with versions and approval, each lab's NABL scope with expiry reminders and the check on test reports, internal audits and non-conformities, and how much the ERP is used.", permissions: ["documents."] },
  { key: "training", label: "Skill Development", description: "Training programmes with approval, registration, attendance, feedback and certificates, the faculty and the committee, and the draft GST invoice or receipt of a paid programme.", permissions: ["training."] },
  { key: "incubation", label: "Incubation", description: "Incubatees with their profile, space, agreement and refundable deposit, a longer stay with approval, monthly rent bills, and service requests to other departments. Works with Admin's spaces and rent bill settings.", permissions: ["incubation."] },
  { key: "orders", label: "Orders & Billing", description: "Purchase orders, tickets, invoices and payments.", permissions: ["orders.", "insights.orders"] },
  { key: "planning", label: "Planning", description: "Machine bookings, jobs and Today on the shop floor.", permissions: ["planning.", "insights.planning"] },
  { key: "inventory", label: "Inventory", description: "Stock, items, suppliers and stock counts.", permissions: ["inventory.", "insights.inventory"] },
  { key: "purchase", label: "Purchase", description: "Vendors and their registration, purchase requests, vendor quotations and the price comparison statement, purchase orders and goods receipts.", permissions: ["purchase."] },
  { key: "ratecard", label: "Rate Card", description: "Lab service rates.", permissions: ["ratecard."] },
  { key: "events", label: "Events", description: "Events shown on the main website, and the page written for each.", permissions: ["events."] },
  { key: "venues", label: "Venues", description: "Hall and event bookings, from the website and the desk.", permissions: ["venues."] },
  { key: "openings", label: "Job openings", description: "The website's Careers page and the job applications from it.", permissions: ["openings.", "careers."] },
  { key: "payment-desk", label: "Payment Desk", description: "Payment and advance requests, approvals and finance.", permissions: ["payadv."] },
  { key: "approvals", label: "Approvals", description: "HR, spending and budget approvals.", permissions: ["approvals."] },
  { key: "hr", label: "HR", description: "HR Studio: employees, leave, attendance and payroll.", permissions: ["hr."] },
  { key: "attendance", label: "Attendance", description: "Check in and out from the phone (office location), leave, work from home, time sheets and HR's attendance screens.", permissions: ["attendance."] },
  { key: "audio", label: "Audio Translation", description: "Meeting recordings to transcripts, minutes and translations.", permissions: ["audio."] },
  { key: "organisation", label: "Organisation", description: "Department heads, the AGM and MD, ACDRI's 13 authority levels, who approves what (the approval table) and My approvals, where requests are decided.", permissions: ["org."] },
  { key: "meals", label: "Meals", description: "A link to the meal management app.", permissions: ["meals."] },
];

export const MODULE_KEYS = MODULES.map((m) => m.key);
export const isModuleKey = (v: string): v is ModuleKey => (MODULE_KEYS as string[]).includes(v);

/** The module a permission belongs to (null: always on, like Settings and Money). */
export function moduleOfPermission(p: string): ModuleKey | null {
  return MODULES.find((m) => m.permissions.some((x) => (x.endsWith(".") ? p.startsWith(x) : p === x)))?.key ?? null;
}

/** Access without the permissions of the modules that are switched off. */
export function withoutOffModules<G extends Partial<Record<Permission, unknown>>>(grants: G, off: readonly string[]): G {
  if (!off.length) return grants;
  const out = { ...grants };
  for (const p of Object.keys(out) as Permission[]) {
    const m = moduleOfPermission(p);
    if (m && off.includes(m)) delete out[p];
  }
  return out;
}

/** "AutoCluster go-live": only what AutoCluster uses at go-live is on (Settings stays on). */
export const AUTOCLUSTER_GO_LIVE_ON: ModuleKey[] = ["venues", "crm", "openings", "meals", "payment-desk", "approvals", "hr"];
export const PRESETS: { key: string; label: string; description: string; on: ModuleKey[] }[] = [
  { key: "autocluster", label: "AutoCluster go-live", description: "Venues (hall and event bookings), CRM (website enquiries), Job openings, Meals, Payment Desk, Approvals and HR. Everything else off.", on: AUTOCLUSTER_GO_LIVE_ON },
  { key: "all", label: "Everything on", description: "Every module on, except Orders & Billing: Invoicing replaces it, and the two can't both be on.", on: MODULE_KEYS.filter((k) => k !== "orders") },
];
export const offFor = (on: readonly ModuleKey[]): ModuleKey[] => MODULE_KEYS.filter((k) => !on.includes(k));

/**
 * Modules that go live together (decision 5, 19 Dec 2026): the first can't be on without the second. Quotations asks for approvals (a special
 * rate, a discount, a revised quotation) and they are decided in Organisation's My approvals, so with Organisation off nobody could decide them.
 */
export const MODULE_NEEDS: Partial<Record<ModuleKey, ModuleKey>> = { quotations: "organisation", lab: "projects", invoicing: "quotations", purchase: "organisation" };

/** Why a module needs another, when it is not about approvals. */
const NEED_WHY: Partial<Record<ModuleKey, string>> = { invoicing: "a sales order is made from an accepted quotation" };

const labelOf = (k: string) => MODULES.find((m) => m.key === k)?.label ?? k;

/**
 * Modules that replace each other (decision of 22 Dec 2026): Invoicing takes over from Orders & Billing, so the pair can never both be on. Orders &
 * Billing stays in the code, and stays off where Invoicing is used. Each pair is [the one that replaces, the one it replaces].
 */
export const MODULE_REPLACES: readonly (readonly [ModuleKey, ModuleKey])[] = [["invoicing", "orders"]];

/** The line under a module's switch when it replaces another, or is replaced by one; null for every other module. */
export function moduleReplaceNote(key: ModuleKey): string | null {
  for (const [mod, old] of MODULE_REPLACES) {
    if (key === mod) return `Replaces ${labelOf(old)}: the two can't both be on.`;
    if (key === old) return `Replaced by ${labelOf(mod)}: the two can't both be on.`;
  }
  return null;
}

/**
 * A plain-words refusal when this set of switched-on modules has two that replace each other, otherwise null. `wasOn` is what is saved now: when
 * one of the two is on already, the message names the one being switched on and asks for the other to go off first.
 */
export function moduleExclusionProblem(on: readonly ModuleKey[], wasOn: readonly ModuleKey[] = []): string | null {
  for (const [mod, old] of MODULE_REPLACES) {
    if (!on.includes(mod) || !on.includes(old)) continue;
    const m = labelOf(mod);
    const o = labelOf(old);
    const why = `${m} replaces ${o}, so they can't both be on.`;
    if (wasOn.includes(old) && !wasOn.includes(mod)) return `${m} can't be switched on while ${o} is on. ${why} Switch ${o} off first, or leave ${m} off.`;
    if (wasOn.includes(mod) && !wasOn.includes(old)) return `${o} can't be switched on while ${m} is on. ${why} Switch ${m} off first, or leave ${o} off.`;
    return `${m} and ${o} can't both be on. ${why} Switch one of them off.`;
  }
  return null;
}

/**
 * A plain-words refusal when this set of switched-on modules breaks a MODULE_NEEDS rule, otherwise null. `wasOn` is what is saved now: it tells
 * whether the person switched the needed module off (while the other is on) or the other one on (while the needed one is off).
 */
export function moduleDependencyProblem(on: readonly ModuleKey[], wasOn: readonly ModuleKey[] = []): string | null {
  for (const [mod, needs] of Object.entries(MODULE_NEEDS) as [ModuleKey, ModuleKey][]) {
    if (!on.includes(mod) || on.includes(needs)) continue;
    const m = labelOf(mod);
    const n = labelOf(needs);
    if (wasOn.includes(mod) && wasOn.includes(needs)) return `${n} can't be switched off while ${m} is on: ${NEED_WHY[mod] ?? `${m} asks for approvals, and they are decided in ${n}`}. Switch ${m} off first.`;
    return `${m} can't be switched on while ${n} is off: ${NEED_WHY[mod] ?? "approval requests would be raised and nobody could decide them"}. Switch ${n} on first, or leave ${m} off.`;
  }
  return null;
}

/** Every rule on the set of switches, in the order they are shown to the person: needs first, then replaces. */
export const moduleSetProblem = (on: readonly ModuleKey[], wasOn: readonly ModuleKey[] = []): string | null =>
  moduleDependencyProblem(on, wasOn) ?? moduleExclusionProblem(on, wasOn);

/**
 * The public website API: which modules each endpoint serves (by its path after /api/public/v1). The endpoint is refused
 * when every module listed is off; an empty list (ping, GST lookup) is always on. File uploads serve enquiries and job
 * applications, so they stay on while CRM or Job openings is on.
 */
export function modulesOfPublicPath(path: string): ModuleKey[] {
  if (/^\/(halls|hall-bookings|booking-rules)(\/|$)/.test(path)) return ["venues"];
  if (/^\/openings(\/|$)/.test(path)) return ["openings"];
  if (/^\/enquiries(\/|$)/.test(path)) return ["crm"];
  if (/^\/uploads(\/|$)/.test(path)) return ["crm", "openings"];
  return [];
}

/** True when this copy is the real ERP (APP_ENV=live: AWS). The Vercel demo and Previews are not. */
export const isLiveCopy = () => process.env.APP_ENV === "live";

/**
 * The modules that count as off, from Settings > Modules' stored lists. On the real ERP (live) a module the database has
 * never been asked about (not in `known`) is off too: a new module arrives switched off there, and only an admin switches
 * it on (Settings > Modules, which then records every module as known). Everywhere else only the "off" list counts, so
 * the Vercel demo keeps every new module on for testing.
 */
export function effectiveOff(row: { off?: readonly string[] | null; known?: readonly string[] | null } | undefined, live: boolean): ModuleKey[] {
  const off = new Set<string>(row?.off ?? []);
  const known = new Set<string>(row?.known ?? []);
  return MODULE_KEYS.filter((k) => off.has(k) || (live && !known.has(k)));
}
