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
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} })); // NextResponse stays real: the Attendance routes answer with it (refusals included).
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

// ---- Section 3.1, written out ------------------------------------------------------------------
const VIEW_ALL: Permission[] = ["crm.view", "customers.view", "quotes.view", "orders.view", "planning.view", "inventory.view", "ratecard.view", "events.view"];
// Every role may see the events; Admin and Manager register them.
const EVENTS_SEE: Permission[] = ["events.view"];
const INSIGHTS: Permission[] = ["insights.crm", "insights.orders", "insights.planning", "insights.inventory"];
const ORDERS_FULL: Permission[] = ["orders.view", "orders.po", "orders.billing", "orders.payments", "orders.cancel"];
const PLANNING_FULL: Permission[] = ["planning.view", "planning.book", "planning.blocks", "planning.operate", "planning.machines"];
const ATT_USE: Permission[] = ["attendance.use"]; // Attendance: every default role; Admin also has attendance.admin (HR), through ALL_PERMISSIONS
const INVENTORY_FULL: Permission[] = ["inventory.view", "inventory.receive", "inventory.use", "inventory.adjust", "inventory.count", "inventory.reorder", "inventory.items", "inventory.suppliers"];
// Every role may open the Payment Desk; inside it, the person's organisation role decides (tests/payadv-*.db.test.ts).
const PAYDESK: Permission[] = ["payadv.access"];
// Audio Translation (the meeting-documentation tool) is open to every default role, so every role
// has this one permission. An admin can untick it per role under Settings > Roles.
const AUDIO: Permission = "audio.use";
// Every role fills in approval forms and opens HR Studio (their own profile); the module roles above that come from approvals.* and hr.*.
const DOORS: Permission[] = ["approvals.use", "hr.use"];
const ROLE_TABLE: Record<string, Permission[]> = {
  // Section 3.1 plus the approval / payment split: Accounts records venue payments, Admin doesn't.
  Admin: ALL_PERMISSIONS.filter((p) => p !== "inventory.use_own_jobs" && p !== "venues.payments.record"),
  Manager: ["actions.on_behalf", "crm.view", "crm.edit", "crm.stages", "crm.import", "crm.routing.view", "crm.routing.edit", "customers.view", "customers.edit", "quotes.view", "quotes.edit", "quotes.status", ...ORDERS_FULL, ...PLANNING_FULL, ...INVENTORY_FULL, "ratecard.view", "ratecard.rates", "ratecard.time_materials", "venues.view", "venues.availability", "venues.settings", "venues.bookings", "venues.bookings.approve", "openings.manage", ...INSIGHTS, "money.sale_prices", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, "payadv.authority", "approvals.hr_approve", "approvals.spend_approve", "hr.manage", "events.view", "events.edit"],
  Sales: ["crm.view", "crm.edit", "crm.import", "customers.view", "customers.edit", "quotes.view", "quotes.edit", "quotes.status", "orders.view", "planning.view", "venues.view", "ratecard.view", "insights.crm", "money.sale_prices", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  Accounts: ["crm.view", "customers.view", "quotes.view", ...ORDERS_FULL, "planning.view", "inventory.view", "venues.view", "venues.payments.record", "ratecard.view", "insights.orders", "money.sale_prices", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, "payadv.finance", ...EVENTS_SEE],
  Planner: ["customers.view", "quotes.view", "orders.view", ...PLANNING_FULL, "inventory.view", "inventory.use", "ratecard.view", "ratecard.time_materials", "insights.planning", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  Operator: ["planning.view", "planning.operate", "inventory.use_own_jobs", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  Store: ["orders.view", "planning.view", ...INVENTORY_FULL, "ratecard.view", "insights.inventory", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  Viewer: [...VIEW_ALL, "crm.routing.view", "venues.view", ...INSIGHTS, "money.sale_prices", "money.stock_costs", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, "approvals.view_all"],
  // The website's roles (WEBSITE-BACKOFFICE-MAP.md section 5).
  Marketing: ["crm.view", "crm.edit", "crm.import", "crm.routing.view", "customers.view", "customers.edit", "quotes.view", "venues.view", "openings.manage", "insights.crm", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  HOD: ["crm.view", "crm.edit", "customers.view", "quotes.view", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  "Venue manager": ["crm.view", "crm.edit", "customers.view", "venues.view", "venues.availability", "venues.bookings", "venues.bookings.approve", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  "Training coordinator": ["crm.view", "crm.edit", "customers.view", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, ...EVENTS_SEE],
  // Job applications from the website (never the CRM) go to HR; HR also runs HR Studio and the job openings.
  HR: ["crm.view", "crm.edit", "customers.view", "openings.manage", "careers.applications", ...PAYDESK, AUDIO, ...DOORS, ...ATT_USE, "hr.manage", "approvals.hr_approve", ...EVENTS_SEE],
};

// ---- What each action and route needs ------------------------------------------------------------
/** any: allowed with any one of these. all: needs every one. args: what to call it with. */
type Need = { any?: Permission[]; all?: Permission[]; args?: unknown[] };
const p = (...any: Permission[]): Need[] => [{ any }];

const NEEDS: Record<string, Need[]> = {
  // CRM
  quickAddLeadAction: p("crm.edit"), moveLeadAction: p("crm.edit"), setLeadPriorityAction: p("crm.edit"), bulkMoveAction: p("crm.edit"), bulkAssignAction: p("crm.edit"),
  bulkAddTagAction: p("crm.edit"), deleteLeadsAction: p("crm.edit"), restoreLeadsAction: p("crm.edit"), loadLeadDetail: p("crm.view"), createLeadAction: p("crm.edit"),
  updateLeadAction: p("crm.edit"), addLeadNoteAction: p("crm.edit"), logLeadContactAction: p("crm.edit"), findDuplicatesAction: p("crm.view"), createTagAction: p("crm.edit"),
  planActivityAction: p("crm.edit"), markActivityDoneAction: p("crm.edit"), cancelActivityAction: p("crm.edit"), linkLeadToCustomerAction: p("crm.edit"),
  setTodayViewAction: p("crm.stages"), setStageFoldedAction: p("crm.stages"), renameStageAction: p("crm.stages"), setStageColorAction: p("crm.stages"), setStageProbabilityAction: p("crm.stages"),
  addStageAction: p("crm.stages"), reorderStagesAction: p("crm.stages"), moveStageAction: p("crm.stages"), deleteStageAction: p("crm.stages"),
  previewImportAction: p("crm.import"), importLeadsAction: p("crm.import"), problemRowsAction: p("crm.import"),
  // Settings lists (sources, lost reasons, tags, inventory lists)
  addCrmListItem: p("settings.edit"), updateCrmListItem: p("settings.edit"), setCrmListItemActive: p("settings.edit"), moveCrmListItem: p("settings.edit"), deleteCrmListItem: p("settings.edit"),
  saveSettings: p("settings.edit"),
  saveListItemAction: p("settings.edit"), moveListItemAction: p("settings.edit"), saveMealsLinksAction: p("settings.edit"), saveModulesAction: p("settings.edit"),
  // Settings > Website
  saveWebsiteRoutesAction: p("crm.routing.edit"), saveWebsiteEmailsAction: p("crm.routing.edit"),
  // Venues
  saveHallAction: p("venues.availability"), setVenueDaysAction: p("venues.availability"), saveVenueSettingsAction: p("venues.settings"), saveVenueEmailsAction: p("venues.settings"), saveVenuePaymentsAction: p("venues.settings"),
  // Venues > Holidays: the ERP's one holiday list moves every department's machine schedules, so changing it also needs Planning's right.
  addVenueHolidayAction: [{ all: ["venues.availability", "planning.machines"] }], setVenueHolidayKindAction: [{ all: ["venues.availability", "planning.machines"], args: [999_999, "NATIONAL"] }],
  deleteVenueHolidayAction: [{ all: ["venues.availability", "planning.machines"], args: [999_999] }],
  saveOpeningAction: p("openings.manage"), setOpeningStatusAction: p("openings.manage"), setApplicationStatusAction: p("careers.applications"),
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
  // Orders & Billing
  loadTicketDetail: p("orders.view"), moveTicketBackAction: p("orders.cancel"), cancelTicketAction: p("orders.cancel"), checkPoNumber: p("orders.po"), addPoAction: p("orders.po"),
  checkInvoiceNumber: p("orders.billing"), addInvoiceAction: p("orders.billing"), recordPaymentAction: p("orders.payments"), addFollowUpAction: p("orders.payments"),
  loadReminder: p("orders.payments"), logReminderAction: p("orders.payments"),
  registerUpload: [
    { any: ["orders.po"], args: [{ kind: "PO" }] },
    { any: ["orders.billing"], args: [{ kind: "INVOICE" }] },
    { any: ["inventory.receive"], args: [{ kind: "BILL" }] },
    { any: ["planning.book", "planning.operate"], args: [{ kind: "JOB" }] },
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
  // Events
  saveEventAction: p("events.edit"), setEventWebsiteAction: p("events.edit"), setEventCancelledAction: p("events.edit"), deleteEventAction: p("events.edit"),
  saveEventPageAction: p("events.edit"),
  // Rate Card
  updateRates: p("ratecard.rates"), setServiceActive: p("ratecard.rates"), setNoMaterialsNeeded: p("ratecard.time_materials"), saveServiceTimeAction: p("ratecard.time_materials"), setServiceMaterialsAction: p("ratecard.time_materials"),
  // Inventory
  saveItemAction: p("inventory.items"), saveSupplierAction: p("inventory.suppliers"), previewItemImportAction: p("inventory.items"), importItemsAction: p("inventory.items"), itemProblemRowsAction: p("inventory.items"),
  receiveStockAction: p("inventory.receive"), issueStockAction: p("inventory.use", "inventory.use_own_jobs"), adjustStockAction: p("inventory.adjust"), reverseDocumentAction: p("inventory.adjust"),
  startCountAction: p("inventory.count"), saveCountLineAction: p("inventory.count"), completeCountAction: p("inventory.count"), discardCountAction: p("inventory.count"),
  markOrderedAction: p("inventory.reorder"), clearOrderedAction: p("inventory.reorder"),
  // Auto-refresh
  changedSinceAction: [{ any: ["crm.view"], args: ["crm", null] }, { any: ["orders.view"], args: ["orders", null] }, { any: ["inventory.view"], args: ["inventory", null] }],
  // Users, roles, shared devices, PINs
  saveUserAction: p("users.manage"), resetPasswordAction: p("users.manage"), deactivateUserAction: p("users.manage"), reactivateUserAction: p("users.manage"), signOutUserAction: p("users.manage"),
  saveRoleAction: p("users.manage"), copyRoleAction: p("users.manage"), deleteRoleAction: p("users.manage"), markThisDeviceSharedAction: p("users.manage"), stopSharingThisDeviceAction: p("users.manage"),
  revokeDeviceAction: p("users.manage"), setUserPinAction: p("users.manage"), clearUserPinAction: p("users.manage"),
};

/** Actions every signed-in person (or nobody) may use; they check their own credentials. */
const EXEMPT: Record<string, string> = {
  signIn: "the demo password gate, before anyone signs in",
  signInWithPassword: "signing in", signOutAction: "signing out", chooseNewPassword: "their own first password", changePassword: "their own password",
  updateProfile: "their own name and mobile", signOutSession: "their own devices", signOutEverywhere: "their own devices", setOwnPin: "their own PIN",
  tryAsAction: "demo sign-in (demo site only, tested in demo-mode.db.test.ts)",
  pinSignInAction: "PIN sign-in on a shared device (tested in floor.db.test.ts)", floorSignOutAction: "ending a PIN session",
};

const ROUTE_NEEDS: Record<string, Need[]> = {
  "billing-export:POST": p("orders.billing"),
  "activity/export:GET": p("users.manage"),
  // Settings > Users > Import from Excel (the onboarding workbook).
  "settings/onboarding-template:GET": p("users.manage"),
  "settings/onboarding-import:POST": p("users.manage"),
  "crm/import-template:GET": p("crm.import"),
  "crm/export:GET": p("crm.view"),
  "planning/insights:GET": p("insights.planning"),
  "planning/holidays-template:GET": p("planning.machines"),
  "planning/jobs/export:GET": p("planning.view"),
  "inventory/insights:GET": p("insights.inventory"),
  "inventory/import-template:GET": p("inventory.items"),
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
  // Attendance: listed (and checked with custom roles too) by the Attendance tests below; here, as every default role.
  "attendance/debug-ip:GET": p("attendance.use", "attendance.admin", "users.manage"), "attendance/files/[id]:GET": p("attendance.use", "attendance.admin", "users.manage"),
  "attendance/files/upload:POST": p("attendance.use", "attendance.admin", "users.manage"), "attendance/notifications/unread:GET": p("attendance.use", "attendance.admin", "users.manage"),
  "attendance/push/latest:GET": p("attendance.use", "attendance.admin", "users.manage"), "attendance/export:GET": p("attendance.admin", "users.manage"), // no ?report= is the HR path
  // Recruitment staff routes: listed (and checked with custom roles too) by the Recruitment tests below; here, as every default role (only the Admin holds either permission).
  "recruitment/candidates/export:GET": p("recruitment.use", "recruitment.admin", "users.manage"), "recruitment/offers/[id]/letter:GET": p("recruitment.use", "recruitment.admin", "users.manage"),
  "recruitment/resume/[id]:GET": p("recruitment.use", "recruitment.admin", "users.manage"), "recruitment/notifications/unread:GET": p("recruitment.use", "recruitment.admin", "users.manage"),
  // Who may see a document depends on its kind (filled in with real files below).
  "files/[id]:GET": [],
  // Payment Desk: ERP1 only decides who may open the module. What a person may do inside an organisation is
  // checked per organisation (tests/payadv-*.db.test.ts). Someone with no organisation gets 404, never data.
  "payment-desk/staff/search:GET": p("payadv.access"),
  "payment-desk/vendors/search:GET": p("payadv.access"),
  "payment-desk/vendors/[id]/bank-accounts:GET": p("payadv.access"),
  "payment-desk/staff/import-template:GET": p("payadv.access"),
  "payment-desk/vendors/import-template:GET": p("payadv.access"),
};
const ROUTE_EXEMPT: Record<string, string> = {
  "auth/[...all]:GET": "Better Auth itself (sign-in, sessions)",
  "auth/[...all]:POST": "Better Auth itself (sign-in, sessions)",
  "public/events:GET": "open to everyone on purpose: only events switched on for the website are returned (tests/events.db.test.ts)",
  "public/events/[slug]:GET": "open to everyone on purpose: only events switched on for the website are returned (tests/events.db.test.ts)",
  "public/events/[slug]/page:GET": "open to everyone on purpose: only the cleaned page of an event switched on for the website is returned (tests/event-pages.db.test.ts)",
  "public/events/[slug]/poster:GET": "open to everyone on purpose: only the uploaded poster of an event switched on for the website is returned (tests/events.db.test.ts)",
  "public/events-widget:GET": "open to everyone on purpose: it is only the script that draws the public events feed on another website; it holds nothing private",
  "cron/clean-up:GET": "Vercel Cron only, by secret (tested in retention.db.test.ts)",
  "health:GET": "hosting health check: answers only {ok:true|false}, no data, no sign-in",
  "cron/attendance-reminders:GET": "Vercel Cron only, by secret (tested below: refused without it)",
  // Recruitment's public routes: allowed signed out, a token is required; each is tested below (as every role and signed out, with valid and invalid tokens).
  "recruitment/offer/[token]/letter:GET": "public: the candidate's offer letter, by the offer's token (tested below)",
  "recruitment/interview/[token]/ics:GET": "public: the interview's calendar file, by its token (tested below)",
  "recruitment/upload:POST": "public: an upload ticket, only for an open application form's token (tested below)",
  "public/jobs:GET": "public: the open jobs with a working application form, no counts (tested below)",
  "hr-link/access:GET": "answers every signed-in person with three yes/no flags (which ERP1 modules HR Studio may draw a tab for); each flag is the module's own door, and the ERP modules overview shares Attendance Admin's door (tested below: every role, and signed out gets all false)",
  "files/upload:POST": "same permission table as registerUpload (UPLOAD_PERMS), checked above; needs file storage",
  // The website's server, by signature, never a signed-in person (tested in public-api.db.test.ts).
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
// ---- Attendance (ported from the App Hub) ----------------------------------------------------------------
const ATT_MEMBER: Need[] = p("attendance.use", "attendance.admin", "users.manage");
const ATT_HR: Need[] = p("attendance.admin", "users.manage");
/** Every default role has attendance.use, so these hand-built roles (what an Admin could create in Settings > Roles) are what show a refusal. */
const ATT_EXTRA_ROLES: Record<string, Permission[]> = {
  "Custom: no Attendance": ["crm.view", "customers.view", "orders.view"],
  "Custom: Attendance member only": ["attendance.use"],
  "Custom: Attendance HR only": ["attendance.admin"],
  "Custom: users.manage only": ["users.manage"],
};
const ATT_ROLES = [...Object.keys(ROLE_TABLE), ...Object.keys(ATT_EXTRA_ROLES)];
const BAD_DAY = "not-a-day"; // every argument below fails the action's own check, so nothing is written whoever is allowed
const ATT_NEEDS: Record<string, Need[]> = {
  // staff (members)
  checkInAction: [{ any: ATT_MEMBER[0].any, args: [null] }], checkOutAction: [{ any: ATT_MEMBER[0].any, args: [null] }],
  previewLeaveAction: [{ any: ATT_MEMBER[0].any, args: ["x", BAD_DAY, BAD_DAY, "none"] }],
  beginUploadAction: [{ any: ATT_MEMBER[0].any, args: ["a.pdf", 10, "application/pdf"] }],
  applyLeaveAction: [{ any: ATT_MEMBER[0].any, args: [{ leaveTypeId: "x", startDate: BAD_DAY, endDate: BAD_DAY, halfDay: "none", reason: "" }] }],
  cancelLeaveAction: [{ any: ATT_MEMBER[0].any, args: ["x"] }],
  applyWfhAction: [{ any: ATT_MEMBER[0].any, args: [{ date: BAD_DAY, reason: "" }] }],
  applyRegularizationAction: [{ any: ATT_MEMBER[0].any, args: [{ date: BAD_DAY, missed: "both", reason: "" }] }],
  applyPlanAction: [{ any: ATT_MEMBER[0].any, args: [{ date: BAD_DAY, checkIn: "", checkOut: "" }] }],
  applyCompoffAction: [{ any: ATT_MEMBER[0].any, args: [{ workedDate: BAD_DAY, type: "full", reason: "" }] }],
  applyEarlyDepartureAction: [{ any: ATT_MEMBER[0].any, args: [""] }],
  cancelRequestAction: [{ any: ATT_MEMBER[0].any, args: ["wfh", "x"] }],
  addTimeAction: [{ any: ATT_MEMBER[0].any, args: [{ projectId: "x", date: BAD_DAY, hours: 1, description: "" }] }],
  deleteTimeAction: [{ any: ATT_MEMBER[0].any, args: ["x"] }],
  submitWeekAction: [{ any: ATT_MEMBER[0].any, args: [BAD_DAY] }],
  decideAction: [{ any: ATT_MEMBER[0].any, args: ["leave", "x", true, ""] }],
  sendWishAction: [{ any: ATT_MEMBER[0].any, args: [{ toUserId: "x", type: "birthday", date: BAD_DAY, message: "" }] }],
  searchPeopleAction: [{ any: ATT_MEMBER[0].any, args: ["a"] }],
  subscribePushAction: [{ any: ATT_MEMBER[0].any, args: [null] }],
  unsubscribePushAction: [{ any: ATT_MEMBER[0].any, args: ["x"] }],
  markNoticesReadAction: [{ any: ATT_MEMBER[0].any, args: ["x"] }],
  // HR
  updatePersonAction: [{ any: ATT_HR[0].any, args: ["x", { managerId: null, shiftId: null, employmentType: "staff", dateOfJoining: null, dateOfBirth: null }] }],
  saveSettingsAction: [{ any: ATT_HR[0].any, args: [{ officeIps: ["not an address"] }] }],
  saveShiftAction: [{ any: ATT_HR[0].any, args: [{ name: "" }] }],
  deleteShiftAction: [{ any: ATT_HR[0].any, args: ["x"] }],
  saveLeaveTypeAction: [{ any: ATT_HR[0].any, args: [{ name: "" }] }],
  deleteLeaveTypeAction: [{ any: ATT_HR[0].any, args: ["x"] }],
  saveHolidayAction: [{ any: ATT_HR[0].any, args: [{ date: BAD_DAY, name: "", isOptional: false }] }],
  deleteHolidayAction: [{ any: ATT_HR[0].any, args: ["x"] }],
  saveProjectAction: [{ any: ATT_HR[0].any, args: [{ name: "", description: "", isActive: true }] }],
  deleteProjectAction: [{ any: ATT_HR[0].any, args: ["x"] }],
  adjustBalanceAction: [{ any: ATT_HR[0].any, args: [{ userId: "x", leaveTypeId: "x", year: 2026, days: 1, remark: "" }] }],
  postAnnouncementAction: [{ any: ATT_HR[0].any, args: [{ title: "", content: "" }] }],
  deleteAnnouncementAction: [{ any: ATT_HR[0].any, args: ["x"] }],
  timesheetLogsAction: [{ any: ATT_HR[0].any, args: ["x", BAD_DAY] }],
  checkStorageAction: [{ any: ATT_HR[0].any, args: [] }],
};
/** The routes: key = folder under app/api. `query` picks the export report (no ?report= is the HR path). */
const ATT_ROUTES: { route: string; method: string; query?: string; need: Need }[] = [
  { route: "attendance/debug-ip", method: "GET", need: ATT_MEMBER[0] },
  { route: "attendance/files/[id]", method: "GET", need: ATT_MEMBER[0] },
  { route: "attendance/files/upload", method: "POST", need: ATT_MEMBER[0] },
  { route: "attendance/notifications/unread", method: "GET", need: ATT_MEMBER[0] },
  { route: "attendance/push/latest", method: "GET", need: ATT_MEMBER[0] },
  { route: "attendance/export", method: "GET", query: "?report=mine", need: ATT_MEMBER[0] },
  { route: "attendance/export", method: "GET", query: "?report=monthly", need: ATT_HR[0] },
  { route: "attendance/export", method: "GET", query: "?report=balance&year=2026", need: ATT_HR[0] },
];

// ---- Recruitment (ported from the App Hub) ---------------------------------------------------------------
const REC_RECRUITER: Need[] = p("recruitment.use", "recruitment.admin", "users.manage"); // opens the module (a "use" holder must also manage a department)
const REC_GLOBAL: Need[] = p("recruitment.admin", "users.manage"); // HR: every department, and Settings
/** Only the Admin holds either permission by default, so these hand-built roles (what an Admin could make in Settings > Roles) show the refusals. */
const REC_EXTRA_ROLES: Record<string, Permission[]> = {
  "Custom: no Recruitment": ["crm.view", "customers.view", "orders.view"],
  "Custom: Recruitment use only": ["recruitment.use"],
  "Custom: Recruitment HR only": ["recruitment.admin"],
  "Custom: users.manage only": ["users.manage"],
};
const CUSTOM_ROLES: Record<string, Permission[]> = { ...ATT_EXTRA_ROLES, ...REC_EXTRA_ROLES };
const REC_ROLES = [...Object.keys(ROLE_TABLE), ...Object.keys(REC_EXTRA_ROLES)];
const REC_USER = "00000000-0000-4000-8000-0000000000aa"; // the matrix's test user (roleUser)
const NOT_AN_ID = "x"; // every argument below fails the action's own check (not an id, an empty form ...), so nothing is written whoever is allowed
const TOO_MANY_NAMES = Array.from({ length: 31 }, (_, i) => `Round ${i}`);
const rec = (need: Need[], ...args: unknown[]): Need[] => [{ any: need[0].any, args }];
const REC_NEEDS: Record<string, Need[]> = {
  // recruiters: HR (every department) or a department manager (their departments)
  saveJobAction: rec(REC_RECRUITER, null, {}), setJobStatusAction: rec(REC_RECRUITER, NOT_AN_ID, "open"), deleteJobAction: rec(REC_RECRUITER, NOT_AN_ID),
  saveFormAction: rec(REC_RECRUITER, null, {}), setFormActiveAction: rec(REC_RECRUITER, NOT_AN_ID, true), deleteFormAction: rec(REC_RECRUITER, NOT_AN_ID),
  setStageAction: rec(REC_RECRUITER, [], "new"), addNoteAction: rec(REC_RECRUITER, NOT_AN_ID, "a note"), rescreenAction: rec(REC_RECRUITER, NOT_AN_ID),
  searchPeopleAction: rec(REC_RECRUITER, "zz-nobody-has-this-name"), candidateOptionsAction: rec(REC_RECRUITER, "zz-nobody-has-this-name"),
  scheduleInterviewAction: rec(REC_RECRUITER, {}), feedbackAction: rec(REC_RECRUITER, NOT_AN_ID, {}), cancelInterviewAction: rec(REC_RECRUITER, NOT_AN_ID),
  createOfferAction: rec(REC_RECRUITER, {}), generateLetterAction: rec(REC_RECRUITER, NOT_AN_ID), sendOfferAction: rec(REC_RECRUITER, NOT_AN_ID), withdrawOfferAction: rec(REC_RECRUITER, NOT_AN_ID),
  markNoticesReadAction: rec(REC_RECRUITER, NOT_AN_ID),
  // HR only (Settings)
  saveDepartmentAction: rec(REC_GLOBAL, null, {}), setDepartmentActiveAction: rec(REC_GLOBAL, NOT_AN_ID, true), deleteDepartmentAction: rec(REC_GLOBAL, NOT_AN_ID),
  addRecruiterAction: rec(REC_GLOBAL, NOT_AN_ID, NOT_AN_ID), removeRecruiterAction: rec(REC_GLOBAL, NOT_AN_ID),
  // HR only, ERP1's own addition: a hired candidate becomes an HR Studio employee (the id is not an id, so nothing is ever written whoever is allowed)
  hrStudioChoicesAction: rec(REC_GLOBAL, NOT_AN_ID), addToHrStudioAction: rec(REC_GLOBAL, NOT_AN_ID, {}),
  saveRoundNamesAction: rec(REC_GLOBAL, TOO_MANY_NAMES), saveEmailTemplatesAction: rec(REC_GLOBAL, {}),
};
/** The routes for staff. Key = folder under app/api. */
const REC_ROUTES: { route: string; method: string; need: Need }[] = [
  { route: "recruitment/candidates/export", method: "GET", need: REC_RECRUITER[0] },
  { route: "recruitment/offers/[id]/letter", method: "GET", need: REC_RECRUITER[0] },
  { route: "recruitment/resume/[id]", method: "GET", need: REC_RECRUITER[0] },
  { route: "recruitment/notifications/unread", method: "GET", need: REC_RECRUITER[0] },
];
/** The routes anyone may call, signed out too: a token (or an open job) is what they need. Tested below. */
const REC_PUBLIC_ROUTES = ["recruitment/offer/[token]/letter", "recruitment/interview/[token]/ics", "recruitment/upload", "public/jobs"];
const REC_T = { form: "zzmatrixopenform00000001", formClosedJob: "zzmatrixclosedform0000001", formOther: "zzmatrixotherform00000001", ics: "zzmatrixicstoken00000001", ics2: "zzmatrixicstoken00000002", offer: "zzmatrixoffertoken00000001" };
const REC_REFUSED_NO_DEPARTMENT = "Recruitment is for HR and department managers only.";

/** A department with a manager (the test user), open and closed jobs, forms, two candidates with an interview each, and a draft offer. */
async function seedRec() {
  await cleanRec();
  const one = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows[0] as Record<string, string>;
  const dept = await one("insert into rec_departments (name) values ('ZZ matrix department') returning id");
  const other = await one("insert into rec_departments (name) values ('ZZ matrix other department') returning id");
  await pool.query("insert into rec_dept_admins (user_id, department_id) values ($1, $2)", [REC_USER, dept.id]);
  const job = async (title: string, department: string, status: string) =>
    (await one("insert into rec_jobs (title, department_id, status, description, requirements, vacancies) values ($1, $2, $3::rec_job_status, $4, $5, 7) returning id", [title, department, status, `About ${title}`, `Needs for ${title}`])).id;
  const open = await job("ZZ matrix open job", dept.id, "open");
  const closed = await job("ZZ matrix closed job", dept.id, "closed");
  const otherOpen = await job("ZZ matrix other open job", other.id, "open");
  const form = (name: string, jobId: string, token: string) => pool.query("insert into rec_forms (name, job_id, public_token, fields) values ($1, $2, $3, $4::jsonb)", [name, jobId, token, JSON.stringify([{ id: "q_file", type: "file", label: "Certificate", required: false }])]);
  await form("ZZ matrix form", open, REC_T.form);
  await form("ZZ matrix closed-job form", closed, REC_T.formClosedJob);
  await form("ZZ matrix other form", otherOpen, REC_T.formOther);
  const cand = async (name: string, email: string) => (await one("insert into rec_candidates (name, email, phone, job_id, department_id) values ($1, $2, '+91 90000 00000', $3, $4) returning id", [name, email, open, dept.id])).id;
  const c1 = await cand("ZZ Matrix Alice", "zz-alice@example.com");
  const c2 = await cand("ZZ Matrix Bob", "zz-bob@example.com");
  for (const [c, t] of [[c1, REC_T.ics], [c2, REC_T.ics2]] as const) {
    await pool.query("insert into rec_interviews (candidate_id, job_id, round_name, scheduled_at, interviewer_id, calendar_token) values ($1, $2, 'HR Round', now() + interval '3 days', $3, $4)", [c, open, REC_USER, t]);
  }
  await pool.query("insert into rec_offers (candidate_id, job_id, department_id, salary, joining_date, expires_at, response_token) values ($1, $2, $3, 500000, current_date + 30, current_date + 7, $4)", [c1, open, dept.id, REC_T.offer]);
  return { dept: dept.id, other: other.id, c1, c2 };
}
async function cleanRec() {
  const depts = (await pool.query("select id from rec_departments where name like 'ZZ matrix %'")).rows.map((r) => r.id as string);
  if (!depts.length) return;
  const inDepts = "(select id from rec_jobs where department_id = any($1::uuid[]))";
  await pool.query("delete from rec_offers where department_id = any($1::uuid[])", [depts]);
  await pool.query(`delete from rec_interviews where job_id in ${inDepts}`, [depts]);
  await pool.query("delete from rec_candidates where department_id = any($1::uuid[])", [depts]);
  await pool.query(`delete from rec_forms where job_id in ${inDepts}`, [depts]);
  await pool.query("delete from rec_jobs where department_id = any($1::uuid[])", [depts]);
  await pool.query("delete from rec_dept_admins where department_id = any($1::uuid[])", [depts]);
  await pool.query("delete from rec_departments where id = any($1::uuid[])", [depts]);
}
/** Recruitment's two lookup actions throw (HttpError) instead of answering { ok: false }; the rest answer like Attendance's. */
const recRefused = (name: string, result: unknown, thrown: unknown) => {
  if (thrown) {
    const t = thrown as { status?: number; message?: string; digest?: string };
    return t.status === 403 ? DENIED.test(t.message ?? "") : t.digest === "NEXT_HTTP_ERROR_FALLBACK;403";
  }
  return isRefused(name, result, thrown);
};
const recMessage = (result: unknown, thrown: unknown) => (thrown as { message?: string } | undefined)?.message ?? (result as { error?: string } | undefined)?.error;

// ---- Helpers ---------------------------------------------------------------------------------------
const ROLES = Object.keys(ROLE_TABLE);
const roleUser = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role) ?? { name: role, scopeOwnDepartments: false, permissions: CUSTOM_ROLES[role] };
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
  return { id: "00000000-0000-4000-8000-0000000000aa", authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants };
};
const expected = (role: string, n: Need) => {
  const has = new Set(ROLE_TABLE[role] ?? CUSTOM_ROLES[role]);
  return (n.any ? n.any.some((x) => has.has(x)) : true) && (n.all ? n.all.every((x) => has.has(x)) : true);
};
const DENIED = /^(You don't have permission to|You can only do this in your own departments)/;
/** These answer null when not allowed (so they're called with real input, where allowed answers something). */
const NULL_WHEN_REFUSED = new Set(["changedSinceAction", "earliestSlotForServiceAction"]);
const isRefused = (name: string, result: unknown, thrown: unknown) => {
  if (thrown) return (thrown as { digest?: string }).digest === "NEXT_HTTP_ERROR_FALLBACK;403"; // forbidden()
  if (result === null) return NULL_WHEN_REFUSED.has(name);
  const a = result as { ok?: boolean; message?: string; error?: string } | undefined;
  const m = a?.message ?? a?.error; // Attendance actions answer { ok: false, error }
  return typeof m === "string" && DENIED.test(m);
};

const actionsDir = path.resolve(__dirname, "../lib/actions");
const attActionsDir = path.resolve(__dirname, "../lib/attendance/actions");
const recActionsDir = path.resolve(__dirname, "../lib/recruitment/actions");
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
  afterAll(async () => {
    await cleanRec();
    await pool.end();
  });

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
    if (po) fileNeeds.push({ all: ["orders.view", "money.sale_prices"], args: [po] });
    if (inv) fileNeeds.push({ all: ["orders.view", "money.sale_prices"], args: [inv] });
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

  // ---- Attendance (ported from the App Hub): member = attendance.use, HR = attendance.admin, ERP Admin (users.manage) = both ----------------
  // Every default role has attendance.use, so the default roles only show "allowed"; the roles an Admin could build by hand show the refusals.

  it("every Attendance server action is listed, and is allowed or refused for each role (default and custom) exactly as the permissions say", async () => {
    const wrong: string[] = [];
    const unlisted: string[] = [];
    let calls = 0;
    for (const f of fs.readdirSync(attActionsDir).filter((x) => x.endsWith(".ts") && !x.endsWith(".test.ts"))) {
      const mod = (await import(/* @vite-ignore */ path.join(attActionsDir, f))) as Record<string, unknown>;
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        const needs = ATT_NEEDS[name];
        if (!needs) {
          unlisted.push(`${f}: ${name}`);
          continue;
        }
        for (const need of needs) {
          for (const role of ATT_ROLES) {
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
            if (refused === expected(role, need)) wrong.push(`${f}: ${name} as ${role}: ${refused ? "refused" : "allowed"}, should be ${refused ? "allowed" : "refused"}`);
          }
          // Signed out: refused with the sign-in message, never allowed.
          current = null;
          let result: unknown;
          try {
            result = await (fn as (...a: unknown[]) => Promise<unknown>)(...(need.args ?? []));
          } catch {
            result = "threw";
          }
          calls++;
          if ((result as { error?: string } | undefined)?.error !== SIGNED_OUT_MESSAGE) wrong.push(`${f}: ${name} signed out: not refused with the sign-in message (${JSON.stringify(result)?.slice(0, 120)})`);
        }
      }
    }
    current = null;
    expect(unlisted, "add these to ATT_NEEDS").toEqual([]);
    expect(wrong).toEqual([]);
    expect(Object.keys(ATT_NEEDS).length).toBe(35 + 1); // the App Hub's 35 server actions and the ERP's markNoticesReadAction
    expect(calls).toBeGreaterThan(300);
  }, 300_000);

  it("every Attendance route is listed, and is allowed or refused for each role (default and custom) exactly as the permissions say; signed out gets 401", async () => {
    const found = routeFiles(routesDir).filter((r) => r.startsWith("attendance/"));
    const listed = new Set(ATT_ROUTES.map((c) => c.route));
    expect(found.filter((r) => !listed.has(r)), "add these to ATT_ROUTES").toEqual([]);
    expect(ATT_ROUTES.map((c) => c.route).filter((r) => !found.includes(r)), "listed but no such route").toEqual([]);
    const wrong: string[] = [];
    let calls = 0;
    const item = "00000000-0000-4000-8000-000000000000";
    for (const c of ATT_ROUTES) {
      const mod = (await import(/* @vite-ignore */ path.join(routesDir, c.route, "route.ts"))) as Record<string, unknown>;
      const fn = mod[c.method] as (req: Request, ctx: unknown) => Promise<Response>;
      const run = async () => {
        const req = new NextRequest(`http://localhost/api/${c.route.replace("[id]", item)}${c.query ?? ""}`, c.method === "GET" ? {} : { method: c.method, body: "{}", headers: { "content-type": "application/json" } });
        try {
          return (await fn(req, { params: Promise.resolve({ id: item }) })).status;
        } catch {
          return 500; // got past the check, then failed on the empty test input
        }
      };
      for (const role of ATT_ROLES) {
        current = roleUser(role);
        const status = await run();
        calls++;
        const refused = status === 403;
        if (refused === expected(role, c.need)) wrong.push(`${c.route}${c.query ?? ""}:${c.method} as ${role}: ${refused ? "refused" : `allowed (${status})`}, should be ${refused ? "allowed" : "refused"}`);
      }
      current = null;
      const out = await run();
      calls++;
      if (out !== 401) wrong.push(`${c.route}${c.query ?? ""}:${c.method} signed out: ${out}, should be 401`);
    }
    current = null;
    expect(wrong).toEqual([]);
    expect(calls).toBeGreaterThan(100);
  }, 120_000);

  // ---- Recruitment (ported from the App Hub): recruiter = recruitment.use (and a department), HR = recruitment.admin, ERP Admin (users.manage) = both ----
  // Only the Admin holds either permission by default, so the default roles show "refused" everywhere else; the hand-built roles show the middle cases.

  it("every Recruitment server action is listed, and is allowed or refused for each role (default and custom) exactly as the permissions say; signed out gets the sign-in message", async () => {
    await seedRec(); // the test user manages one department, so "Use Recruitment only" is a working recruiter
    const wrong: string[] = [];
    const unlisted: string[] = [];
    let calls = 0;
    const adminFile = path.join(recActionsDir, "admin.ts");
    const mod = (await import(/* @vite-ignore */ adminFile)) as Record<string, unknown>;
    for (const [name, fn] of Object.entries(mod)) {
      if (typeof fn !== "function") continue;
      const needs = REC_NEEDS[name];
      if (!needs) {
        unlisted.push(`admin.ts: ${name}`);
        continue;
      }
      for (const need of needs) {
        for (const role of REC_ROLES) {
          current = roleUser(role);
          let result: unknown;
          let thrown: unknown;
          try {
            result = await (fn as (...a: unknown[]) => Promise<unknown>)(...(need.args ?? []));
          } catch (e) {
            thrown = e;
          }
          calls++;
          const refused = recRefused(name, result, thrown);
          if (refused === expected(role, need)) wrong.push(`${name} as ${role}: ${refused ? "refused" : "allowed"}, should be ${refused ? "allowed" : "refused"} (${recMessage(result, thrown)})`);
        }
        current = null; // signed out: refused with the sign-in message, never allowed
        let result: unknown;
        let thrown: unknown;
        try {
          result = await (fn as (...a: unknown[]) => Promise<unknown>)(...(need.args ?? []));
        } catch (e) {
          thrown = e;
        }
        calls++;
        const t = thrown as { status?: number } | undefined;
        if (recMessage(result, thrown) !== SIGNED_OUT_MESSAGE || (t && t.status !== 401)) wrong.push(`${name} signed out: not refused with the sign-in message (${JSON.stringify(result)?.slice(0, 120)} ${t?.status ?? ""})`);
      }
    }
    current = null;
    // The files that hold nothing but the public actions must be exactly the ones tested in the next test.
    const others = fs.readdirSync(recActionsDir).filter((x) => x.endsWith(".ts") && !x.endsWith(".test.ts") && x !== "admin.ts" && x !== "apply.ts");
    expect(others, "a new actions file: list its actions here").toEqual([]);
    expect(unlisted, "add these to REC_NEEDS").toEqual([]);
    expect(wrong).toEqual([]);
    expect(Object.keys(REC_NEEDS).length).toBe(25 + 1 + 2); // the App Hub's 25 staff actions, the ERP's markNoticesReadAction and the two "Add to HR Studio" actions
    expect(Object.keys(mod).filter((k) => typeof mod[k] === "function").length).toBe(28);
    expect(calls).toBeGreaterThan(300);
  }, 300_000);

  it("a 'Use Recruitment' holder who manages no department opens nothing: every staff action and route refuses them (HR-only ones by permission)", async () => {
    await seedRec();
    await pool.query("delete from rec_dept_admins where user_id = $1", [REC_USER]);
    const wrong: string[] = [];
    current = roleUser("Custom: Recruitment use only");
    const mod = (await import(/* @vite-ignore */ path.join(recActionsDir, "admin.ts"))) as Record<string, unknown>;
    for (const [name, need] of Object.entries(REC_NEEDS)) {
      let result: unknown;
      let thrown: unknown;
      try {
        result = await (mod[name] as (...a: unknown[]) => Promise<unknown>)(...(need[0].args ?? []));
      } catch (e) {
        thrown = e;
      }
      const m = recMessage(result, thrown);
      const global = need[0].any === REC_GLOBAL[0].any;
      if (global ? !DENIED.test(m ?? "") : m !== REC_REFUSED_NO_DEPARTMENT) wrong.push(`${name}: ${JSON.stringify(m)}`);
    }
    for (const c of REC_ROUTES) {
      const mod2 = (await import(/* @vite-ignore */ path.join(routesDir, c.route, "route.ts"))) as Record<string, (req: Request, ctx: unknown) => Promise<Response>>;
      const id = "00000000-0000-4000-8000-000000000000";
      const res = await mod2[c.method](new NextRequest(`http://localhost/api/${c.route.replace("[id]", id)}`), { params: Promise.resolve({ id }) });
      if (res.status !== 403) wrong.push(`${c.route}: ${res.status}`);
    }
    await pool.query("insert into rec_dept_admins (user_id, department_id) select $1, id from rec_departments where name = 'ZZ matrix department'", [REC_USER]);
    current = null;
    expect(wrong).toEqual([]);
  });

  it("every Recruitment staff route is listed, and is allowed or refused for each role (default and custom) exactly as the permissions say; signed out gets 401", async () => {
    await seedRec();
    const found = routeFiles(routesDir).filter((r) => r.startsWith("recruitment/") || r === "public/jobs"); // the other public routes (events, website API) are listed under ROUTE_EXEMPT with their own tests
    const listed = new Set([...REC_ROUTES.map((c) => c.route), ...REC_PUBLIC_ROUTES]);
    expect(found.filter((r) => !listed.has(r)), "add these to REC_ROUTES (staff) or REC_PUBLIC_ROUTES (public, and test them below)").toEqual([]);
    expect([...listed].filter((r) => !found.includes(r)), "listed but no such route").toEqual([]);
    const wrong: string[] = [];
    let calls = 0;
    const item = "00000000-0000-4000-8000-000000000000";
    for (const c of REC_ROUTES) {
      const mod = (await import(/* @vite-ignore */ path.join(routesDir, c.route, "route.ts"))) as Record<string, unknown>;
      const fn = mod[c.method] as (req: Request, ctx: unknown) => Promise<Response>;
      const run = async () => {
        const req = new NextRequest(`http://localhost/api/${c.route.replace("[id]", item)}`);
        try {
          return (await fn(req, { params: Promise.resolve({ id: item }) })).status;
        } catch {
          return 500; // got past the check, then failed on the empty test input
        }
      };
      for (const role of REC_ROLES) {
        current = roleUser(role);
        const status = await run();
        calls++;
        const refused = status === 403;
        if (refused === expected(role, c.need)) wrong.push(`${c.route}:${c.method} as ${role}: ${refused ? "refused" : `allowed (${status})`}, should be ${refused ? "allowed" : "refused"}`);
      }
      current = null;
      const out = await run();
      calls++;
      if (out !== 401) wrong.push(`${c.route}:${c.method} signed out: ${out}, should be 401`);
    }
    current = null;
    expect(wrong).toEqual([]);
    expect(calls).toBeGreaterThan(40);
  }, 120_000);

  it("the HR Studio link's access answer (hr-link/access) is exactly each module's own door: for every role (default and custom) the Recruitment flag follows recruiter rights and the Attendance and ERP-modules flags follow Attendance Admin; signed out gets all false", async () => {
    await seedRec();
    const route = (await import(/* @vite-ignore */ path.join(routesDir, "hr-link/access/route.ts"))) as { GET: () => Promise<Response> };
    const ask = async () => {
      const res = await route.GET();
      return { status: res.status, cache: res.headers.get("cache-control"), body: (await res.json()) as { recruitment: boolean; attendanceAdmin: boolean; hub: boolean } };
    };
    const wrong: string[] = [];
    for (const role of [...new Set([...REC_ROLES, ...ATT_ROLES])]) {
      current = roleUser(role);
      const got = await ask();
      // The matrix user manages one department (seedRec), so "Use Recruitment" alone is enough to open the module here.
      const want = { recruitment: expected(role, REC_RECRUITER[0]), attendanceAdmin: expected(role, ATT_HR[0]), hub: expected(role, ATT_HR[0]) };
      if (got.status !== 200 || got.cache !== "private, no-store" || JSON.stringify(got.body) !== JSON.stringify(want)) wrong.push(`${role}: ${got.status} ${JSON.stringify(got.body)}, should be ${JSON.stringify(want)}`);
    }
    // "Use Recruitment" with no department opens nothing in the module, so it draws no tab either (HR and the Admin are unaffected).
    await pool.query("delete from rec_dept_admins where user_id = $1", [REC_USER]);
    for (const role of ["Custom: Recruitment use only", "Custom: Recruitment HR only", "Admin"]) {
      current = roleUser(role);
      const got = (await ask()).body.recruitment;
      const want = role !== "Custom: Recruitment use only";
      if (got !== want) wrong.push(`${role} with no department: ${got}, should be ${want}`);
    }
    current = null;
    const out = await ask();
    if (out.status !== 200 || out.body.recruitment || out.body.attendanceAdmin || out.body.hub) wrong.push(`signed out: ${out.status} ${JSON.stringify(out.body)}`);
    await pool.query("insert into rec_dept_admins (user_id, department_id) select $1, id from rec_departments where name = 'ZZ matrix department'", [REC_USER]);
    expect(wrong).toEqual([]);
  }, 60_000);

  it("Recruitment's public routes and actions work signed out, the same for every role; they need a valid token, and a token opens only its own thing", async () => {
    const seed = await seedRec();
    const saved = process.env.BLOB_READ_WRITE_TOKEN;
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_zzmatrix_0123456789abcdefghijklmnopqrstuv"; // signs upload tickets offline; nothing is uploaded
    const callers: (string | null)[] = [null, ...REC_ROLES];
    const as_ = (who: string | null) => { current = who ? roleUser(who) : null; };
    const wrong: string[] = [];
    const same = new Map<string, Set<string>>(); // what each check answered, over all callers: must be one answer
    const note = (key: string, v: string) => { if (!same.has(key)) same.set(key, new Set()); same.get(key)!.add(v); };
    try {
      const ics = ((await import(/* @vite-ignore */ path.join(routesDir, "recruitment/interview/[token]/ics/route.ts"))) as { GET: (r: Request, c: unknown) => Promise<Response> }).GET;
      const letter = ((await import(/* @vite-ignore */ path.join(routesDir, "recruitment/offer/[token]/letter/route.ts"))) as { GET: (r: Request, c: unknown) => Promise<Response> }).GET;
      const upload = ((await import(/* @vite-ignore */ path.join(routesDir, "recruitment/upload/route.ts"))) as { POST: (r: Request) => Promise<Response> }).POST;
      const feed = (await import(/* @vite-ignore */ path.join(routesDir, "public/jobs/route.ts"))) as { GET: () => Promise<Response>; OPTIONS: () => Response };
      const pub = (await import(/* @vite-ignore */ path.join(recActionsDir, "apply.ts"))) as Record<string, (...a: unknown[]) => Promise<{ ok: boolean; error?: string }>>;
      expect(Object.keys(pub).filter((k) => typeof pub[k] === "function").sort(), "a new public action: test it here").toEqual(["answerOfferAction", "startPublicExtraUpload", "startPublicUpload", "submitPublicApplication"]);
      const byToken = (fn: (r: Request, c: unknown) => Promise<Response>, token: string) => fn(new Request("http://localhost/x"), { params: Promise.resolve({ token }) });
      const ticket = (clientPayload: unknown, pathname: string) => upload(new Request("http://localhost/api/recruitment/upload", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "blob.generate-client-token", payload: { pathname, clientPayload: JSON.stringify(clientPayload), multipart: false, callbackUrl: "https://erp.example.test/api/recruitment/upload" } }),
      }));
      const uploadId = "5a3c1c1e-6c1f-4b8f-9a53-0b2f6c0c9d11";
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      for (const who of callers) {
        as_(who);
        const label = who ?? "signed out";
        // The calendar file: its own token only
        const ok = await byToken(ics, REC_T.ics);
        const body = await ok.text();
        if (ok.status !== 200 || !/text\/calendar/.test(ok.headers.get("content-type") ?? "") || !body.includes("ZZ Matrix Alice") || body.includes("ZZ Matrix Bob") || body.includes("zz-bob")) wrong.push(`ics valid token as ${label}: ${ok.status}`);
        note("ics", body.replace(/DTSTAMP:\S+/g, ""));
        for (const bad of ["zzmatrixnosuchtoken0001", "short", "../etc/passwd", `${REC_T.ics}'`, ""]) {
          const s = (await byToken(ics, bad)).status;
          if (s !== 404) wrong.push(`ics token ${JSON.stringify(bad)} as ${label}: ${s}, should be 404`);
        }
        // The offer letter: a draft offer is never given out; an unknown token finds nothing
        for (const tok of [REC_T.offer, "zzmatrixnosuchoffer0001", "short"]) {
          const s = (await byToken(letter, tok)).status;
          if (s !== 404) wrong.push(`offer letter token ${tok} as ${label}: ${s}, should be 404`);
        }
        // The upload ticket: only for an open form's token, in the applicant's own new folder
        const good = await ticket({ token: REC_T.form, uploadId }, `local/recruitment/resumes/${uploadId}/resume.pdf`);
        const goodJson = (await good.json()) as { clientToken?: string };
        if (good.status !== 200 || !goodJson.clientToken) wrong.push(`upload ticket with a valid form token as ${label}: ${good.status}`);
        for (const [what, payload, pathname] of [
          ["no token", { uploadId }, `local/recruitment/resumes/${uploadId}/resume.pdf`],
          ["a wrong token", { token: "zzmatrixnosuchform00001", uploadId }, `local/recruitment/resumes/${uploadId}/resume.pdf`],
          ["an interview token", { token: REC_T.ics, uploadId }, `local/recruitment/resumes/${uploadId}/resume.pdf`],
          ["another folder", { token: REC_T.form, uploadId }, `local/attendance/leave/${uploadId}/resume.pdf`],
          ["a candidate's own id", { token: REC_T.form, uploadId: seed.c1 }, `local/recruitment/resumes/${seed.c1}/resume.pdf`],
          ["a form of a closed job", { token: REC_T.formClosedJob, uploadId }, `local/recruitment/resumes/${uploadId}/resume.exe`],
        ] as [string, unknown, string][]) {
          const r = await ticket(payload, pathname);
          const j = (await r.json()) as { clientToken?: string };
          if (r.status !== 400 || j.clientToken) wrong.push(`upload ticket with ${what} as ${label}: ${r.status}, should be 400`);
        }
        const bareUpload = await upload(new Request("http://localhost/api/recruitment/upload", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
        if (bareUpload.status !== 400) wrong.push(`upload with an empty body as ${label}: ${bareUpload.status}`);
        // The feed: the same list for everyone, open jobs with a working form only, no counts
        const res = await feed.GET();
        const text = await res.text();
        note("feed", text);
        const json = JSON.parse(text) as { jobs: { title: string }[] };
        const titles = json.jobs.map((j) => j.title).filter((t) => t.startsWith("ZZ matrix")).sort();
        if (res.status !== 200 || Object.keys(json).join() !== "jobs" || titles.join("|") !== "ZZ matrix open job|ZZ matrix other open job") wrong.push(`feed as ${label}: ${res.status} ${titles.join("|")}`);
        if (/ZZ matrix closed job|ZZ Matrix Alice|ZZ Matrix Bob|zz-alice|zz-bob|zzmatrixics|zzmatrixoffer|"vacancies"|"count"|"total"|"applicants"|"applications"|"candidates"|"id":/i.test(text)) wrong.push(`feed as ${label} leaks something internal`);
        if (feed.OPTIONS().status !== 204) wrong.push(`feed preflight as ${label}`);
        // The public actions: allowed for everyone, they answer by their own rules
        const none = "zzmatrixnosuchform00001";
        const results: [string, { ok: boolean; error?: string }][] = [
          ["startPublicUpload, no such form", await pub.startPublicUpload(none, "cv.pdf", 100)],
          ["startPublicUpload, an open form", await pub.startPublicUpload(REC_T.form, "cv.pdf", 100)],
          ["startPublicExtraUpload, no such form", await pub.startPublicExtraUpload(none, uploadId, "q_file", "c.pdf", 100)],
          ["startPublicExtraUpload, a form's file question", await pub.startPublicExtraUpload(REC_T.form, uploadId, "q_file", "c.pdf", 100)],
          ["submitPublicApplication, no such form", await pub.submitPublicApplication(none, {})],
          ["submitPublicApplication, a real form but nothing filled in", await pub.submitPublicApplication(REC_T.form, {})],
          ["answerOfferAction, no such offer", await pub.answerOfferAction(none, true)],
          ["answerOfferAction, a draft offer", await pub.answerOfferAction(REC_T.offer, true)],
        ];
        for (const [what, r] of results) {
          const denied = !r.ok && (DENIED.test(r.error ?? "") || r.error === SIGNED_OUT_MESSAGE);
          if (denied) wrong.push(`${what} as ${label}: refused as if it needed a sign-in (${r.error})`);
          note(what, JSON.stringify(r).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>"));
        }
        const expectOk = [1, 3];
        results.forEach(([what, r], i) => { if (r.ok !== expectOk.includes(i)) wrong.push(`${what} as ${label}: ok = ${r.ok}`); });
      }
      spy.mockRestore();
      for (const [k, v] of same) if (v.size !== 1) wrong.push(`${k}: the answer differs between callers (${v.size} different answers)`);
      // Nothing was written by all that: the draft offer is still a draft, no candidate was added.
      expect((await pool.query("select status from rec_offers where response_token = $1", [REC_T.offer])).rows[0].status).toBe("draft");
      expect(Number((await pool.query("select count(*) from rec_candidates where department_id = $1", [seed.dept])).rows[0].count)).toBe(2);
    } finally {
      current = null;
      if (saved === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
      else process.env.BLOB_READ_WRITE_TOKEN = saved;
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it("the public openings feed does not list a job once it closes, and a draft is never listed", async () => {
    const seed = await seedRec();
    current = null;
    const feed = (await import(/* @vite-ignore */ path.join(routesDir, "public/jobs/route.ts"))) as { GET: () => Promise<Response> };
    const titles = async () => ((await (await feed.GET()).json()) as { jobs: { title: string }[] }).jobs.map((j) => j.title).filter((t) => t.startsWith("ZZ matrix")).sort();
    expect(await titles()).toEqual(["ZZ matrix open job", "ZZ matrix other open job"]);
    await pool.query("update rec_jobs set status = 'closed' where title = 'ZZ matrix open job'");
    expect(await titles()).toEqual(["ZZ matrix other open job"]);
    await pool.query("update rec_jobs set status = 'draft' where title = 'ZZ matrix other open job'");
    expect(await titles()).toEqual([]);
    await pool.query("update rec_jobs set status = 'open' where title = 'ZZ matrix open job'");
    await pool.query("update rec_departments set is_active = false where id = $1", [seed.dept]);
    expect(await titles(), "an inactive department's jobs are not listed").toEqual([]);
  });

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
