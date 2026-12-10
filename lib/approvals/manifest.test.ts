/**
 * Approval System: the module manifest (which hub card is the module, who sees which menu item, review paths, page headings, the on/off switch).
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 */
import { describe, expect, it } from "vitest";
import {
  FULL_ACCESS_ROLES, approvalsApps, appForType, canSee, decidesIn, parseRecommendationPath, parseReviewPath, reviewHref, hasFullAccess, isApprovalsUrl, isGroup, isModuleEnabled, isDgOnly, pageHeading, typeHeading, type ApprovalsRole,
} from "@/lib/approvals/approvals.manifest";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

const pagesOf = (roles: ApprovalsRole[], app: "hr" | "exp") =>
  approvalsApps.find((a) => a.key === app)!.nav.flatMap((e) => (isGroup(e) ? e.items : [e])).filter((i) => canSee(i, roles)).map((i) => i.label);

describe("approvals/manifest: which hub card is the module, and who sees which menu item", () => {
  eq("card url: path, full address and trailing slash match", () => [isApprovalsUrl("/approvals"), isApprovalsUrl("https://hub.mccia.org/approvals"), isApprovalsUrl("https://hub.mccia.org/approvals/")], [true, true, true]);
  eq("card url: other paths do not", () => [isApprovalsUrl("https://x.org/settings/approvals"), isApprovalsUrl("https://x.org/other"), isApprovalsUrl("/approvals-old")], [false, false, false]);
  eq("card url: the entry pages of HR Approval and Expenditure Approval match when written without a domain, other approvals pages and other sites do not", () => [isApprovalsUrl("/approvals/hr/new"), isApprovalsUrl("/approvals/expenses/new"), isApprovalsUrl("https://x.org/approvals/hr/new"), isApprovalsUrl("/approvals/hr/all"), isApprovalsUrl("/approvals/hr/new/x")], [true, true, false, false, false]);
  eq("apps: which application raises each kind of request (HR and large expenditure: HR Approval; a small expense: Expenditure)", () => [appForType("hr"), appForType("expenditure_large"), appForType("expenditure_small")], ["hr", "hr", "exp"]);
  eq("menu: a form is for everyone", () => canSee({ label: "F", href: "/f", form: true }, ["requester"]), true);
  eq("menu: any other page without a role list needs full access, which the Director General alone does not have (their menu is the Recommended Queue)", () => [canSee({ label: "L", href: "/l" }, ["requester"]), ...FULL_ACCESS_ROLES.map((r) => canSee({ label: "L", href: "/l" }, ["requester", r]))], [false, true, false, true, true]);
  eq("menu: the DG alone is told apart from a DG who also reviews or oversees", () => [isDgOnly(["requester", "dg"]), isDgOnly(["requester", "dg", "approver"]), isDgOnly(["requester", "dg", "viewer"]), isDgOnly(["requester", "approver"])], [true, false, false, false]);
  eq("menu: reports and budgets are not for the Director General", () => [canSee({ label: "R", href: "/r", roles: ["viewer", "approvals_admin"] }, ["requester", "dg"]), canSee({ label: "Q", href: "/q", roles: ["dg"] }, ["requester", "dg"])], [false, true]);
  eq("menu: a section is kept for everyone (its pages decide what is left in it)", () => canSee({ label: "S", items: [] }, ["requester"]), true);
  eq("menu: admin-only item is hidden from a requester and shown to an admin", () => [canSee({ label: "A", href: "/a", roles: ["approvals_admin"] }, ["requester"]), canSee({ label: "A", href: "/a", roles: ["approvals_admin"] }, ["requester", "approvals_admin"])], [false, true]);
  eq("full access: a plain requester has none, each of the four roles has it", () => [hasFullAccess(["requester"]), ...FULL_ACCESS_ROLES.map((r) => hasFullAccess(["requester", r]))], [false, true, true, true, true]);
  eq("a plain requester sees the forms and their own Approved Forms: HR, Expenditure, Budget Approval and Approved Forms in HR Approval, Expenses in Expenditure", () => [pagesOf(["requester"], "hr"), pagesOf(["requester"], "exp")], [["HR", "Expenditure", "Budget Approval", "Approved Forms"], ["Expenses"]]);
  eq("menu: the budget lists (All, Approved, Pending, Rejected Budgets) are for full access, not a plain requester", () => [pagesOf(["requester"], "hr").some((l) => /Budgets$/.test(l)), ["All Budgets", "Approved Budgets", "Pending Budgets", "Rejected Budgets"].every((l) => pagesOf(["requester", "viewer"], "hr").includes(l))], [false, true]);
  eq("menu: in Expenditure an approver is offered 'Waiting for Me', an oversight role 'All Pending', and nobody gets the old 'Pending' that showed everything to everyone", () => [pagesOf(["requester", "approver"], "exp").includes("Waiting for Me"), pagesOf(["requester", "approver"], "exp").includes("All Pending"), pagesOf(["requester", "viewer"], "exp").includes("All Pending"), pagesOf(["requester", "viewer"], "exp").includes("Waiting for Me"), pagesOf(["requester", "approvals_admin"], "exp").includes("Pending")], [true, false, true, false, false]);
  eq("full access still has the forms, and more", () => [FULL_ACCESS_ROLES.every((r) => pagesOf(["requester", r], "hr").includes("HR") && pagesOf(["requester", r], "exp").includes("Expenses")), pagesOf(["requester", "viewer"], "hr").length > 2], [true, true]);
});

describe("approvals/manifest: the HR and Expenditure places under Approval System, each with Pending, Approved and Rejected", () => {
  eq("review: the path names a place and a list, and nothing else is one", () => [parseReviewPath(["review", "hr", "pending"]), parseReviewPath(["review", "expenditure", "rejected"]), parseReviewPath(["review", "hr"]), parseReviewPath(["review", "events", "pending"]), parseReviewPath(["review", "hr", "pending", "x"]), parseReviewPath(["hr", "pending"])], [{ key: "hr", tab: "pending" }, { key: "expenditure", tab: "rejected" }, null, null, null, null]);
  eq("review: the Director General's Recommended place has a tab each for HR and Expenditure, and nothing else is one", () => [parseRecommendationPath(["review", "recommendation", "hr"]), parseRecommendationPath(["review", "recommendation", "expenditure"]), parseRecommendationPath(["review", "recommendation"]), parseRecommendationPath(["review", "recommendation", "events"]), parseRecommendationPath(["review", "hr", "pending"])], ["hr", "expenditure", null, null, null]);
  eq("review: where each place opens", () => [reviewHref("hr"), reviewHref("expenditure"), reviewHref("recommendation")], ["/approvals/review/hr/pending", "/approvals/review/expenditure/pending", "/approvals/review/recommendation/hr"]);
  eq("review: anyone in the hub works Budget as their own queue (they may be picked); someone who only oversees sees every budget by status", () => [decidesIn("budget", ["requester"]), decidesIn("budget", ["requester", "viewer"]), decidesIn("budget", ["requester", "approvals_admin", "viewer"]), decidesIn("budget", ["requester", "dg"]), decidesIn("hr", ["requester"]), decidesIn("hr", ["requester", "approver"])], [true, false, false, true, false, true]);
});

describe("approvals/manifest: page headings", () => {
  eq("headings: each page names its kind (HR, Expenditure, Budget), personal lists their own name over Approval System, mixed and set-up pages Approval System; a request's own page heads itself", () => [
    "/approvals/hr/new", "/approvals/hr/all", "/approvals/expenditures/new", "/approvals/expenses/approved", "/approvals/budget/new", "/approvals/budget/all",
    "/approvals/review/hr/pending", "/approvals/review/expenditure/approved", "/approvals/review/budget/rejected",
    "/approvals/my-requests", "/approvals/my/approved", "/approvals/decided/approved", "/approvals/my-pending-approvals", "/approvals/my-approvals", "/approvals/watching/all",
    "/approvals/timeline", "/approvals/inbox", "/settings/approvals/settings", "/approvals/requests/11111111-1111-4111-8111-111111111111", "/approvals/requests/x/edit", "/approvals/requests/x/revise",
  ].map((p) => { const h = pageHeading(p); return h ? `${h.title}${h.subtitle ? ` / ${h.subtitle}` : ""}` : null; }), [
    "HR Approval", "HR Approval", "Expenditure Approval", "Expenditure Approval", "Budget Approval", "Budget Approval",
    "HR Approval", "Expenditure Approval", "Budget Approval",
    "My Submitted Requests / Approval System", "My Approved Requests / Approval System", "My Approved Requests / Approval System", "Pending My Approval / Approval System", "My Approval History / Approval System", "All Approvals / Approval System",
    "Approval System", "Approval System", "Approval System", null, null, "Revise Budget",
  ]);
  eq("headings: a request's kind", () => (["hr", "expenditure_large", "expenditure_small", "budget"] as const).map(typeHeading), ["HR Approval", "Expenditure Approval", "Expenditure Approval", "Budget Approval"]);
});

describe("approvals/manifest: the module is on unless it is switched off on purpose", () => {
  eq("module setting: unset, empty and true all mean on", () => [isModuleEnabled(undefined), isModuleEnabled(""), isModuleEnabled("  "), isModuleEnabled("true"), isModuleEnabled("TRUE"), isModuleEnabled("1")], [true, true, true, true, true, true]);
  eq("module setting: false, 0, off and no switch it off (any case, spaces ignored)", () => [isModuleEnabled("false"), isModuleEnabled(" False "), isModuleEnabled("0"), isModuleEnabled("off"), isModuleEnabled("NO")], [false, false, false, false, false]);
});
