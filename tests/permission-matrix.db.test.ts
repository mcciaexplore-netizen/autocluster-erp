/**
 * The permission matrix (section 12): every server action and every route, called as every
 * default role, is allowed or refused exactly as section 3.1 says.
 *
 * - ROLE_TABLE is section 3.1 written out by hand (it does not read DEFAULT_ROLES), so a change to
 *   the default roles that breaks 3.1 fails here.
 * - The lists of actions and routes are read from the files, and every one must be in NEEDS (or in
 *   EXEMPT, with the reason): a new action or route can't be missed.
 * - "Refused" means the permission check said no; anything else (saved, or a "please check the
 *   details" answer to the empty test input) means the permission check let it through.
 */
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureDefaultRoles } from "@/db/role-writer";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ALL_PERMISSIONS, DEFAULT_ROLES, type Permission } from "@/lib/auth/permissions";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
// Partial: the Attendance routes use the real NextResponse and NextRequest.
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

// ---- Section 3.1, written out ------------------------------------------------------------------
const VIEW_ALL: Permission[] = ["crm.view", "customers.view", "quotes.view", "orders.view", "planning.view", "inventory.view", "ratecard.view"];
const INSIGHTS: Permission[] = ["insights.crm", "insights.orders", "insights.planning", "insights.inventory"];
const ORDERS_FULL: Permission[] = ["orders.view", "orders.po", "orders.billing", "orders.payments", "orders.cancel"];
const PLANNING_FULL: Permission[] = ["planning.view", "planning.book", "planning.blocks", "planning.operate", "planning.machines"];
const INVENTORY_FULL: Permission[] = ["inventory.view", "inventory.receive", "inventory.use", "inventory.adjust", "inventory.count", "inventory.reorder", "inventory.items", "inventory.suppliers"];
// Every role may open the Payment Desk; inside it, the person's organisation role decides (tests/payadv-*.db.test.ts).
const PAYDESK: Permission[] = ["payadv.access"];
// Audio Translation (the meeting-documentation tool) is open to every default role, so every role
// has this one permission. An admin can untick it per role under Settings > Roles.
const AUDIO: Permission = "audio.use";
// Every role fills in approval forms and opens HR Studio (their own profile); the module roles above that come from approvals.* and hr.*.
// Every role may see the events (Admin and Manager also register them). Attendance: every default role uses it (HR and Admin also run it).
// org.requests: raising and deciding approval requests (My approvals); what a person may ask for or approve comes from the approval table.
const DOORS: Permission[] = ["approvals.use", "hr.use", "events.view", "attendance.use", "org.requests", "documents.view"];
// What all 13 authority levels have on top of their own work: the doors, the Payment Desk door, Audio Translation, and seeing prices and costs.
const EVERY_LEVEL: Permission[] = ["money.sale_prices", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS];
const LEVEL_SEES_ALL: Permission[] = ["projects.view", "lab.view", "invoicing.view", "maintenance.view", "crm.view", "customers.view", "quotes.view", "orders.view", "planning.view", "inventory.view", "ratecard.view", "venues.view", "crm.routing.view", ...INSIGHTS, "approvals.view_all", "purchase.view"];
// Lab work (Module 6): lab.view opens the lab screens; the rest are the work (feasibility, prepare, check, authorise, send). lab.settings is Admin only.
const LAB_FULL: Permission[] = ["lab.view", "lab.feasibility", "lab.prepare", "lab.review", "lab.authorise", "lab.send"];
// Invoicing (Module 7): Level 3 makes sales orders and raises invoices, Finance (Level 11) does the other money-in work, the HOD and Levels 3 and 11 may ask to cancel; invoicing.settings is Admin, Accounts and Level 11.
const INV_FULL: Permission[] = ["invoicing.view", "invoicing.so", "invoicing.raise", "invoicing.notes", "invoicing.einvoice", "invoicing.payments", "invoicing.send", "invoicing.cancel", "invoicing.settings"];
const INV_NO_SETTINGS: Permission[] = INV_FULL.filter((p) => p !== "invoicing.settings");
// Maintenance and calibration (Module 9): maintenance.view opens the screens; equipment = machines, calibration = calibrations, request = raising requests
// (own departments for the HOD and Assistant Manager), manage = working requests, amc = AMC contracts. maintenance.settings is Admin only.
const MNT_HOD: Permission[] = ["maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request"];
const MNT_MANAGER: Permission[] = ["maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "maintenance.manage", "maintenance.amc"];
const ROLE_TABLE: Record<string, Permission[]> = {
  // Section 3.1 plus the approval / payment split: Accounts records venue payments, Admin doesn't.
  Admin: ALL_PERMISSIONS.filter((p) => p !== "inventory.use_own_jobs" && p !== "venues.payments.record"),
  Manager: ["projects.view", "projects.edit", "projects.steps", "projects.plan", "projects.run", "projects.material", ...LAB_FULL, ...MNT_MANAGER, "actions.on_behalf", "crm.view", "crm.edit", "crm.stages", "crm.import", "crm.routing.view", "crm.routing.edit", "customers.view", "customers.edit", "quotes.view", "quotes.edit", "quotes.status", "quotes.rates", "quotes.trf", ...ORDERS_FULL, ...PLANNING_FULL, ...INVENTORY_FULL, "ratecard.view", "ratecard.rates", "ratecard.time_materials", "venues.view", "venues.availability", "venues.settings", "venues.bookings", "venues.bookings.approve", "openings.manage", ...INSIGHTS, "money.sale_prices", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, "payadv.authority", "approvals.hr_approve", "approvals.spend_approve", "hr.manage", "events.edit", ...INV_NO_SETTINGS, "purchase.view", "purchase.request", "purchase.vendors", "purchase.quotes", "purchase.po", "purchase.grn", "purchase.emergency", "purchase.import", "dashboard.view"],
  Sales: ["projects.view", "lab.view", "projects.edit", "projects.steps", "crm.view", "crm.edit", "crm.import", "customers.view", "customers.edit", "quotes.view", "quotes.edit", "quotes.status", "quotes.trf", "orders.view", "planning.view", "venues.view", "ratecard.view", "insights.crm", "money.sale_prices", ...PAYDESK, AUDIO, ...DOORS, "invoicing.view"],
  Accounts: ["projects.view", "lab.view", "projects.steps", "crm.view", "customers.view", "quotes.view", ...ORDERS_FULL, "planning.view", "inventory.view", "venues.view", "venues.payments.record", "ratecard.view", "insights.orders", "money.sale_prices", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, "payadv.finance", ...INV_FULL, "purchase.view", "dashboard.view", "dashboard.view_spend", "dashboard.targets", "admin.view", "training.view", "incubation.view", "incubation.money"],
  Planner: ["projects.view", "lab.view", "maintenance.view", "customers.view", "quotes.view", "orders.view", ...PLANNING_FULL, "inventory.view", "inventory.use", "ratecard.view", "ratecard.time_materials", "insights.planning", ...PAYDESK, AUDIO, ...DOORS],
  Operator: ["planning.view", "planning.operate", "inventory.use_own_jobs", ...PAYDESK, AUDIO, ...DOORS],
  Store: ["projects.view", "lab.view", "maintenance.view", "maintenance.manage", "projects.steps", "projects.material", "orders.view", "planning.view", ...INVENTORY_FULL, "ratecard.view", "insights.inventory", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, "purchase.view", "purchase.grn", "purchase.emergency", "purchase.import"],
  Viewer: ["projects.view", "lab.view", "maintenance.view", ...VIEW_ALL, "crm.routing.view", "venues.view", ...INSIGHTS, "money.sale_prices", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, "approvals.view_all", "invoicing.view", "purchase.view"],
  // The website's roles (WEBSITE-BACKOFFICE-MAP.md section 5).
  Marketing: ["crm.view", "crm.edit", "crm.import", "crm.routing.view", "customers.view", "customers.edit", "quotes.view", "venues.view", "openings.manage", "insights.crm", ...PAYDESK, AUDIO, ...DOORS],
  HOD: ["projects.view", "lab.view", ...MNT_HOD, "lab.feasibility", "lab.prepare", "lab.review", "lab.authorise", "crm.view", "crm.edit", "customers.view", "quotes.view", ...PAYDESK, AUDIO, ...DOORS, "invoicing.view", "invoicing.cancel", "purchase.view", "purchase.request", "dashboard.view"],
  "Venue manager": ["crm.view", "crm.edit", "customers.view", "venues.view", "venues.availability", "venues.bookings", "venues.bookings.approve", ...PAYDESK, AUDIO, ...DOORS],
  "Training coordinator": ["crm.view", "crm.edit", "customers.view", ...PAYDESK, AUDIO, ...DOORS],
  // Job applications from the website (never the CRM) go to HR; HR also runs HR Studio and the job openings.
  HR: ["openings.manage", "careers.applications", ...PAYDESK, AUDIO, ...DOORS, "hr.manage", "approvals.hr_approve", "attendance.admin"],
  // ACDRI's 13 authority levels (Foundation), written out from ACDRI's answers and not read from lib/org/authority-levels.ts.
  // Every level opens the module doors and sees sale prices and stock costs. Levels 4, 5 and 6 are limited to the person's own departments.
  "Level 1: Customer Support": ["projects.view", "lab.view", "lab.send", "invoicing.view", "invoicing.send", "projects.edit", "projects.steps", "crm.view", "crm.edit", "customers.view", "customers.edit", "quotes.view", "quotes.trf", "ratecard.view", ...EVERY_LEVEL],
  "Level 2: Quotation": ["projects.view", "lab.view", "lab.feasibility", "projects.edit", "projects.steps", "crm.view", "crm.edit", "customers.view", "quotes.view", "quotes.edit", "quotes.status", "quotes.rates", "quotes.trf", "ratecard.view", "planning.view", ...EVERY_LEVEL],
  "Level 3: ERP / Sales Order": ["projects.view", "lab.view", "projects.steps", "crm.view", "crm.edit", "customers.view", "quotes.view", "orders.view", "orders.po", "planning.view", ...EVERY_LEVEL, "invoicing.view", "invoicing.so", "invoicing.raise", "invoicing.cancel"],
  "Level 4: HOD": ["projects.view", ...LAB_FULL, ...MNT_HOD, "projects.edit", "projects.steps", "projects.plan", "projects.run", "crm.view", "crm.edit", "customers.view", "quotes.view", "quotes.rates", "orders.view", ...PLANNING_FULL, "inventory.view", "inventory.use", "ratecard.view", "insights.crm", "insights.planning", "insights.inventory", ...EVERY_LEVEL, "invoicing.view", "invoicing.cancel", "purchase.view", "purchase.request", "dashboard.view", "admin.view", "training.view", "incubation.view", "training.manage", "incubation.manage", "admin.manage", "admin.request"],
  "Level 5: Assistant Manager": ["projects.view", "lab.view", "lab.feasibility", "lab.review", "invoicing.view", "maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "projects.edit", "projects.steps", "projects.run", "crm.view", "crm.edit", "customers.view", "quotes.view", "orders.view", "planning.view", "planning.book", "planning.blocks", "inventory.view", "ratecard.view", "insights.planning", ...EVERY_LEVEL, "purchase.view", "dashboard.view", "admin.view", "training.view", "incubation.view", "training.manage", "incubation.manage", "admin.manage"],
  "Level 6: Execution Team": ["projects.view", "lab.view", "lab.prepare", "maintenance.view", "projects.steps", "projects.run", "orders.view", "planning.view", "planning.operate", "inventory.view", "inventory.use_own_jobs", "ratecard.view", "insights.planning", ...EVERY_LEVEL],
  "Level 7: Material Planning": ["projects.view", "lab.view", "maintenance.view", "projects.steps", "projects.material", "orders.view", "planning.view", "inventory.view", "inventory.receive", ...EVERY_LEVEL, "purchase.view"],
  "Level 8: Store": ["projects.view", "lab.view", "maintenance.view", "maintenance.manage", "projects.steps", "projects.material", "orders.view", "planning.view", "inventory.view", "inventory.receive", "inventory.use", "inventory.adjust", "inventory.count", "inventory.items", "ratecard.view", "insights.inventory", ...EVERY_LEVEL, "purchase.view", "purchase.grn", "purchase.emergency", "purchase.import"],
  "Level 9: Purchase": ["projects.view", "lab.view", "maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.manage", "maintenance.amc", "projects.steps", "orders.view", "planning.view", "inventory.view", "inventory.reorder", "inventory.suppliers", "ratecard.view", ...EVERY_LEVEL, "purchase.view", "purchase.vendors", "purchase.quotes", "purchase.po", "purchase.emergency"],
  "Level 10: Admin": ["maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "maintenance.manage", "maintenance.amc", "venues.view", "venues.availability", "venues.bookings", "venues.bookings.approve", "inventory.view", ...EVERY_LEVEL, "purchase.view", "purchase.request", "admin.view", "training.view", "incubation.view", "admin.manage", "admin.request", "admin.rates"],
  "Level 11: Finance": ["projects.view", "lab.view", "projects.steps", "crm.view", "crm.edit", "customers.view", "quotes.view", "orders.view", "orders.billing", "orders.payments", "orders.cancel", "planning.view", "inventory.view", "venues.view", "venues.payments.record", "payadv.finance", "ratecard.view", "insights.orders", ...EVERY_LEVEL, "invoicing.view", "invoicing.raise", "invoicing.notes", "invoicing.einvoice", "invoicing.payments", "invoicing.cancel", "invoicing.settings", "invoicing.override", "purchase.view", "dashboard.view", "dashboard.view_spend", "dashboard.targets", "admin.view", "training.view", "incubation.view", "incubation.money"],
  // The AGM and MD see everything and change nothing.
  "Level 12: AGM": [...LEVEL_SEES_ALL, ...EVERY_LEVEL, "dashboard.view", "dashboard.view_spend", "admin.view", "training.view", "incubation.view"],
  "Level 13: MD": [...LEVEL_SEES_ALL, ...EVERY_LEVEL, "dashboard.view", "dashboard.view_spend", "admin.view", "training.view", "incubation.view"],
};
// Orders & Billing amounts (Pratham's list, item 7): everyone who sees sale prices holds orders.amounts too, except Store (the Store role and Level 8).
for (const [name, perms] of Object.entries(ROLE_TABLE)) if (perms.includes("money.sale_prices") && name !== "Store" && name !== "Level 8: Store" && !perms.includes("orders.amounts")) perms.push("orders.amounts");

// ---- What each action and route needs ------------------------------------------------------------
/** any: allowed with any one of these. all: needs every one. args: what to call it with. */
type Need = { any?: Permission[]; all?: Permission[]; args?: unknown[] };
const p = (...any: Permission[]): Need[] => [{ any }];

const NEEDS: Record<string, Need[]> = {
  // CRM
  quickAddLeadAction: p("crm.edit"), moveLeadAction: p("crm.edit"), settlePoQueryAction: p("crm.edit"), setLeadPriorityAction: p("crm.edit"), bulkMoveAction: p("crm.edit"),
  bulkAddTagAction: p("crm.edit"), deleteLeadsAction: p("crm.delete"), restoreLeadsAction: p("crm.delete"), loadLeadDetail: p("crm.view"), createLeadAction: p("crm.edit"),
  updateLeadAction: p("crm.edit"), addLeadNoteAction: p("crm.edit"), logLeadContactAction: p("crm.edit"), findDuplicatesAction: p("crm.view"), createTagAction: p("crm.edit"),
  planActivityAction: p("crm.edit"), markActivityDoneAction: p("crm.edit"), cancelActivityAction: p("crm.edit"), linkLeadToCustomerAction: p("crm.edit"),
  setTodayViewAction: p("crm.stages"), setStageFoldedAction: p("crm.stages"), renameStageAction: p("crm.stages"), setStageColorAction: p("crm.stages"), setStageProbabilityAction: p("crm.stages"),
  addStageAction: p("crm.stages"), reorderStagesAction: p("crm.stages"), moveStageAction: p("crm.stages"), deleteStageAction: p("crm.stages"),
  previewImportAction: p("crm.import"), importLeadsAction: p("crm.import"), problemRowsAction: p("crm.import"),
  // CRM (Module 3): files and emails on an enquiry, companies with contacts, certificates and NDAs
  attachFilesToLeadAction: p("crm.edit"), removeLeadFileAction: p("crm.edit"), attachEmailAction: p("crm.edit"), removeEmailAction: p("crm.edit"), earlierEnquiriesAction: p("crm.view"),
  createCompanyAction: p("crm.edit"), updateCompanyAction: p("crm.edit"), deleteCompanyAction: p("crm.edit"), setCompanyGstAction: p("crm.edit"), saveContactAction: p("crm.edit"),
  deleteContactAction: p("crm.edit"), mergeContactAction: p("crm.edit"), clearContactMatchAction: p("crm.edit"), saveCertificateAction: p("crm.edit"), deleteCertificateAction: p("crm.edit"), recordNdaAction: p("crm.edit"), markNdaSignedAction: p("crm.edit"),
  deleteNdaAction: p("crm.edit"), searchCompaniesAction: p("crm.view"),
  // CRM set-up (Settings > CRM): the stages and who owns them need crm.stages; certificate alerts and the NDA template need settings.edit
  applyAcdriStagesAction: p("crm.stages"), mapStagesAction: p("crm.stages"), setStageOwnerAction: p("crm.stages"), setStageAsksAction: p("crm.stages"), addProjectStageAction: p("crm.stages"),
  updateProjectStageAction: p("crm.stages"), moveProjectStageAction: p("crm.stages"), deleteProjectStageAction: p("crm.stages"),
  saveCertificateAlertDaysAction: p("settings.edit"), setNdaTemplateAction: p("settings.edit"),
  // Settings lists (sources, lost reasons, tags, inventory lists)
  addCrmListItem: p("settings.edit"), updateCrmListItem: p("settings.edit"), setCrmListItemActive: p("settings.edit"), moveCrmListItem: p("settings.edit"), deleteCrmListItem: p("settings.edit"),
  saveSettings: p("settings.edit"), saveCrmSettings: p("settings.edit"),
  saveListItemAction: p("settings.edit"), moveListItemAction: p("settings.edit"), saveMealsLinksAction: p("settings.edit"), saveModulesAction: p("settings.edit"),
  // Settings > Website
  saveWebsiteRoutesAction: p("crm.routing.edit"), saveWebsiteEmailsAction: p("crm.routing.edit"),
  // Venues
  saveHallAction: p("venues.availability"), setVenueDaysAction: p("venues.availability"), saveVenueSettingsAction: p("venues.settings"), saveVenueEmailsAction: p("venues.settings"), saveVenuePaymentsAction: p("venues.settings"),
  // Venues > Holidays: the ERP's one holiday list moves every department's machine schedules, so changing it also needs Planning's right.
  // Events
  saveEventAction: p("events.edit"), setEventWebsiteAction: p("events.edit"), setEventCancelledAction: p("events.edit"), deleteEventAction: p("events.edit"),
  saveEventPageAction: p("events.edit"),
  // Settings > Organisation (Foundation): heads, AGM and MD, the approval table, the emergency receipt limit. History pop-up: each kind needs its own permission.
  saveDeptPeopleAction: p("org.setup"), saveLeadersAction: p("org.setup"), saveHrAdminHeadAction: p("org.setup"), saveApprovalRuleAction: p("org.setup"), saveEmergencyLimitAction: p("org.setup"),
  historyAction: [
    { any: ["org.setup"], args: ["approval_rule", "quote_special_rate"] }, { any: ["org.setup"], args: ["department", "RPT"] },
    { any: ["org.setup"], args: ["org_leaders", "AGM+MD"] }, { any: ["org.setup"], args: ["org_leaders", "HR_ADMIN"] }, { any: ["org.setup"], args: ["org_setting", "emergency_receipt_limit"] },
    { any: ["quotes.view"], args: ["quotation", "00000000-0000-4000-8000-000000000000"] }, { any: ["org.requests"], args: ["flow_request", "00000000-0000-4000-8000-000000000000"] },
    { any: ["projects.view"], args: ["project", "00000000-0000-4000-8000-000000000000"] }, { any: ["projects.view"], args: ["project_plan", "00000000-0000-4000-8000-000000000000"] },
    { any: ["projects.view"], args: ["project_challan", "00000000-0000-4000-8000-000000000000"] }, { any: ["projects.view"], args: ["inward_entry", "00000000-0000-4000-8000-000000000000"] },
    { any: ["projects.view"], args: ["project_delivery", "00000000-0000-4000-8000-000000000000"] },
    // Lab work: the four kinds of document
    { any: ["lab.view"], args: ["lab_feasibility", "00000000-0000-4000-8000-000000000000"] }, { any: ["lab.view"], args: ["lab_job_card", "00000000-0000-4000-8000-000000000000"] },
    { any: ["lab.view"], args: ["lab_sheet", "00000000-0000-4000-8000-000000000000"] }, { any: ["lab.view"], args: ["lab_report", "00000000-0000-4000-8000-000000000000"] },
    // Purchase: a vendor's history
    { any: ["purchase.view"], args: ["pur_vendor", "00000000-0000-4000-8000-000000000000"] }, { any: ["purchase.view"], args: ["pur_request", "00000000-0000-4000-8000-000000000000"] },
    { any: ["purchase.view"], args: ["pur_pcs", "00000000-0000-4000-8000-000000000000"] }, { any: ["purchase.view"], args: ["pur_order", "00000000-0000-4000-8000-000000000000"] }, { any: ["purchase.view"], args: ["pur_grn", "00000000-0000-4000-8000-000000000000"] }, { any: ["purchase.settings"], args: ["pur_setting", "limits"] },
  ],
  addVenueHolidayAction: [{ all: ["venues.availability", "planning.machines"] }], setVenueHolidayKindAction: [{ all: ["venues.availability", "planning.machines"], args: [999_999, "NATIONAL"] }],
  deleteVenueHolidayAction: [{ all: ["venues.availability", "planning.machines"], args: [999_999] }],
  // HR > Recruitment (Issue #92): the openings and the pipeline are one list, for HR and Admin only.
  saveOpeningAction: p("careers.applications"), setOpeningStatusAction: p("careers.applications"), setApplicationStageAction: p("careers.applications"), addApplicantAction: p("careers.applications"),
  // Venue bookings (the booking on these ids doesn't exist: allowed roles get "not found", others are refused first)
  loadBookingDetail: [{ any: ["venues.view"], args: ["00000000-0000-4000-8000-000000000000"] }], loadBookingFormHalls: p("venues.bookings"), checkRangeAction: [{ any: ["venues.bookings"], args: ["00000000-0000-4000-8000-000000000000", "2027-01-10", "2027-01-10", null] }],
  createStaffBookingAction: p("venues.bookings"), extendVenueHoldAction: [{ any: ["venues.bookings"], args: ["00000000-0000-4000-8000-000000000000", "2027-01-10"] }], cancelVenuePreviewAction: [{ any: ["venues.bookings"], args: ["00000000-0000-4000-8000-000000000000"] }],
  cancelVenueBookingAction: [{ any: ["venues.bookings"], args: ["00000000-0000-4000-8000-000000000000", { reason: "test", refundPaise: null }] }], completeBookingAction: [{ any: ["venues.bookings"], args: ["00000000-0000-4000-8000-000000000000"] }], sendPaymentLinkAction: [{ any: ["venues.bookings"], args: ["00000000-0000-4000-8000-000000000000"] }],
  approveBookingAction: [{ any: ["venues.bookings.approve"], args: ["00000000-0000-4000-8000-000000000000"] }], declineBookingAction: [{ any: ["venues.bookings.approve"], args: ["00000000-0000-4000-8000-000000000000", "test reason"] }],
  recordVenuePaymentAction: [{ any: ["venues.payments.record"], args: ["00000000-0000-4000-8000-000000000000", { amountPaise: 100, method: "CASH", reference: "", paidOn: "2026-12-01", note: "" }] }], markRefundPaidAction: [{ any: ["venues.payments.record"], args: ["00000000-0000-4000-8000-000000000000", "REF123"] }], refundSecurityAction: [{ any: ["venues.payments.record"], args: ["00000000-0000-4000-8000-000000000000"] }],
  // Customers and quotations
  saveCustomerDetails: p("customers.edit"), saveCustomerLinks: p("customers.edit"), deleteCustomer: p("customers.edit"), restoreCustomer: p("customers.edit"),
  saveQuotation: p("quotes.edit"), duplicateQuotation: p("quotes.edit"),
  previewStatusChange: [{ any: ["quotes.status"], args: ["00000000-0000-4000-8000-000000000000", "ACCEPTED"] }, { any: ["quotes.edit"], args: ["00000000-0000-4000-8000-000000000000", "SENT"] }],
  setQuotationStatus: [{ any: ["quotes.status"], args: ["00000000-0000-4000-8000-000000000000", "REJECTED"] }, { any: ["quotes.edit"], args: ["00000000-0000-4000-8000-000000000000", "SENT"] }],
  // Quotations (Module 4): the ACDRI quotation sheet, rates, the Test Request Form, Settings > Quotations, the customer history, and the approval flow
  createQuotationAction: p("quotes.edit"), updateQuotationAction: p("quotes.edit"), reviseQuotationAction: p("quotes.edit"), cancelQuotationAction: p("quotes.edit"),
  reopenPcsAction: p("purchase.quotes"), keepApprovedPcsAction: p("purchase.quotes"),
  addNegotiationAction: p("quotes.edit"), askNegotiateAgainAction: p("quotes.edit"), askQuotationApprovalAction: p("quotes.view"), addCompanyIssueAction: p("quotes.edit"),
  setQuotationStatusAction: [{ any: ["quotes.status"], args: ["00000000-0000-4000-8000-000000000000", "REJECTED"] }, { any: ["quotes.edit"], args: ["00000000-0000-4000-8000-000000000000", "SENT"] }],
  escalateCompanyAction: p("quotes.view"), customerHistoryAction: p("quotes.view"),
  addCardRateAction: p("quotes.rates"), updateCardRateAction: p("quotes.rates"), endRateAction: p("quotes.rates"), addSpecialRateAction: p("quotes.rates"), addContractAction: p("quotes.rates"), endContractAction: p("quotes.rates"),
  buildTrfAction: p("quotes.trf"), markTrfAction: p("quotes.trf"), sendOutboxAction: p("quotes.trf"),
  saveQuoteSettingsAction: p("settings.edit"), saveWitnessSettingsAction: p("quotes.witness"), saveDeptQuoteSettingsAction: p("settings.edit"), saveFacilityAction: p("settings.edit"), saveSignoffAction: p("settings.edit"), saveSignoffModeAction: p("settings.edit"),
  askApprovalAction: p("org.requests"), decideApprovalAction: p("org.requests"), withdrawApprovalAction: p("org.requests"),
  // Projects (Module 5): the board and project page, the plans (only the head of a department changes one; the Execution team starts tests and asks), material in, challans and deliveries, and Settings > Projects
  openProjectAction: p("projects.edit"), setPromiseDateAction: p("projects.edit"), holdProjectAction: p("projects.edit"), resumeProjectAction: p("projects.edit"),
  setOutsourcedAction: p("projects.edit"), askCancelProjectAction: p("projects.edit"), markStepDoneAction: p("projects.steps"), untickStepAction: p("projects.steps"), moveStepBackAction: p("projects.steps"),
  changePlanAction: p("projects.plan"), askPlanChangeAction: p("projects.run"), startTestAction: p("projects.run"), addPlanNoteAction: p("projects.plan", "projects.run"),
  recordInwardAction: p("projects.material"), cancelInwardAction: p("projects.material"), createChallanOutAction: p("projects.material"), createChallanInAction: p("projects.material"), addVendorReportsAction: p("projects.material"), removeVendorReportAction: p("projects.material"),
  recordLeadInwardAction: p("projects.material"), returnLeadInwardAction: p("projects.material"), cancelLeadInwardAction: p("projects.material"),
  undoReturnsAction: p("projects.material"), cancelChallanAction: p("projects.material"), recordDeliveryAction: p("projects.material"),
  saveProjectNumbersAction: p("settings.edit"), addProjectColumnAction: p("settings.edit"), renameProjectColumnAction: p("settings.edit"), moveProjectColumnAction: p("settings.edit"),
  deleteProjectColumnAction: p("settings.edit"), setStageColumnAction: p("settings.edit"), addStandardStepsAction: p("settings.edit"), saveFacilityMachineAction: p("settings.edit"),
  saveVendorAction: p("settings.edit"),
  // Lab work (Module 6): feasibility forms, job cards, data sheets, test reports, Settings > Lab work. The end-test action is a Projects one (projects.run).
  openFeasibilityAction: p("lab.feasibility"), saveFeasibilityAction: p("lab.feasibility"), checkFeasibilityAction: p("lab.review"), approveFeasibilityAction: p("lab.authorise"),
  sendBackFeasibilityAction: p("lab.review", "lab.authorise"),
  loseWithoutVendorAction: p("lab.review", "lab.authorise"),
  createVendorEnquiryAction: p("purchase.quotes"), addEnquiryVendorsAction: p("purchase.quotes"), addEnquiryFilesAction: p("purchase.quotes"), removeEnquiryFileAction: p("purchase.quotes"), markEnquirySentAction: p("purchase.quotes"), recordEnquiryReplyAction: p("purchase.quotes"), closeVendorEnquiryAction: p("purchase.quotes"), cancelVendorEnquiryAction: p("purchase.quotes"),
  openJobCardAction: p("lab.prepare"), saveJobCardAction: p("lab.prepare"), checkJobCardAction: p("lab.review"), approveJobCardAction: p("lab.authorise"),
  sendBackJobCardAction: p("lab.review", "lab.authorise"), reworkJobCardAction: p("lab.authorise"),
  createSheetAction: p("lab.prepare"), saveSheetAction: p("lab.prepare"), checkSheetAction: p("lab.review"), approveSheetAction: p("lab.authorise"), sendBackSheetAction: p("lab.review", "lab.authorise"),
  createReportAction: p("lab.prepare"), saveReportAction: p("lab.prepare"), sendReportForReviewAction: p("lab.prepare"), chooseReportLayoutAction: p("lab.prepare"), withdrawReportRequestAction: p("lab.prepare"),
  // Deciding a report's approval row and recording the calibration reason are open to anyone who sees Lab work: the approval flow itself decides who the approver is.
  decideReportAction: p("lab.view"), recordCalibrationReasonAction: p("lab.view"),
  issueReportAction: p("lab.view"), askReportEditAction: p("lab.prepare"), saveAmendmentAction: p("lab.prepare"), cancelReportAction: p("lab.prepare"),
  recordDisposalAction: p("lab.authorise"), queueReportEmailAction: p("lab.send"),
  endTestAction: p("projects.run"),
  saveNumberingAction: p("lab.settings"), saveCalibrationRuleAction: p("lab.settings"), saveFormControlAction: p("lab.settings"), addListValueAction: p("lab.settings"), setListValueActiveAction: p("lab.settings"),
  saveUlrPrefixAction: p("lab.settings"), saveAlternateSignatoryAction: p("lab.settings"), saveTestAction: p("lab.settings"), saveTemplateAction: p("lab.settings"), saveLabSignoffAction: p("lab.settings"),
  saveReportLayoutAction: p("lab.settings"), saveDeptReportAction: p("lab.settings"), readReportSheetAction: p("lab.prepare"),
  // Invoicing (Module 7): Settings > Invoicing
  saveInvoiceSettingsAction: p("invoicing.settings"), saveNumberRuleAction: p("invoicing.settings"), saveTaxCodeAction: p("invoicing.settings"), setTaxCodeActiveAction: p("invoicing.settings"), saveFacilityCodeAction: p("invoicing.settings"),
  searchTaxCodesAction: p("invoicing.settings"), previewTaxCodesAction: p("invoicing.settings"), importTaxCodesAction: p("invoicing.settings"),
  // Invoicing (Module 7): sales orders, tax and proforma invoices. A right that is limited to a department (so, raise, cancel) is checked again on the record.
  startSalesOrderAction: p("invoicing.so"), saveSalesOrderAction: p("invoicing.so"), confirmSalesOrderAction: p("invoicing.so"), discardSalesOrderAction: p("invoicing.so"), reviseSalesOrderPoAction: p("invoicing.so"),
  askCancelSalesOrderAction: p("invoicing.cancel"), askCancelInvoiceAction: p("invoicing.cancel"), cancelProformaAction: p("invoicing.cancel"),
  startInvoiceAction: p("invoicing.raise"), saveInvoiceAction: p("invoicing.raise"), raiseInvoiceAction: p("invoicing.raise"), discardInvoiceAction: p("invoicing.raise"), startReplacementAction: p("invoicing.raise"), startTaxFromProformaAction: p("invoicing.raise"), addOrderToInvoiceDraftAction: p("invoicing.raise"),
  saveEinvoiceAction: p("invoicing.einvoice"), saveNarrationAction: p("invoicing.raise"), searchHsnAction: [{ any: ["invoicing.so", "invoicing.raise"], args: [] }],
  // Invoicing (Module 7): credit and debit notes, payments received, the outbox, and ticking a Projects step from the project page.
  startNoteAction: p("invoicing.notes"), saveNoteAction: p("invoicing.notes"), raiseNoteAction: p("invoicing.notes"), discardNoteAction: p("invoicing.notes"),
  recordReceiptAction: p("invoicing.payments"), removeReceiptAction: p("invoicing.payments"), saveTdsDetailsAction: p("invoicing.payments"), addInvoiceFollowUpAction: p("invoicing.payments"),
  queueInvoiceEmailAction: [{ any: ["invoicing.raise", "invoicing.payments", "invoicing.send"], args: [] }], markOutboxSentAction: [{ any: ["invoicing.raise", "invoicing.payments", "invoicing.send"], args: [] }], removeOutboxAction: [{ any: ["invoicing.raise", "invoicing.payments", "invoicing.send"], args: [] }],
  markInvoicingStepAction: p("projects.steps"),
  // Maintenance (Module 9): the equipment register
  createEquipmentAction: p("maintenance.equipment"), updateEquipmentAction: p("maintenance.equipment"), retireEquipmentAction: p("maintenance.equipment"), reinstateEquipmentAction: p("maintenance.equipment"),
  previewEquipmentImportAction: p("maintenance.equipment"), importEquipmentAction: p("maintenance.equipment"), equipmentProblemRowsAction: p("maintenance.equipment"),
  // Calibration, and Settings > Maintenance
  recordCalibrationAction: p("maintenance.calibration"), voidCalibrationAction: p("maintenance.calibration"), setManualDueAction: p("maintenance.calibration"),
  saveMaintenanceSettingsAction: p("maintenance.settings"),
  // Requests, downtime and preventive tasks: the HOD and Assistant Manager raise (own departments); Purchase / Store / Maintenance work them; the person who raised one may cancel it
  raiseRequestAction: p("maintenance.request"), cancelRequestAction: p("maintenance.manage", "maintenance.request"),
  assignRequestAction: p("maintenance.manage"), saveRequestActionAction: p("maintenance.manage"), completeRequestAction: p("maintenance.manage"),
  startDowntimeAction: p("maintenance.manage"), endDowntimeAction: p("maintenance.manage"), savePmScheduleAction: p("maintenance.manage"),
  // Documents and NABL (Module 11): opening the module is the right checked here; the writers then ask who the person is (owner, HOD, Quality Manager), tested in documents.db.test.ts.
  createDocumentAction: p("documents.view"), updateDocumentAction: p("documents.view"), setDocumentWithdrawnAction: p("documents.view"), saveDocumentDraftAction: p("documents.view"), stepDocumentVersionAction: p("documents.view"),
  saveNablCertificateAction: p("documents.view"), removeNablCertificateAction: p("documents.view"), addNablTestsAction: p("documents.view"), removeNablTestAction: p("documents.view"),
  saveAuditAction: p("documents.view"), finishAuditAction: p("documents.view"), addFindingAction: p("documents.view"), saveCorrectiveActionAction: p("documents.view"), closeFindingAction: p("documents.view"),
  // Incubation (Module 10): the writers also ask that the right is held in the Incubation department, or, for a service request, in the department it was sent to (incubation.db.test.ts).
  saveIncubateeAction: p("incubation.manage"), closeIncubateeAction: p("incubation.manage"), bringBackIncubateeAction: p("incubation.manage"), addIncubateeAgreementAction: p("incubation.manage"), endIncubateeAgreementAction: p("incubation.manage"),
  setDepositAction: p("incubation.manage"), receiveDepositAction: p("incubation.money"), undoDepositReceiptAction: p("incubation.money"), refundDepositAction: p("incubation.money"),
  askExtensionAction: p("incubation.manage"), takeBackExtensionAction: p("incubation.manage"), makeIncubateeDraftsAction: p("incubation.manage"),
  addServiceRequestAction: p("incubation.manage"), moveServiceRequestAction: p("incubation.manage"), resendServiceRequestAction: p("incubation.manage"),
  saveIncubationSettingsAction: p("incubation.settings"), saveServiceCategoryAction: p("incubation.settings"),
  // Skill Development (Module 10): the writers also ask that the right is held in the Skill Development department, and faculty is kept by its head (training.db.test.ts).
  saveApplicantAction: p("incubation.manage"), withdrawApplicantAction: p("incubation.manage"), joinApplicantAction: p("incubation.manage"), saveRoundAction: p("incubation.manage"), cancelRoundAction: p("incubation.manage"), saveJuryPresentAction: p("incubation.manage"), decideApplicantAction: p("incubation.manage"), setFeeAction: p("incubation.manage"), billFeeAction: p("incubation.manage"), receiveFeeAction: p("incubation.money"), refundFeeAction: p("incubation.money"), saveIncPersonAction: p("incubation.manage"), linkMentorAction: p("incubation.manage"), endMentorAction: p("incubation.manage"), addNeedAction: p("incubation.manage"), commentNeedAction: p("incubation.manage"), closeNeedAction: p("incubation.manage"), askSessionAction: p("incubation.manage"), withdrawSessionAction: p("incubation.manage"), declineSessionAction: p("training.manage"), programmeForSessionAction: p("training.manage"), saveDiscountAction: p("incubation.settings"), addUsageAction: p("incubation.manage"), removeUsageAction: p("incubation.manage"), saveAlumniAction: p("incubation.manage"), addIncFeedbackAction: p("incubation.manage"),
  checkTrainingImportAction: p("training.manage"), importTrainingAction: p("training.manage"), saveCatalogueItemAction: p("training.manage"),
  billProgrammeAction: p("training.manage"), recordProgrammeReceiptAction: p("training.manage"), saveMoneyLineAction: p("training.manage"), removeMoneyLineAction: p("training.manage"), saveFacultyFeedbackAction: p("training.manage"), saveFacultyEvaluationAction: p("training.manage"), askLateEntryAction: p("training.manage"), decideLateEntryAction: p("training.view"), // the writer: only the AGM or the MD
  holdHallAction: p("training.manage"), releaseHallAction: p("training.manage"), addProgrammeFilesAction: p("training.manage"), removeProgrammeFileAction: p("training.manage"),
  createProgrammeAction: p("training.manage"), updateProgrammeAction: p("training.manage"), sendProgrammeAction: p("training.manage"), takeBackProgrammeAction: p("training.manage"), cancelProgrammeAction: p("training.manage"),
  registerPersonAction: p("training.manage"), updateRegistrationAction: p("training.manage"), cancelRegistrationAction: p("training.manage"), saveAttendanceAction: p("training.manage"), saveFeedbackAction: p("training.manage"),
  giveCertificatesAction: p("training.manage"), billTrainingAction: p("training.manage"), recordTrainingReceiptAction: p("training.manage"), saveCommitteeMemberAction: p("training.manage"), saveFacultyAction: p("training.view"), saveTrainingSettingsAction: p("training.settings"),
  saveDocumentSettingsAction: p("documents.settings"), saveDocumentTypeAction: p("documents.settings"),
  // AMC contracts: the contract carries the amount, so every change is maintenance.amc
  saveAmcAction: p("maintenance.amc"), cancelAmcAction: p("maintenance.amc"), addAmcVisitAction: p("maintenance.amc"),
  // Admin (Module 10): Settings > Admin
  saveAdminSettingsAction: p("admin.settings"), saveFinancialYearStartAction: p("admin.settings", "invoicing.settings"),
  // Admin (Module 10): spaces, tenants and agreements (also limited to the Admin department inside the action)
  saveSpaceAction: p("admin.manage"), saveTenantAction: p("admin.manage"), setTenantStatusAction: p("admin.manage"), addTenantNoteAction: p("admin.manage"),
  addAgreementAction: p("admin.manage"), updateAgreementAction: p("admin.manage"), endAgreementAction: p("admin.manage"),
  // Admin (Module 10, A2): asking for a rent or electricity change needs admin.rates; the first electricity set-up and the meter readings need admin.manage
  askRentChangeAction: p("admin.rates"), askElectricityChangeAction: p("admin.rates"), withdrawRateChangeAction: p("admin.rates"),
  setupElectricityAction: p("admin.manage"), addMeterReadingAction: p("admin.manage"), correctMeterReadingAction: p("admin.manage"),
  // Admin (Module 10, A3): the monthly rent bills (also limited to the Admin department inside the action); the rent bill settings are Admin's or Accounts'
  makeRentDraftsAction: p("admin.manage"), addElectricityToBillAction: p("admin.manage"), refreshRentBillAction: p("admin.manage"), leaveElectricityOutAction: p("admin.manage"), linkTenantCompanyAction: p("admin.manage"),
  saveRentBillSettingsAction: p("admin.settings", "invoicing.settings"),
  // Admin (Module 10, A4): adding and changing an expense need admin.manage in Admin; the list of heads needs admin.settings
  addExpenseAction: p("admin.manage"), changeExpenseAction: p("admin.manage"), saveExpenseHeadAction: p("admin.settings"),
  // Admin (Module 10, A5): the housekeeping and security register: adding and revising a bill need admin.manage in Admin; the list of services needs admin.settings
  addVendorBillAction: p("admin.manage"), reviseVendorBillAction: p("admin.manage"), saveBillServiceAction: p("admin.settings"),
  // Admin (Module 10, A6): raising a request and cancelling your own need admin.request (or admin.manage in Admin, checked inside); updating one needs admin.manage in Admin; the lists need admin.settings
  raiseAdminRequestAction: p("admin.request", "admin.manage"), cancelOwnAdminRequestAction: p("admin.request", "admin.manage"), updateAdminRequestAction: p("admin.manage"), saveAdminRequestListEntryAction: p("admin.settings"),
  // Management dashboard (Module 11): Settings > Dashboard
  saveDashboardSettingsAction: p("dashboard.settings"),
  saveFigureAction: p("dashboard.targets"), removeFigureAction: p("dashboard.targets"),
  // Orders & Billing
  loadTicketDetail: p("orders.view"), moveTicketBackAction: p("orders.cancel"), cancelTicketAction: p("orders.cancel"), checkPoNumber: p("orders.po"), addPoAction: p("orders.po"),
  checkInvoiceNumber: p("orders.billing"), addInvoiceAction: p("orders.billing"), recordPaymentAction: p("orders.payments"), addFollowUpAction: p("orders.payments"),
  loadReminder: p("orders.payments"), logReminderAction: p("orders.payments"),
  registerUpload: [
    { any: ["orders.po"], args: [{ kind: "PO" }] },
    { any: ["orders.billing"], args: [{ kind: "INVOICE" }] },
    { any: ["inventory.receive"], args: [{ kind: "BILL" }] },
    { any: ["planning.book", "planning.operate"], args: [{ kind: "JOB" }] },
    // Enquiry files, the drawings, job card files, report photos and signature pictures that Lab work keeps in the same box, and what Purchase keeps (a vendor agreement, request and quotation files, inspection reports).
    { any: ["crm.edit", "lab.prepare", "lab.feasibility", "lab.settings", "invoicing.so", "invoicing.settings", "purchase.request", "purchase.vendors", "purchase.quotes", "purchase.grn", "purchase.emergency", "maintenance.equipment", "maintenance.calibration", "maintenance.amc", "admin.manage", "admin.request"],
args: [{ kind: "CRM" }] },
  ],
  // Planning
  saveJobDetailsAction: p("planning.book"), bulkJobsAction: p("planning.book"), bulkMarkDoneAction: p("planning.book"), bookTimeAction: p("planning.book"), bookSlotAction: p("planning.book"),
  findSlotsAction: p("planning.view"), moveBookingAction: p("planning.book"), cancelBookingAction: p("planning.book"), extendHoldAction: p("planning.book"), moveToNextFreeSlotAction: p("planning.book"),
  addJobFileAction: p("planning.book", "planning.operate"), removeJobFileAction: p("planning.book", "planning.operate"), loadJobPanelAction: p("planning.view"), loadBookJobAction: p("planning.book"),
  earliestSlotForServiceAction: [{ any: ["planning.view", "quotes.edit"], args: [1, 1] }], // a real service: refused answers null
  saveMachineAction: p("planning.machines"), blockTimeAction: p("planning.blocks"), markBreakdownAction: p("planning.blocks"), extendBreakdownAction: p("planning.blocks"), markFixedAction: p("planning.blocks"),
  deleteBlockAction: p("planning.blocks"), addHolidayAction: p("planning.machines"), deleteHolidayAction: p("planning.machines"), importHolidaysAction: p("planning.machines"),
  startJobAction: p("planning.operate"), pauseJobAction: p("planning.operate"), holdJobAction: p("planning.operate", "planning.book"), finishJobAction: p("planning.operate"),
  handOverAction: p("planning.operate"), readySentAction: p("planning.operate"),
  // Rate Card
  updateRates: p("ratecard.rates"), setServiceActive: p("ratecard.rates"), setNoMaterialsNeeded: p("ratecard.time_materials"), saveServiceTimeAction: p("ratecard.time_materials"), setServiceMaterialsAction: p("ratecard.time_materials"),
  // Inventory
  saveItemAction: p("inventory.items"), saveSupplierAction: p("inventory.suppliers"), previewItemImportAction: p("inventory.items"), importItemsAction: p("inventory.items"), itemProblemRowsAction: p("inventory.items"),
  receiveStockAction: p("inventory.receive"), issueStockAction: p("inventory.use", "inventory.use_own_jobs"), 
  startCountAction: p("inventory.count"), saveCountLineAction: p("inventory.count"), discardCountAction: p("inventory.count"),
  markOrderedAction: p("inventory.reorder"), clearOrderedAction: p("inventory.reorder"), sendToPurchaseAction: [{ all: ["inventory.view"], any: ["inventory.reorder", "inventory.receive"] }],
  // Purchase (Module 8): vendors
  savePurchaseVendorAction: p("purchase.vendors"), askVendorApprovalAction: p("purchase.vendors"), askServicesChangeAction: p("purchase.vendors"), setVendorActiveAction: p("purchase.vendors"),
  previewItemMasterAction: p("purchase.import"), importItemMasterAction: p("purchase.import"),
  // Purchase (Module 8): requests (department-scoped inside) and Settings > Purchase
  saveRequestAction: p("purchase.request"), askRequestAction: p("purchase.request"),
  saveQuoteAction: p("purchase.quotes"), removeQuoteAction: p("purchase.quotes"), savePcsAction: p("purchase.quotes"), askPcsAction: p("purchase.quotes"),
  createOrderAction: p("purchase.po"), saveOrderAction: p("purchase.po"), addOrderFilesAction: p("purchase.po"), removeOrderFileAction: p("purchase.po"), askOrderAction: p("purchase.po"), cancelOrderAction: p("purchase.po"), closeOrderAction: p("purchase.po"),
  queueOrderEmailAction: p("purchase.po"), askAmendmentAction: p("purchase.request"),
  createGrnAction: p("purchase.grn", "purchase.emergency"), saveGrnAction: p("purchase.grn", "purchase.emergency"), cancelGrnAction: p("purchase.grn", "purchase.emergency"),
  addGrnReportAction: p("purchase.grn"), acceptGrnAction: p("purchase.grn"), askEmergencyGrnAction: p("purchase.emergency"), askGrnReversalAction: p("purchase.grn"),
  // Purchase: Pratik's answers (negotiation rounds, fixed-rate contracts and margins, Payment Desk links)
  addPurchaseNegotiationAction: p("purchase.quotes"), addPurchaseContractAction: p("purchase.vendors"), endPurchaseContractAction: p("purchase.vendors"), saveMarginsAction: p("purchase.settings"),
  linkPaymentToOrderAction: p("purchase.po"), linkPaymentToGrnAction: p("purchase.grn"), unlinkPaymentAction: p("purchase.po", "purchase.grn"),
  savePurchaseNumberAction: p("purchase.settings"), savePurchaseLimitsAction: p("purchase.settings"), savePurchaseEmergencyLimitAction: p("purchase.settings"), savePurchaseBandsAction: p("purchase.settings"),
  // Auto-refresh
  changedSinceAction: [{ any: ["crm.view"], args: ["crm", null] }, { any: ["orders.view"], args: ["orders", null] }, { any: ["inventory.view"], args: ["inventory", null] }],
  // Users, roles, shared devices, PINs
  saveUserAction: p("users.manage"), resetPasswordAction: p("users.manage"), deactivateUserAction: p("users.manage"), reactivateUserAction: p("users.manage"), signOutUserAction: p("users.manage"),
  saveRoleAction: p("users.manage"), copyRoleAction: p("users.manage"), deleteRoleAction: p("users.manage"), markThisDeviceSharedAction: p("users.manage"), stopSharingThisDeviceAction: p("users.manage"),
  revokeDeviceAction: p("users.manage"), setUserPinAction: p("users.manage"), clearUserPinAction: p("users.manage"),
};

/** Actions every signed-in person (or nobody) may use; they check their own credentials. */
const EXEMPT: Record<string, string> = {
  followUpsSeenAction: "closing their own follow-ups pop-up (tested in follow-ups-popup.db.test.ts)",
  markNoticesReadAction: "their own notices (tested in notices.db.test.ts)",
  signIn: "the demo password gate, before anyone signs in",
  signInWithPassword: "signing in", signOutAction: "signing out", chooseNewPassword: "their own first password", changePassword: "their own password",
  updateProfile: "their own name and mobile", signOutSession: "their own devices", signOutEverywhere: "their own devices", setOwnPin: "their own PIN",
  tryAsAction: "demo sign-in (demo site only, tested in demo-mode.db.test.ts)",
  runAction: "a helper that the actions call (lib/actions/run-action.ts), not an action itself: it runs the permission check each action hands it (issue #37)",
  pinSignInAction: "PIN sign-in on a shared device (tested in floor.db.test.ts)", floorSignOutAction: "ending a PIN session",
  adjustStockAction: "only the AGM or the MD (authority levels 12 and 13) adjusts stock, checked by level and not by a right (Pratham's list, item 15); locked in stock-adjust-agm-md.db.test.ts",
  reverseDocumentAction: "only the AGM or the MD (levels 12 and 13) reverses a stock record, checked by level and not by a right; locked in stock-count-reverse-agm-md.db.test.ts",
  completeCountAction: "a count that changes quantities is completed only by the AGM or the MD (levels 12 and 13), with a note; a count with no differences by whoever holds inventory.count; locked in stock-count-reverse-agm-md.db.test.ts",
  inDept: "a helper the Lab work actions call (lib/actions/lab-common.ts), not an action: it refuses a scoped permission outside the person's departments",
};

const ROUTE_NEEDS: Record<string, Need[]> = {
  "billing-export:POST": [{ all: ["orders.billing", "orders.amounts"] }],
  "activity/export:GET": p("users.manage"),
  // Settings > Users > Import from Excel (the onboarding workbook).
  "settings/onboarding-template:GET": p("users.manage"),
  "settings/onboarding-import:POST": p("users.manage"),
  "crm/import-template:GET": p("crm.import"),
  "crm/export:GET": p("crm.view"),
  // The Test Request Form as a Word file (Module 4): the people who work on forms, and only for enquiries in their own departments.
  "trf/[id]/docx:GET": p("quotes.trf"),
  "planning/insights:GET": p("insights.planning"),
  "planning/holidays-template:GET": p("planning.machines"),
  "planning/jobs/export:GET": p("planning.view"),
  "inventory/insights:GET": p("insights.inventory"),
  "inventory/import-template:GET": p("inventory.items"),
  "maintenance/import-template:GET": p("maintenance.equipment"),
  "inventory/reorder/excel:GET": p("inventory.view"),
  "inventory/movements/export:GET": p("inventory.view"),
  "inventory/items/[id]/history:GET": p("inventory.view"),
  "venues/bookings/export:GET": p("venues.view"),
  "venues/halls/[id]/image:GET": p("venues.view"),
  "venues/halls/[id]/image:POST": p("venues.availability"),
  "venues/halls/[id]/image:DELETE": p("venues.availability"),
  "audio-translation/health:GET": p("audio.use"),
  "audio-translation/uploads/storage-token:POST": p("audio.use"),
  "audio-translation/transcribe:POST": p("audio.use"),
  "audio-translation/import/fireflies:POST": p("audio.use"),
  "audio-translation/generate:POST": p("audio.use"),
  "audio-translation/document/followup:POST": p("audio.use"),
  "audio-translation/pdf:POST": p("audio.use"),
  // Who may see a document depends on its kind (filled in with real files below).
  "files/[id]:GET": [],
  // Payment Desk: ERP1 only decides who may open the module. What a person may do inside an organisation is
  // checked per organisation (tests/payadv-*.db.test.ts). Someone with no organisation gets 404, never data.
  "payment-desk/staff/search:GET": p("payadv.access"),
  "payment-desk/vendors/search:GET": p("payadv.access"),
  "payment-desk/vendors/[id]/bank-accounts:GET": p("payadv.access"),
  "payment-desk/staff/import-template:GET": p("payadv.access"),
  "payment-desk/vendors/import-template:GET": p("payadv.access"),
  // Attendance: a member (attendance.use, every default role), HR (attendance.admin) or the ERP Admin (users.manage).
  "attendance/debug-ip:GET": p("attendance.use", "attendance.admin", "users.manage"),
  "attendance/files/[id]:GET": p("attendance.use", "attendance.admin", "users.manage"),
  "attendance/files/upload:POST": p("attendance.use", "attendance.admin", "users.manage"),
  "attendance/push/latest:GET": p("attendance.use", "attendance.admin", "users.manage"),
  "attendance/export:GET": p("attendance.admin", "users.manage"), // no ?report= is HR's monthly export
};
const ROUTE_EXEMPT: Record<string, string> = {
  "notices/unread:GET": "the count of their own notices, for everyone signed in (tested in notices.db.test.ts)",
  "auth/[...all]:GET": "Better Auth itself (sign-in, sessions)",
  "auth/[...all]:POST": "Better Auth itself (sign-in, sessions)",
  "cron/clean-up:GET": "Vercel Cron only, by secret (tested in retention.db.test.ts)",
  "health:GET": "hosting health check: answers only {ok:true|false}, no data, no sign-in",
  "files/upload:POST": "same permission table as registerUpload (UPLOAD_PERMS), checked above; needs file storage",
  // The website's server, by signature, never a signed-in person (tested in public-api.db.test.ts).
  "public/events:GET": "open to everyone on purpose: only events switched on for the website are returned (tests/events.db.test.ts)",
  "public/events/[slug]:GET": "open to everyone on purpose: only events switched on for the website are returned (tests/events.db.test.ts)",
  "public/events/[slug]/page:GET": "open to everyone on purpose: only the cleaned page of an event switched on for the website is returned (tests/event-pages.db.test.ts)",
  "public/v1/ping:GET": "website API: signed requests only",
  "public/v1/gst/[gstin]:GET": "website API: signed requests only",
  "public/v1/uploads/sign:POST": "website API: signed requests only",
  "public/v1/uploads:POST": "website API: signed requests only (tested in website-uploads.db.test.ts)",
  "public/v1/uploads/parts:POST": "website API: signed requests only (tested in website-uploads.db.test.ts)",
  "public/v1/halls:GET": "website API: signed requests only (tested in venues.db.test.ts)",
  "public/v1/halls/[slug]/availability:GET": "website API: signed requests only (tested in venues.db.test.ts)",
  "public/v1/enquiries:POST": "website API: signed requests only (tested in website-enquiries.db.test.ts)",
  "public/v1/booking-rules:GET": "website API: signed requests only",
  "public/v1/openings:GET": "website API: signed requests only (tested in openings.db.test.ts)",
  "public/v1/halls/[slug]/range:GET": "website API: signed requests only",
  "public/v1/hall-bookings:POST": "website API: signed requests only (tested in venue-bookings.db.test.ts)",
  "public/v1/hall-bookings/[code]:GET": "website API: signed requests only (tested in venue-bookings.db.test.ts)",
  "public/v1/hall-bookings/[code]/confirmation:GET": "website API: signed requests only (tested in venue-bookings.db.test.ts)",
  "public/v1/hall-bookings/[code]/payment-order:POST": "website API: signed requests only",
  "public/v1/hall-bookings/[code]/verify:POST": "website API: signed requests only",
  "public/v1/hall-bookings/[code]/simulate-payment:POST": "website API: signed requests only; demo copies only (tested in venue-bookings.db.test.ts)",
  "webhooks/razorpay:POST": "Razorpay only, by webhook signature (tested in venue-payments.db.test.ts)",
  "cron/every-15-minutes:GET": "Vercel Cron only, by secret (tested in website-enquiries.db.test.ts)",
  "cron/approvals-cleanup-uploads:GET": "Vercel Cron only, by secret (isVercelCron)",
  "public/events/[slug]/poster:GET": "open to everyone on purpose: only the uploaded poster of an event switched on for the website is returned (tests/events.db.test.ts)",
  "public/events-widget:GET": "open to everyone on purpose: it is only the script that draws the public events feed on another website; it holds nothing private (404 while Events is switched off)",
  "cron/attendance-reminders:GET": "the scheduler only, by secret (tested below: refused without it)",
  "hr-link/access:GET": "answers every signed-in person with yes/no flags for HR Studio's tab bar: Attendance Admin's door, and Recruitment's (careers.applications) with its open-openings count (tested below)",
};

/**
 * Module routes whose access is decided by the module's own roles, not by an ERP permission (the module's own tests
 * cover them). The Payment Desk ones that only need the door permission are in ROUTE_NEEDS above.
 */
const MODULE_ROUTES: [RegExp, string][] = [
  [/^payment-desk\//, "Payment Desk: the person's organisation role decides (routeAllowPa; tests/payadv-*.db.test.ts)"],
  [/^pd-token\//, "Payment Desk emailed link: the secret token is the key (tests/payadv-approvals.db.test.ts)"],
  [/^approvals\//, "Approval System: its own roles (lib/approvals/guard.ts route())"],
  [/^hr\//, "HR Studio: its own sign-in and roles (lib/hrstudio)"],
];
const moduleExempt = (key: string) => MODULE_ROUTES.some(([re]) => re.test(key));

// ---- Helpers ---------------------------------------------------------------------------------------
const ROLES = Object.keys(ROLE_TABLE);
const roleUser = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
  return { id: "00000000-0000-4000-8000-0000000000aa", authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants };
};
const expected = (role: string, n: Need) => {
  const has = new Set(ROLE_TABLE[role]);
  return (n.any ? n.any.some((x) => has.has(x)) : true) && (n.all ? n.all.every((x) => has.has(x)) : true);
};
const DENIED = /^(You don't have permission to|You can only do this in your own departments)/;
/** These answer null when not allowed (so they're called with real input, where allowed answers something). */
const NULL_WHEN_REFUSED = new Set(["changedSinceAction", "earliestSlotForServiceAction"]);
const isRefused = (name: string, result: unknown, thrown: unknown) => {
  if (thrown) return (thrown as { digest?: string }).digest === "NEXT_HTTP_ERROR_FALLBACK;403"; // forbidden()
  if (result === null) return NULL_WHEN_REFUSED.has(name);
  const m = (result as { ok?: boolean; message?: string; error?: string } | undefined)?.message;
  return typeof m === "string" && DENIED.test(m);
};

const actionsDir = path.resolve(__dirname, "../lib/actions");
const routesDir = path.resolve(__dirname, "../app/api");
const routeFiles = (dir: string, base = ""): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routeFiles(path.join(dir, e.name), base ? `${base}/${e.name}` : e.name) : e.name === "route.ts" ? [base] : []));

describe.skipIf(skip)("permission matrix: every action and route, as every default role (section 3.1)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN; // never upload from tests
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true, inventory: true });
    });
    await ensureDefaultRoles(db);
  }, 180_000);
  afterAll(() => pool.end());

  it("the default roles give exactly the permissions of section 3.1", () => {
    for (const r of DEFAULT_ROLES) expect([...r.permissions].sort(), r.name).toEqual([...ROLE_TABLE[r.name]].sort());
  });

  it("every server action is listed, and is allowed or refused for each role exactly as 3.1 says", async () => {
    const wrong: string[] = [];
    const unlisted: string[] = [];
    let calls = 0;
    for (const f of fs.readdirSync(actionsDir).filter((x) => x.endsWith(".ts") && !x.endsWith(".test.ts"))) {
      const mod = (await import(/* @vite-ignore */ path.join(actionsDir, f))) as Record<string, unknown>;
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        if (EXEMPT[name]) continue;
        const needs = NEEDS[name];
        if (!needs) {
          unlisted.push(`${f}: ${name}`);
          continue;
        }
        for (const need of needs) {
          for (const role of ROLES) {
            current = roleUser(role);
            let result: unknown;
            let thrown: unknown;
            try {
              result = await (fn as (...a: unknown[]) => Promise<unknown>)(...(need.args ?? []));
            } catch (e) {
              thrown = e;
            }
            calls++;
            const refused = isRefused(name, result, thrown);
            if (refused === expected(role, need)) wrong.push(`${name}${need.args ? `(${JSON.stringify(need.args)})` : ""} as ${role}: ${refused ? "refused" : "allowed"}, should be ${refused ? "allowed" : "refused"}`);
          }
        }
      }
    }
    current = null;
    expect(unlisted, "add these to NEEDS (or EXEMPT)").toEqual([]);
    expect(wrong).toEqual([]);
    expect(calls).toBeGreaterThan(900);
  }, 300_000);

  it("every route is listed, and is allowed or refused for each role exactly as 3.1 says", async () => {
    // Documents: who may see each kind (section 3.1: prices for POs and invoices, stock costs for supplier bills).
    const fileOf = async (kind: string) => (await db.execute<{ id: string }>(sql`select id from files where kind = ${kind} limit 1`)).rows[0]?.id;
    const [po, inv, bill] = [await fileOf("PO"), await fileOf("INVOICE"), await fileOf("BILL")];
    const fileNeeds: Need[] = [];
    if (po) fileNeeds.push({ all: ["orders.view", "orders.amounts"], args: [po] });
    if (inv) fileNeeds.push({ all: ["orders.view", "orders.amounts"], args: [inv] });
    if (bill) fileNeeds.push({ all: ["inventory.view", "money.stock_costs"], args: [bill] });
    expect(fileNeeds.length).toBeGreaterThanOrEqual(2);
    const item = (await db.execute<{ id: string }>(sql`select id from inv_items limit 1`)).rows[0]?.id ?? "00000000-0000-4000-8000-000000000000";

    const wrong: string[] = [];
    const unlisted: string[] = [];
    for (const r of routeFiles(routesDir)) {
      const mod = (await import(/* @vite-ignore */ path.join(routesDir, r, "route.ts"))) as Record<string, unknown>;
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        const fn = mod[method];
        if (typeof fn !== "function") continue;
        const key = `${r}:${method}`;
        if (ROUTE_EXEMPT[key]) continue;
        if (!ROUTE_NEEDS[key] && moduleExempt(key)) continue;
        const needs = key === "files/[id]:GET" ? fileNeeds : ROUTE_NEEDS[key];
        if (!needs) {
          unlisted.push(key);
          continue;
        }
        for (const need of needs) {
          for (const role of ROLES) {
            current = roleUser(role);
            const id = (need.args?.[0] as string | undefined) ?? item;
            const req = new NextRequest(`http://localhost/api/${r.replace("[id]", id)}`, method === "GET" ? {} : { method, body: "{}", headers: { "content-type": "application/json" } });
            let status = 0;
            try {
              const res = (await (fn as (req: Request, ctx: unknown) => Promise<Response>)(req, { params: Promise.resolve({ id }) })) as Response;
              status = res.status;
            } catch {
              status = 500; // got past the check, then failed on the empty test input
            }
            const refused = status === 403;
            if (refused === expected(role, need)) wrong.push(`${key}${need.args ? ` (${need.args[0]})` : ""} as ${role}: ${refused ? "refused" : `allowed (${status})`}, should be ${refused ? "allowed" : "refused"}`);
          }
        }
      }
    }
    current = null;
    expect(unlisted, "add these to ROUTE_NEEDS (or ROUTE_EXEMPT)").toEqual([]);
    expect(wrong).toEqual([]);
  }, 300_000);

  it("the limited customer list (crm.customer_list, for Skill Development): Admin only by default; the page's loader refuses everyone else; no enquiry, stage or price data comes back", async () => {
    // Written out by hand (not read from DEFAULT_ROLES): no default role except Admin holds it, so Skill Development staff get a role with just this ticked.
    const holders = ROLES.filter((r) => ROLE_TABLE[r].includes("crm.customer_list"));
    expect(holders).toEqual(["Admin"]);
    const { getCustomerList } = await import("@/lib/crm-m3-data");
    const wrong: string[] = [];
    for (const role of ROLES) {
      current = roleUser(role);
      let thrown: unknown;
      let result: Awaited<ReturnType<typeof getCustomerList>> | undefined;
      try {
        result = await getCustomerList("");
      } catch (e) {
        thrown = e;
      }
      const refused = (thrown as { digest?: string } | undefined)?.digest === "NEXT_HTTP_ERROR_FALLBACK;403";
      if (refused === holders.includes(role)) wrong.push(`${role}: ${refused ? "refused" : "allowed"}`);
      if (result) {
        // Only companies and contact people: nothing about enquiries, stages, prices, types, tags or certificates.
        for (const row of result.rows) {
          expect(Object.keys(row).sort()).toEqual(["city", "contacts", "id", "name"]);
          for (const c of row.contacts) expect(Object.keys(c).sort()).toEqual(["designation", "emails", "id", "name", "phones"]);
        }
      }
    }
    current = null;
    expect(wrong).toEqual([]);
  }, 60_000);

  it("the HR Studio link's access answer (hr-link/access) follows Attendance Admin's door, and Recruitment's (careers.applications), for every role; signed out gets all false", async () => {
    const route = (await import(/* @vite-ignore */ path.join(routesDir, "hr-link/access/route.ts"))) as { GET: () => Promise<Response> };
    const ask = async () => {
      const res = await route.GET();
      return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as { attendanceAdmin: boolean; hub: boolean; recruitment: boolean; openPositions: number | null } };
    };
    const wrong: string[] = [];
    for (const role of ROLES) {
      current = roleUser(role);
      const got = await ask();
      const admin = expected(role, { any: ["attendance.admin", "users.manage"] });
      const recruitment = expected(role, { any: ["careers.applications"] });
      const want = { attendanceAdmin: admin, hub: admin, recruitment, openPositions: recruitment ? got.body.openPositions : null };
      if (recruitment && typeof got.body.openPositions !== "number") wrong.push(`${role}: Recruitment without an open-openings count`);
      if (got.status !== 200 || got.cache !== "private, no-store" || JSON.stringify(got.body) !== JSON.stringify(want)) wrong.push(`${role}: ${got.status} ${JSON.stringify(got.body)}, should be ${JSON.stringify(want)}`);
    }
    current = null;
    const out = await ask();
    if (out.status !== 200 || out.body.attendanceAdmin || out.body.hub || out.body.recruitment || out.body.openPositions !== null) wrong.push(`signed out: ${out.status} ${JSON.stringify(out.body)}`);
    expect(wrong).toEqual([]);
  }, 60_000);

  it("the Attendance cron route is refused without the cron secret (or with a wrong one)", async () => {
    const { GET } = (await import(/* @vite-ignore */ path.join(routesDir, "cron/attendance-reminders/route.ts"))) as { GET: (req: Request) => Promise<Response> };
    const saved = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      expect((await GET(new Request("http://localhost/api/cron/attendance-reminders"))).status, "no secret set: refuses everyone").toBe(401);
      expect((await GET(new Request("http://localhost/api/cron/attendance-reminders", { headers: { authorization: "Bearer anything-at-all-123456" } }))).status, "no secret set, any bearer").toBe(401);
      process.env.CRON_SECRET = "a-secret-of-at-least-16-chars";
      expect((await GET(new Request("http://localhost/api/cron/attendance-reminders"))).status, "no header").toBe(401);
      expect((await GET(new Request("http://localhost/api/cron/attendance-reminders", { headers: { authorization: "Bearer a-wrong-secret-of-the-same-ln" } }))).status, "wrong secret").toBe(401);
    } finally {
      if (saved === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = saved;
    }
  });
});
