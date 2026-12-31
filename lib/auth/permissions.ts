/**
 * Every permission in the app, grouped by area, with a plain description for the Roles page
 * (brief section 3.2), and the default roles (section 3.1). Pure: used by the app, the scripts
 * and the tests.
 *
 * "scoped" permissions only work on jobs, machines and items of the person's own departments
 * when their role says "Can only act on their own departments". Viewing is never scoped, except
 * enquiries: such a person (e.g. an HOD) sees and works only their departments' enquiries and
 * the ones assigned to them.
 */
import { AUTHORITY_LEVELS } from "../org/authority-levels";

export const PERMISSIONS = {
  // General
  "actions.on_behalf": { area: "General", label: "Record work on behalf of others (change \"Done by\", and \"Who's working?\" on Today)" },
  // CRM
  "crm.view": { area: "CRM", label: "See enquiries and activities", scoped: true },
  "crm.edit": { area: "CRM", label: "Add and change enquiries, activities and follow-ups", scoped: true },
  "crm.delete": { area: "CRM", label: "Delete enquiries (and undo a delete)" },
  "crm.stages": { area: "CRM", label: "Change the pipeline stages" },
  "crm.import": { area: "CRM", label: "Import enquiries from Excel" },
  "crm.customer_list": { area: "CRM", label: "See the customer list only: companies and their contact people (no enquiries, stages or prices)" },
  "crm.routing.view": { area: "CRM", label: "See where website enquiries go (website routing)" },
  "crm.routing.edit": { area: "CRM", label: "Change where website enquiries go, and the website enquiry emails" },
  // Customers
  "customers.view": { area: "Customers", label: "See customers" },
  "customers.edit": { area: "Customers", label: "Add and change customers" },
  // Quotations
  "quotes.view": { area: "Quotations", label: "See quotations" },
  "quotes.edit": { area: "Quotations", label: "Create, change and send quotations" },
  "quotes.status": { area: "Quotations", label: "Mark quotations Accepted or Rejected" },
  "quotes.rates": { area: "Quotations", label: "Set customer rate cards, special rates and rate contracts" },
  "quotes.trf": { area: "Quotations", label: "Make, send and record Test Request Forms (and see the outbox)" },
  "quotes.witness": { area: "Quotations", label: "Change the witness charge: the percentage and what it is taken on (Settings > Quotations)" },
  // Projects
  "projects.view": { area: "Projects", label: "See the Project board, projects, timelines and plans" },
  "projects.edit": { area: "Projects", label: "Open a project, change its promise date, put it on hold, ask to cancel it" },
  "projects.steps": { area: "Projects", label: "Mark project steps done or move them back (the steps their level owns)" },
  "projects.plan": { area: "Projects", label: "Change a department's plan (only the head of that department)", scoped: true },
  "projects.run": { area: "Projects", label: "Start a test, and ask for a change to a plan", scoped: true },
  "projects.material": { area: "Projects", label: "Record material in, challans and deliveries" },
  // Lab work (Module 6): feasibility forms, job cards, raw data sheets and test reports
  "lab.view": { area: "Lab work", label: "See feasibility forms, job cards, data sheets and test reports" },
  "lab.feasibility": { area: "Lab work", label: "Make and fill in feasibility forms", scoped: true },
  "lab.prepare": { area: "Lab work", label: "Prepare job cards, data sheets and test reports (the Execution team), and ask to change a report after it is authorised", scoped: true },
  "lab.review": { area: "Lab work", label: "Check feasibility forms, job cards and data sheets (the Assistant Manager)", scoped: true },
  "lab.authorise": { area: "Lab work", label: "Approve feasibility forms, job cards and data sheets, reopen a job card for rework, record sample disposal (the HOD). Issuing a report is for the department's head (or its alternate signatory) only", scoped: true },
  "lab.send": { area: "Lab work", label: "Send an issued test report to the customer (the outbox). Issuing it is for the department's head only", scoped: true },
  "lab.settings": { area: "Lab work", label: "Set up Lab work: document-control details, lists, data sheet templates, report numbers, sign-off roles (Settings > Lab work)" },
  // Invoicing (Module 7): sales orders, tax invoices, credit and debit notes, payments received. Money in; Payment Desk is money out.
  "invoicing.view": { area: "Invoicing", label: "See sales orders, invoices, credit and debit notes, payments received and what is due (a head of department sees only their own departments' invoices)", scoped: true },
  "invoicing.so": { area: "Invoicing", label: "Make and change sales orders from accepted quotations, and track purchase orders (Level 3)", scoped: true },
  "invoicing.raise": { area: "Invoicing", label: "Make proforma and tax invoices, raise them, and send an invoice with its test reports (Levels 3 and 11)", scoped: true },
  "invoicing.notes": { area: "Invoicing", label: "Make credit and debit notes against an invoice (Finance)" },
  "invoicing.einvoice": { area: "Invoicing", label: "Enter and change the e-invoice details of a raised invoice: IRN, ACK number, QR text, e-way bill (Finance)" },
  "invoicing.payments": { area: "Invoicing", label: "Record payments received, follow up dues and send reminders (Finance)" },
  "invoicing.send": { area: "Invoicing", label: "Send an invoice together with its test reports (put the email in the outbox and mark it sent): Customer Support and Finance" },
  "invoicing.cancel": { area: "Invoicing", label: "Ask to cancel a sales order or an invoice (needs approval)", scoped: true },
  "invoicing.settings": { area: "Invoicing", label: "Set up Invoicing: institute details, numbers, GST, tax codes, texts, copies, reminders (Settings > Invoicing)" },
  "invoicing.override": { area: "Invoicing", label: "Go past a purchase order balance or a credit note limit, with a reason (Finance)" },

  // Purchase (Module 8): vendors, purchase requests, vendor quotations and the PCS, purchase orders and goods receipts
  "purchase.view": { area: "Purchase", label: "See vendors, purchase requests, quotations and PCS, purchase orders and goods receipts" },
  "purchase.request": { area: "Purchase", label: "Make purchase requests and ask for them to be approved, and ask for a change to a purchase order", scoped: true },
  "purchase.vendors": { area: "Purchase", label: "Register vendors, keep their details, services and agreements, and deactivate them" },
  "purchase.quotes": { area: "Purchase", label: "Record vendor quotations and make the price comparison statement (PCS)" },
  "purchase.po": { area: "Purchase", label: "Make purchase orders, ask for them to be approved, and put them in the outbox" },
  "purchase.grn": { area: "Purchase", label: "Record goods received against a purchase order, accept or reject them, and ask to reverse a receipt" },
  "purchase.emergency": { area: "Purchase", label: "Record an emergency goods receipt without a purchase order (up to the limit)" },
  "purchase.import": { area: "Purchase", label: "Import the item master from Excel (Settings > Purchase)" },
  "purchase.settings": { area: "Purchase", label: "Set up Purchase: number patterns, minimum suppliers, PCS limit, budget guidance, reminders (Settings > Purchase)" },
  // Maintenance and calibration (Module 9)
  "maintenance.view": { area: "Maintenance", label: "See machines, calibration due dates, maintenance requests and AMC contracts (a head of department sees only their own departments' requests)", scoped: true },
  "maintenance.equipment": { area: "Maintenance", label: "Add, change and retire machines in the equipment register", scoped: true },
  "maintenance.calibration": { area: "Maintenance", label: "Record and void calibrations, with the certificate", scoped: true },
  "maintenance.request": { area: "Maintenance", label: "Raise maintenance and breakdown requests for their department's machines", scoped: true },
  "maintenance.manage": { area: "Maintenance", label: "Assign, work on and close requests; record machine downtime and preventive maintenance schedules" },
  "maintenance.amc": { area: "Maintenance", label: "AMC contracts: add and change them, see their amounts and files, record visits" },
  "maintenance.settings": { area: "Maintenance", label: "Set up Maintenance: equipment ID pattern, calibration interval, reminder days, hard-block policy (Settings > Maintenance)" },
  // Management dashboard (Module 11). Each card follows the rights of the module it reads; these only open the page, set the targets and the financial year.
  "dashboard.view": { area: "Management dashboard", label: "Open the Management dashboard (each card still follows the rights of the module it reads)" },
  "dashboard.targets": { area: "Management dashboard", label: "Set the targets and budgets for each department and for ACDRI as a whole" },
  "dashboard.view_spend": { area: "Management dashboard", label: "See Purchase spend (paid through the Payment Desk, totals only), budgets and expenditure targets on the dashboard" },
  "dashboard.settings": { area: "Management dashboard", label: "Set up the dashboard: the month the financial year starts (Settings > Dashboard)" },
  // Admin (Module 10, part 1): the Admin department's records. A head of department or an Assistant Manager holds these only for their own department, so only the Admin department's heads use them.
  "admin.view": { area: "Admin", label: "Open Admin: tenants, spaces, agreements, rent and electricity, expenses, bills and maintenance requests", scoped: true },
  "admin.manage": { area: "Admin", label: "Add and change tenants, spaces and agreements, record meter readings and space-wise expenses", scoped: true },
  "admin.request": { area: "Admin", label: "Raise a maintenance request to the Admin department (a head of department) and see the requests you raised" },
  "admin.rates": { area: "Admin", label: "Ask to change a rent or electricity rate (it goes through the approval table: Admin asks, the HR and Admin head approves, then the MD)" },
  "admin.settings": { area: "Admin", label: "Set up Admin: when agreement-expiry reminders go out and the yearly rent increase (Settings > Admin)" },
  // Documents and NABL (Module 11). What a person sees is decided in db/documents-access.ts: their own departments' documents and the common ones. The
  // Quality Manager named in Settings > Documents manages the module without needing a right of their own.
  "documents.view": { area: "Documents & NABL", label: "Open Documents & NABL: the current documents of their own departments and the common ones, and the NABL scope" },
  "documents.manage": { area: "Documents & NABL", label: "Manage Documents & NABL like the Quality Manager: register and withdraw documents, see every version, the NABL scope, audits and the usage page" },
  "documents.settings": { area: "Documents & NABL", label: "Set up Documents & NABL: the Quality Manager, document types, the printed words and the reminder days (Settings > Documents)" },
  // Skill Development (Module 10). Rights limited to own departments count only in the Skill Development department (lib/training/access.ts).
  "training.view": { area: "Skill Development", label: "Open Skill Development: programmes, registrations, attendance, feedback, certificates, faculty and committee", scoped: true },
  "training.manage": { area: "Skill Development", label: "Run training programmes: make them and send them for approval, register people, mark attendance, record feedback, give certificates, start invoices and record receipts", scoped: true },
  "training.settings": { area: "Skill Development", label: "Set up Skill Development: feedback questions, GST, certificate wording, and the faculty (Settings > Skill Development)" },
  // Incubation (Module 10). Rights limited to own departments count only in the Incubation department, except for the service requests sent to a department (lib/incubation/access.ts).
  "incubation.view": { area: "Incubation", label: "Open Incubation: incubatees, agreements, deposits, rent bills and service requests (another department sees only the requests sent to it)", scoped: true },
  "incubation.manage": { area: "Incubation", label: "Run Incubation: incubatees, agreements, longer stays, draft rent bills and service requests (another department works only on the requests sent to it)", scoped: true },
  "incubation.money": { area: "Incubation", label: "Record an incubatee's security deposit received and refunded" },
  "incubation.settings": { area: "Incubation", label: "Set up Incubation: who bills the incubatees, the stages and the service list (Settings > Incubation)" },
  // Orders & Billing
  "orders.view": { area: "Orders & Billing", label: "See the Orders board and tickets" },
  "orders.po": { area: "Orders & Billing", label: "Add purchase orders" },
  "orders.billing": { area: "Orders & Billing", label: "Upload invoices and billing exports" },
  "orders.payments": { area: "Orders & Billing", label: "Record payments, reminders and follow-ups" },
  "orders.cancel": { area: "Orders & Billing", label: "Cancel tickets and move them back" },
  "orders.amounts": { area: "Orders & Billing", label: "See the amounts on the Orders board: ticket values, purchase orders, invoices and payments" },
  // Planning
  "planning.view": { area: "Planning", label: "See the timeline, jobs, machines and Today" },
  "planning.book": { area: "Planning", label: "Book, move and cancel machine time; change job details", scoped: true },
  "planning.blocks": { area: "Planning", label: "Block machine time and mark breakdowns", scoped: true },
  "planning.operate": { area: "Planning", label: "Start, pause, finish and hand over jobs (Today)", scoped: true },
  "planning.machines": { area: "Planning", label: "Add and change machines, working hours and holidays", scoped: true },
  // Inventory
  "inventory.view": { area: "Inventory", label: "See stock, items, suppliers and records" },
  "inventory.receive": { area: "Inventory", label: "Receive stock", scoped: true },
  "inventory.use": { area: "Inventory", label: "Use stock for jobs and internal use", scoped: true },
  "inventory.use_own_jobs": { area: "Inventory", label: "Record materials for their own jobs only", scoped: true },
  "inventory.adjust": { area: "Inventory", label: "Adjust stock and reverse records", scoped: true },
  "inventory.count": { area: "Inventory", label: "Run stock counts", scoped: true },
  "inventory.reorder": { area: "Inventory", label: "Send orders to suppliers" },
  "inventory.items": { area: "Inventory", label: "Add and change items, categories and units" },
  "inventory.suppliers": { area: "Inventory", label: "Add and change suppliers" },
  // Venues
  "venues.view": { area: "Venues", label: "See the Venues calendar and halls" },
  "venues.availability": { area: "Venues", label: "Set up halls and rates; block, hold or re-price dates" },
  "venues.settings": { area: "Venues", label: "Change the booking rules and emails (Settings > Venues)" },
  "venues.bookings": { area: "Venues", label: "Make phone and walk-in bookings; extend holds, cancel, mark completed, send payment links" },
  "venues.bookings.approve": { area: "Venues", label: "Approve or decline booking requests (not together with recording payments)" },
  "venues.payments.record": { area: "Venues", label: "Record venue payments and refunds (not together with approving bookings)" },

  "openings.manage": { area: "Website", label: "Add, publish and retire job openings (the website's Careers page)" },
  "careers.applications": { area: "Website", label: "See job applications from the website's Careers page, with their CVs, and set their status" },
  // Rate Card
  "ratecard.view": { area: "Rate Card", label: "See the Rate Card" },
  "ratecard.rates": { area: "Rate Card", label: "Change rates and switch services on or off" },
  "ratecard.time_materials": { area: "Rate Card", label: "Change time needed and materials lists" },
  // Events
  "events.view": { area: "Events", label: "See the events" },
  "events.edit": { area: "Events", label: "Register, change, cancel and delete events, write their website pages, and choose which show on the website" },
  // Insights
  "insights.crm": { area: "Insights", label: "CRM Insights" },
  "insights.orders": { area: "Insights", label: "Orders and money Insights" },
  "insights.planning": { area: "Insights", label: "Planning Insights" },
  "insights.inventory": { area: "Insights", label: "Inventory Insights" },
  // Money
  "money.sale_prices": { area: "Money", label: "See sale prices: rates, quotation and ticket values, kept after materials, earnings" },
  "money.stock_costs": { area: "Money", label: "See stock costs: purchase rates, average cost, stock value" },
  // Payment Desk: what a person may do INSIDE their organisation is set by the organisation's own roles (lib/payadv/permissions.ts)
  "payadv.access": { area: "Payment Desk", label: "Use the Payment Desk (the person must also belong to an organisation)" },
  "payadv.authority": { area: "Payment Desk", label: "Recommend, send back or reject requests, as Recommending Authority or on an approval level" },
  "payadv.finance": { area: "Payment Desk", label: "Finance: receive, verify and pay requests (bank transfer and cash), refunds, exports, vendors and staff" },
  "payadv.setup": { area: "Payment Desk", label: "Set up the organisation: details, people, roles, workflows, lists and audit (Settings > Payment Desk)" },
  "payadv.platform": { area: "Payment Desk", label: "Create and manage Payment Desk organisations and their first administrators" },
  // Approvals: what a person may do inside is the Approval System's own role; these give it from here (lib/approvals/host-adapter.ts)
  "approvals.use": { area: "Approvals", label: "Fill in approval forms and follow their own requests" },
  "approvals.hr_approve": { area: "Approvals", label: "HR approver: decide HR requests (the levels are set in Settings > Approvals)" },
  "approvals.spend_approve": { area: "Approvals", label: "Spending approver: decide spending and budget requests (the levels are set in Settings > Approvals)" },
  "approvals.final": { area: "Approvals", label: "Final approver: give the last approval, and set the spending budgets" },
  "approvals.view_all": { area: "Approvals", label: "See every approval request, without changing them" },
  "approvals.setup": { area: "Approvals", label: "Set up approvals: forms, categories, departments, access, watching, imports (Settings > Approvals)" },
  // HR Studio: the person's HR Studio access level (owner, HR, employee) follows these (lib/hrstudio/sso.ts)
  "hr.use": { area: "HR", label: "Open HR Studio: their own profile, leave, attendance and requests" },
  "hr.manage": { area: "HR", label: "Run HR: employees, leave, attendance, payroll, documents" },
  "hr.setup": { area: "HR", label: "Set up HR Studio: company details, departments, leave types, team access (Settings > HR)" },
  // Audio Translation
  "audio.use": { area: "Audio Translation", label: "Use Audio Translation (record or upload a meeting, then create the transcript, minutes, report, brief and translations)" },
  // Meals: a link to the organisation's meal management app (Settings > Meals)
  "meals.open": { area: "Meals", label: "Open Meals (the meal management app, in a new tab)" },
  // Attendance (ported from the App Hub). "attendance.use" is the App Hub's Attendance application (staff: check in and out, leave, work from
  // home, regularization, comp-off, time, requests; managers decide the requests sent to them); "attendance.admin" is its HR admin (Attendance Admin).
  // The App Hub's super admin is ERP1's Admin role (users.manage): it implies both.
  "attendance.use": { area: "Attendance", label: "Use Attendance: check in and out, apply for leave and other requests, log time, decide requests sent to them" },
  "attendance.admin": { area: "Attendance", label: "Run Attendance as HR: today board, people, leave and time trackers, reports, settings and HR approvals" },
  // Organisation (Foundation): who heads each department, the AGM and MD, and who approves what (Settings > Organisation)
  "org.requests": { area: "Organisation", label: "My approvals: see and decide the approval requests asked of them, and ask for one" },
  "org.setup": { area: "Organisation", label: "Set up the organisation: department heads, the AGM and MD, who approves what, and the emergency goods receipt limit (Settings > Organisation)" },
  // Admin
  "settings.edit": { area: "Settings", label: "Change settings (organisation, lists, working hours)" },
  "users.manage": { area: "Settings", label: "Manage users, roles and the activity log" },
} as const satisfies Record<string, { area: string; label: string; scoped?: boolean }>;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];
export const isScoped = (p: Permission) => "scoped" in PERMISSIONS[p] && PERMISSIONS[p].scoped === true;
export const AREAS = [...new Set(ALL_PERMISSIONS.map((p) => PERMISSIONS[p].area))];

/** No role may hold both (the website's hard rule): whoever approves a booking doesn't record its payment. */
export const SPLIT_PAIR: [Permission, Permission] = ["venues.bookings.approve", "venues.payments.record"];
export const SPLIT_MESSAGE = "A role can't both approve venue bookings and record their payments. Keep these in separate roles.";

/** The Admin role always keeps these. */
export const ADMIN_LOCKED: Permission[] = ["users.manage", "settings.edit"];

const VIEW_ALL: Permission[] = ["crm.view", "customers.view", "quotes.view", "orders.view", "planning.view", "inventory.view", "ratecard.view"];
const INSIGHTS_ALL: Permission[] = ["insights.crm", "insights.orders", "insights.planning", "insights.inventory"];
/** Every role may open the Payment Desk. What a person can do there is set by the organisation they belong to. */
const PAYDESK_DOOR: Permission = "payadv.access";
/** Every role may open Audio Translation. An Admin can untick it for a role under Settings > Roles. */
const AUDIO_DOOR: Permission = "audio.use";
/** Every role may fill in approval forms and open HR Studio (their own profile and requests). */
const APPROVALS_DOOR: Permission = "approvals.use";
const HR_DOOR: Permission = "hr.use";
/** Every role may see the events; registering them and writing their pages is for Admin and Manager (a role can be given "events.edit" in Settings > Roles). */
const EVENTS_SEE: Permission = "events.view";
/** Attendance: everyone is an employee, so every default role can use it (check in, leave, time); Admin and HR also run it. */
const ATTENDANCE_DOOR: Permission = "attendance.use";
/** The doors to the modules every role opens. */
/** Every role opens My approvals (the approval table decides what a person may approve). */
const FLOW_DOOR: Permission = "org.requests";
/** Every member of staff reads the documents of their own department and the common ones (Module 11). */
const DOCUMENTS_DOOR: Permission = "documents.view";
const MODULE_DOORS: Permission[] = [PAYDESK_DOOR, AUDIO_DOOR, APPROVALS_DOOR, HR_DOOR, EVENTS_SEE, ATTENDANCE_DOOR, FLOW_DOOR, DOCUMENTS_DOOR];
const pick = (prefix: string) => ALL_PERMISSIONS.filter((p) => p.startsWith(prefix));

export interface DefaultRole {
  name: string;
  description: string;
  scopeOwnDepartments: boolean;
  permissions: Permission[];
  /** 1 to 13 for ACDRI's authority levels (lib/org/authority-levels.ts); a role that is not one has none. */
  authorityLevel?: number;
}

/** Every one of the 13 authority levels sees prices and costs (ACDRI: "yes" for all 13). */
const PRICE_VIEWS: Permission[] = ["money.sale_prices", "money.stock_costs"];

/** Section 3.1. */
/**
 * Everyone who sees sale prices sees the amounts on Orders & Billing too, except Store: Store keeps the prices it has (Issue #67, #68) but
 * not the customer billing amounts (Pratham's list, item 7). db/manual/2026-12-orders-amounts.sql gives the same to existing databases.
 */
const withOrdersAmounts = (r: DefaultRole): DefaultRole =>
  r.permissions.includes("money.sale_prices") && r.name !== "Store" && r.authorityLevel !== 8 && !r.permissions.includes("orders.amounts") ? { ...r, permissions: [...r.permissions, "orders.amounts"] } : r;

export const DEFAULT_ROLES: DefaultRole[] = ([
  { name: "Admin", description: "Everything, including users, roles and settings (except recording venue payments, which Accounts does).", scopeOwnDepartments: false, permissions: ALL_PERMISSIONS.filter((p) => p !== "inventory.use_own_jobs" && p !== "venues.payments.record") },
  {
    name: "Manager",
    description: "Runs the work: everything except users, roles and settings.",
    scopeOwnDepartments: false,
    permissions: ["actions.on_behalf", ...pick("crm.").filter((p) => p !== "crm.customer_list" && p !== "crm.delete"), "customers.view", "customers.edit", ...pick("quotes.").filter((p) => p !== "quotes.witness"), ...pick("projects."), ...pick("lab.").filter((p) => p !== "lab.settings"), ...pick("maintenance.").filter((p) => p !== "maintenance.settings"), "dashboard.view", ...pick("invoicing.").filter((p) => p !== "invoicing.settings" && p !== "invoicing.override"), ...pick("orders."), ...pick("planning."), ...pick("inventory.").filter((p) => p !== "inventory.use_own_jobs"), ...pick("purchase.").filter((p) => p !== "purchase.settings"), ...pick("ratecard."), ...pick("venues.").filter((p) => p !== "venues.payments.record"), "openings.manage", ...INSIGHTS_ALL, "money.sale_prices", "money.stock_costs", ...MODULE_DOORS, "payadv.authority", "approvals.hr_approve", "approvals.spend_approve", "hr.manage", "events.edit"],
  },
  {
    name: "Sales",
    description: "Enquiries, customers and quotations. Sees the Orders board and Planning.",
    scopeOwnDepartments: false,
    permissions: ["crm.view", "crm.edit", "crm.import", "customers.view", "customers.edit", "quotes.view", "quotes.edit", "quotes.status", "quotes.trf", "orders.view", "planning.view", "venues.view", "ratecard.view", "insights.crm", "money.sale_prices", "projects.view", "lab.view", "projects.edit", "projects.steps", "invoicing.view", ...MODULE_DOORS],
  },
  {
    name: "Accounts",
    description: "Purchase orders, invoices, payments and reminders. Sees everything else.",
    scopeOwnDepartments: false,
    permissions: ["crm.view", "customers.view", "quotes.view", ...pick("orders."), ...pick("invoicing.").filter((p) => p !== "invoicing.override"), "planning.view", "inventory.view", "purchase.view", "venues.view", "venues.payments.record", "ratecard.view", "insights.orders", "money.sale_prices", "money.stock_costs", "projects.view", "lab.view", "projects.steps", ...MODULE_DOORS, "payadv.finance", "dashboard.view", "dashboard.view_spend", "dashboard.targets", "admin.view", "training.view", "incubation.view", "incubation.money"],
  },
  {
    name: "Planner",
    description: "Plans machine time and jobs in their departments. Uses stock and sets time and materials.",
    scopeOwnDepartments: true,
    permissions: ["customers.view", "quotes.view", "orders.view", ...pick("planning."), "inventory.view", "inventory.use", "ratecard.view", "ratecard.time_materials", "insights.planning", "projects.view", "lab.view", "maintenance.view", ...MODULE_DOORS],
  },
  {
    name: "Operator",
    description: "Today: starts, pauses and finishes jobs in their departments, and records materials for them.",
    scopeOwnDepartments: true,
    permissions: ["planning.view", "planning.operate", "inventory.use_own_jobs", ...MODULE_DOORS],
  },
  {
    name: "Store",
    description: "Stock: receiving, use, counts, orders, items and suppliers. Sees stock values.",
    scopeOwnDepartments: false,
    permissions: ["orders.view", "planning.view", ...pick("inventory.").filter((p) => p !== "inventory.use_own_jobs"), "ratecard.view", "insights.inventory", "money.stock_costs", "projects.view", "lab.view", "projects.steps", "projects.material", "purchase.view", "purchase.grn", "purchase.emergency", "purchase.import", "maintenance.view", "maintenance.manage", ...MODULE_DOORS],
  },
  { name: "Viewer", description: "Sees everything, changes nothing.", scopeOwnDepartments: false, permissions: [...VIEW_ALL, "crm.routing.view", "venues.view", ...INSIGHTS_ALL, "money.sale_prices", "money.stock_costs", "projects.view", "lab.view", "invoicing.view", "purchase.view", "maintenance.view", ...MODULE_DOORS, "approvals.view_all"] },
  // From the website's roles (WEBSITE-BACKOFFICE-MAP.md section 5).
  {
    name: "Marketing",
    description: "Website and other enquiries for all departments, and where website enquiries go.",
    scopeOwnDepartments: false,
    permissions: ["crm.view", "crm.edit", "crm.import", "crm.routing.view", "customers.view", "customers.edit", "quotes.view", "venues.view", "openings.manage", "insights.crm", ...MODULE_DOORS],
  },
  {
    name: "HOD",
    description: "Head of department: sees and works only their departments' enquiries (and ones assigned to them).",
    scopeOwnDepartments: true,
    permissions: ["crm.view", "crm.edit", "customers.view", "quotes.view", "projects.view", "lab.view", "lab.feasibility", "lab.prepare", "lab.review", "lab.authorise", "invoicing.view", "invoicing.cancel", "purchase.view", "purchase.request", "maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "dashboard.view", ...MODULE_DOORS],
  },
  {
    name: "Venue manager",
    description: "Hall and venue bookings: halls, rates and dates. Sees enquiries and works the ones about venues.",
    scopeOwnDepartments: false,
    permissions: ["crm.view", "crm.edit", "customers.view", "venues.view", "venues.availability", "venues.bookings", "venues.bookings.approve", ...MODULE_DOORS],
  },
  {
    name: "Training coordinator",
    description: "Training programmes and certificates. Sees enquiries and works the ones about training.",
    scopeOwnDepartments: false,
    permissions: ["crm.view", "crm.edit", "customers.view", ...MODULE_DOORS],
  },
  {
    name: "HR",
    description: "People: runs HR Studio, the job openings on the website and the careers applications that come in.",
    scopeOwnDepartments: false,
    // No CRM and no Customers (Issue #79): only authority Levels 2, 3 and 11 edit the CRM. db/manual/2026-12-hr-no-crm.sql removes the old grants from existing databases.
    permissions: ["openings.manage", "careers.applications", ...MODULE_DOORS, "hr.manage", "approvals.hr_approve", "attendance.admin"],
  },
  // ACDRI's 13 authority levels: sets of permissions, so one person can hold several (lib/org/authority-levels.ts).
  ...AUTHORITY_LEVELS.map((l): DefaultRole => ({
    name: l.roleName,
    description: `${l.summary} Works in: ${l.works}.`,
    scopeOwnDepartments: l.scopeOwnDepartments,
    permissions: [...new Set<Permission>([...MODULE_DOORS, ...PRICE_VIEWS, ...l.permissions])],
    authorityLevel: l.no,
  })),
] satisfies DefaultRole[]).map(withOrdersAmounts);
