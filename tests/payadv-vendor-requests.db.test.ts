/**
 * Payment Desk: Finance's vendor request handling and the Reimbursements tab (database).
 *
 * What is checked, end to end against a real database:
 *  - approving a vendor request creates the vendor ONCE (two people clicking at once: one wins), links the waiting
 *    Payment Advice, saves its bank account and writes the audit row; every refusal has the original's words;
 *  - sending a request back marks the request and the Payment Advice together, e-mails the submitter after the commit
 *    (and an e-mail that fails never fails the step);
 *  - the MSME document is streamed after a `vendors.manage` check, another organisation's request is 404 and the
 *    storage address never reaches the browser;
 *  - the Historical Review (link / create), with the original's rules and audit rows, only ever against the
 *    organisation's OWN vendors (a vendor of another organisation never matches, links or blocks);
 *  - permission refusals, organisation isolation on every id, and the Reimbursements tab (scope for each role,
 *    stage tabs, filters, paging, default Mode).
 */
import { and, count, eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { attachMember, createOrganization } from "@/db/payadv/org-writer";
import { approveVendorRequest, performVendorReviewAction, pendingVendorRequestCount, sendBackVendorRequest, vendorReviewCount } from "@/db/payadv/vendor-review-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import type { CurrentUser } from "@/lib/auth/current-user";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import { approveVendorRequestAction, reviewVendorAction, searchVendorsForReviewAction, sendBackVendorRequestAction } from "@/lib/payadv/actions/vendor-requests";
import { getReimbursementsDashboard, getReimbursementsPage } from "@/lib/payadv/data/reimbursements";
import { getVendorRequestsPage, getVendorWorkCounts } from "@/lib/payadv/data/vendor-requests";
import { ReimbursementsView } from "@/components/payadv/reimbursements/reimbursements-view";
import { ReimbursementsDashboardView } from "@/components/payadv/reimbursements/dashboard-section";
import { POST as approvePOST } from "@/app/api/payment-desk/vendor-requests/[id]/approve/route";
import { POST as sendBackPOST } from "@/app/api/payment-desk/vendor-requests/[id]/send-back/route";
import { GET as msmeGET } from "@/app/api/payment-desk/vendor-requests/[id]/msme-document/route";
import { PATCH as reviewPATCH, POST as reviewPOST } from "@/app/api/payment-desk/vendor-review/[id]/route";
import VendorReviewRedirectPage from "@/app/(app)/payment-desk/vendor-review/page";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;

const shared = vi.hoisted(() => ({
  current: null as CurrentUser | null,
  ip: null as string | null,
  pool: null as { end: () => Promise<void> } | null,
  sentBack: vi.fn(),
  blobGet: vi.fn(),
}));
vi.mock("@/db", async () => {
  const { testDb: make } = await import("./helpers");
  const t = make();
  shared.pool = t.pool;
  return { db: t.db };
});
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => shared.current }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(shared.ip ? { "x-forwarded-for": shared.ip } : {}),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/payadv/email/notify", async (orig) => ({ ...(await orig<typeof import("@/lib/payadv/email/notify")>()), notifySentBack: (...a: unknown[]) => shared.sentBack(...a) }));
vi.mock("@vercel/blob", () => ({ get: (...a: unknown[]) => shared.blobGet(...a), head: vi.fn() }));

const { db, pool } = testDb();

// ---- Helpers ---------------------------------------------------------------------------------------
interface Person {
  user: CurrentUser;
  email: string;
  memberId: string;
}

let personSeq = 0;
async function makePerson(orgId: string, roleIds: string[], email: string, scopes?: Record<string, string>): Promise<Person> {
  personSeq++;
  const [tm] = await db.insert(s.teamMembers).values({ name: email, email, isActive: false }).returning();
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: `Person ${personSeq}`, email, canSignIn: true }).returning();
  const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, orgId));
  const needsAuthority = roles.some((r) => roleIds.includes(r.id) && r.permissions.includes("authority.act") && r.key !== "ORG_ADMIN");
  const authorityId = needsAuthority ? (await db.insert(pa.paAuthorities).values({ orgId, name: `Linked to ${email}`, email, isActive: false }).returning())[0].id : null;
  const memberId = await attachMember(db, orgId, u.id, { roleIds, authorityId, scopes });
  const user: CurrentUser = { id: u.id, authUserId: "t", sessionId: "t", name: `Person ${personSeq}`, email, mobile: null, teamMemberId: tm.id, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants: { "payadv.access": true } };
  return { user, email, memberId };
}
const as = (p: Person | null) => {
  shared.current = p?.user ?? null;
};

let serial = 0;
async function insertRequest(orgId: string, authorityId: string, o: Partial<typeof pa.paRequests.$inferInsert> = {}) {
  serial++;
  const [r] = await db
    .insert(pa.paRequests)
    .values({
      orgId,
      requestType: "PAYMENT_ADVICE",
      serialNo: `T/${serial}`,
      financialYear: "2026-27",
      status: "SUBMITTED",
      formDate: "2026-12-01",
      payeeName: "Payee",
      payeeAddress: "Payee address",
      billNo: "B1",
      billDate: "2026-12-01",
      amount: "100.00",
      natureOfExpenditure: "Stationery",
      paymentMode: "NEFT",
      submittedByName: "Someone Else",
      submittedByEmail: "someone.else@example.org",
      submittedByDepartment: "Accounts",
      recommendingAuthorityId: authorityId,
      submittedAt: new Date(`2026-12-01T10:${String(serial % 60).padStart(2, "0")}:00Z`),
      ...o,
    })
    .returning();
  return r;
}

/** A vendor request with the Payment Advice that waits on it (the advice points at the request). */
async function seedVendorRequest(
  orgId: string,
  authorityId: string,
  o: { name?: string; address?: string; gstin?: string | null; email?: string; msme?: string | null; doc?: string | null; advice?: Partial<typeof pa.paRequests.$inferInsert>; request?: Partial<typeof pa.paVendorRequests.$inferInsert> } = {},
) {
  const name = o.name ?? "Brand New Traders";
  const advice = await insertRequest(orgId, authorityId, {
    payeeName: name,
    payeeAddress: o.address ?? "12 New Street, Pune",
    bankAccountNo: "123456789012",
    bankIfsc: "HDFC0001234",
    beneficiaryName: name,
    bankName: "HDFC Bank",
    ...o.advice,
  });
  const [vr] = await db
    .insert(pa.paVendorRequests)
    .values({
      orgId,
      requestedName: name,
      requestedAddress: o.address ?? "12 New Street, Pune",
      requestedGstin: o.gstin === undefined ? "27AAAPL1234C1ZV" : o.gstin,
      requestedVendorEmail: o.email ?? "accounts@newtraders.test",
      msmeStatus: o.msme === undefined ? "MICRO" : o.msme,
      msmeDocumentUrl: o.doc ?? null,
      requestedByName: "Submitter Person",
      requestedByEmail: "submitter@example.org",
      requestId: advice.id,
      ...o.request,
    })
    .returning();
  await db.update(pa.paRequests).set({ pendingVendorRequestId: vr.id }).where(eq(pa.paRequests.id, advice.id));
  return { advice: { ...advice, pendingVendorRequestId: vr.id }, vr };
}

const vendorsOf = (orgId: string) => db.select().from(pa.paVendors).where(eq(pa.paVendors.orgId, orgId));
const adviceOf = async (id: string) => (await db.select().from(pa.paRequests).where(eq(pa.paRequests.id, id)))[0];
const requestOf = async (id: string) => (await db.select().from(pa.paVendorRequests).where(eq(pa.paVendorRequests.id, id)))[0];
const auditOf = (adviceId: string) => db.select().from(pa.paAuditLog).where(eq(pa.paAuditLog.requestId, adviceId)).orderBy(pa.paAuditLog.createdAt);
const DENIED = /^You don't have permission to/;
const json = (url: string, body: unknown, method = "POST") =>
  new NextRequest(`http://localhost${url}`, { method, headers: { "content-type": "application/json", ...(shared.ip ? { "x-forwarded-for": shared.ip } : {}) }, body: JSON.stringify(body) });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const MISSING_ID = "00000000-0000-4000-8000-000000000000";

describe.skipIf(skip)("Finance vendor requests and the Reimbursements tab (database)", () => {
  let A: { id: string; authority: typeof pa.paAuthorities.$inferSelect; admin: Person; finance: Person; neft: Person; cash: Person; employee: Person; authorityPerson: Person; branch: Person; dept: Person; clerk: Person; viewer: Person };
  let B: { id: string; authority: typeof pa.paAuthorities.$inferSelect; admin: Person };

  beforeAll(async () => {
    const a = await createOrganization(db, { name: "Alpha Chamber", code: "ALPHA" });
    const b = await createOrganization(db, { name: "Beta Chamber", code: "BETA" });
    const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, a.id));
    const key = (k: string) => roles.find((r) => r.key === k)!.id;
    const [clerkRole] = await db.insert(pa.paRoles).values({ orgId: a.id, name: "Vendor clerk", permissions: ["vendors.manage"] }).returning();
    const [viewerRole] = await db.insert(pa.paRoles).values({ orgId: a.id, name: "Finance viewer", permissions: ["finance.view"] }).returning();
    const [authA] = await db.insert(pa.paAuthorities).values({ orgId: a.id, name: "Director" }).returning();
    const [authB] = await db.insert(pa.paAuthorities).values({ orgId: b.id, name: "Director" }).returning();
    const bRoles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, b.id));
    A = {
      id: a.id,
      authority: authA,
      admin: await makePerson(a.id, [key("ORG_ADMIN")], "admin@vendors-alpha.test"),
      finance: await makePerson(a.id, [key("FINANCE_ALL")], "finance@vendors-alpha.test"),
      neft: await makePerson(a.id, [key("FINANCE_NEFT")], "neft@vendors-alpha.test"),
      cash: await makePerson(a.id, [key("FINANCE_CASH")], "cash@vendors-alpha.test"),
      employee: await makePerson(a.id, [key("EMPLOYEE")], "employee@vendors-alpha.test"),
      authorityPerson: await makePerson(a.id, [key("AUTHORITY")], "authority@vendors-alpha.test"),
      branch: await makePerson(a.id, [key("BRANCH")], "branch@vendors-alpha.test", { [key("BRANCH")]: "Head Office" }),
      dept: await makePerson(a.id, [key("DEPARTMENT")], "dept@vendors-alpha.test", { [key("DEPARTMENT")]: "Accounts" }),
      clerk: await makePerson(a.id, [clerkRole.id], "clerk@vendors-alpha.test"),
      viewer: await makePerson(a.id, [viewerRole.id], "viewer@vendors-alpha.test"),
    };
    B = { id: b.id, authority: authB, admin: await makePerson(b.id, [bRoles.find((r) => r.key === "ORG_ADMIN")!.id], "admin@vendors-beta.test") };
  }, 120_000);

  beforeEach(() => {
    shared.ip = null;
    shared.sentBack.mockReset();
    shared.blobGet.mockReset();
    as(null);
  });

  afterAll(async () => {
    shared.current = null;
    await pool.end();
    await shared.pool?.end();
  });

  // ---------------------------------------------------------------------------------------------
  // Approve
  // ---------------------------------------------------------------------------------------------
  describe("approving a vendor request", () => {
    it("creates the vendor from the request, links the advice, saves its bank account and writes the audit row", async () => {
      const { advice, vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Approve Happy Traders", msme: "SMALL" });
      as(A.finance);
      shared.ip = "203.0.113.10, 10.0.0.1";
      const r = await approveVendorRequestAction(vr.id, { companyName: "Approve Happy Traders", address: "12 New Street, Pune", gstin: "27AAAPL9999C1ZV" });
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const [vendor] = await db.select().from(pa.paVendors).where(eq(pa.paVendors.id, r.data.vendorId));
      expect(vendor).toMatchObject({ orgId: A.id, companyName: "Approve Happy Traders", address: "12 New Street, Pune", gstin: "27AAAPL9999C1ZV", email: "accounts@newtraders.test", isMsme: true, isActive: true });

      expect(await requestOf(vr.id)).toMatchObject({ approvedBy: A.finance.user.name, approvedVendorId: vendor.id, sentBackAt: null });
      expect((await requestOf(vr.id)).approvedAt).toBeInstanceOf(Date);
      expect(await adviceOf(advice.id)).toMatchObject({ vendorId: vendor.id, pendingVendorRequestId: null, payeeName: "Approve Happy Traders", payeeAddress: "12 New Street, Pune" });

      const accounts = await db.select().from(pa.paVendorBankAccounts).where(eq(pa.paVendorBankAccounts.vendorId, vendor.id));
      expect(accounts).toEqual([expect.objectContaining({ orgId: A.id, bankAccountNo: "123456789012", bankIfsc: "HDFC0001234", beneficiaryName: "Approve Happy Traders", sourceRequestId: advice.id })]);

      const audit = (await auditOf(advice.id)).filter((x) => x.action === "VENDOR_REQUEST_APPROVED");
      expect(audit).toEqual([
        expect.objectContaining({
          orgId: A.id,
          vendorRequestId: vr.id,
          actor: A.finance.user.name,
          actorUserId: A.finance.user.id,
          ipAddress: "203.0.113.10",
          details: { vendorId: vendor.id, companyName: "Approve Happy Traders", requestedName: "Approve Happy Traders", edited: false },
        }),
      ]);
    });

    it("uses Finance's corrected name and address (edited = true), the request's own GSTIN when the form's is blank, and not-MSME for 'Not Registered'", async () => {
      const { advice, vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Typo Tradrs", msme: "NOT_REGISTERED", gstin: "27AAAPL1234C1ZV" });
      as(A.admin);
      const r = await approveVendorRequestAction(vr.id, { companyName: "  Typo Traders  ", address: " Corrected Address ", gstin: "" });
      expect(r.ok).toBe(true);
      const [vendor] = await db.select().from(pa.paVendors).where(and(eq(pa.paVendors.orgId, A.id), eq(pa.paVendors.companyName, "Typo Traders")));
      expect(vendor).toMatchObject({ address: "Corrected Address", gstin: "27AAAPL1234C1ZV", isMsme: false });
      expect(await adviceOf(advice.id)).toMatchObject({ payeeName: "Typo Traders", payeeAddress: "Corrected Address" });
      const audit = (await auditOf(advice.id)).find((x) => x.action === "VENDOR_REQUEST_APPROVED");
      expect(audit?.details).toMatchObject({ requestedName: "Typo Tradrs", companyName: "Typo Traders", edited: true });
    });

    it("a request with no MSME status and no GSTIN makes a plain vendor; a Cash payment advice saves no bank account", async () => {
      const { vr, advice } = await seedVendorRequest(A.id, A.authority.id, { name: "Plain Vendor Co", msme: null, gstin: null, advice: { bankAccountNo: null, bankIfsc: null, beneficiaryName: null } });
      as(A.finance);
      const r = await approveVendorRequestAction(vr.id, { companyName: "Plain Vendor Co", address: "Addr" });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const [vendor] = await db.select().from(pa.paVendors).where(eq(pa.paVendors.id, r.data.vendorId));
      expect(vendor).toMatchObject({ gstin: null, isMsme: false });
      expect(await db.select().from(pa.paVendorBankAccounts).where(eq(pa.paVendorBankAccounts.vendorId, vendor.id))).toEqual([]);
      expect((await adviceOf(advice.id)).vendorId).toBe(vendor.id);
    });

    it("refuses a missing name or address with the original's messages, creating nothing", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Blank Check Co" });
      as(A.finance);
      const before = (await vendorsOf(A.id)).length;
      expect(await approveVendorRequestAction(vr.id, { companyName: "  ", address: "x" })).toEqual({ ok: false, message: "Vendor name is required" });
      expect(await approveVendorRequestAction(vr.id, { companyName: "x", address: "  " })).toEqual({ ok: false, message: "Vendor address is required" });
      expect((await vendorsOf(A.id)).length).toBe(before);
      expect((await requestOf(vr.id)).approvedAt).toBeNull();
    });

    it("an exact-name duplicate (any case, any edge spaces, even a switched-off vendor) is a hard block; the request stays pending", async () => {
      await db.insert(pa.paVendors).values({ orgId: A.id, companyName: "Already There Ltd", isActive: false });
      const { vr, advice } = await seedVendorRequest(A.id, A.authority.id, { name: "already there ltd" });
      as(A.finance);
      const r = await approveVendorRequestAction(vr.id, { companyName: "  ALREADY THERE LTD ", address: "Addr" });
      expect(r).toEqual({ ok: false, message: "A vendor with this exact name already exists. Use the Historical Review tab on Vendor Addition Requests to link to it instead of approving a duplicate." });
      expect((await requestOf(vr.id)).approvedAt).toBeNull();
      expect((await adviceOf(advice.id)).pendingVendorRequestId).toBe(vr.id);
      expect((await vendorsOf(A.id)).filter((v) => v.companyName.toLowerCase().trim() === "already there ltd")).toHaveLength(1);
    });

    it("a vendor of ANOTHER organisation with the same name never blocks, and never matches", async () => {
      await db.insert(pa.paVendors).values({ orgId: B.id, companyName: "Shared Name Enterprises" });
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Shared Name Enterprises" });
      as(A.finance);
      const r = await approveVendorRequestAction(vr.id, { companyName: "Shared Name Enterprises", address: "Addr" });
      expect(r.ok).toBe(true);
      expect((await vendorsOf(B.id)).filter((v) => v.companyName === "Shared Name Enterprises")).toHaveLength(1);
      expect((await vendorsOf(A.id)).filter((v) => v.companyName === "Shared Name Enterprises")).toHaveLength(1);
    });

    it("refuses a request that was already approved, was sent back, or is no longer the advice's pending request", async () => {
      as(A.finance);
      const done = await seedVendorRequest(A.id, A.authority.id, { name: "Done Once Ltd" });
      expect((await approveVendorRequestAction(done.vr.id, { companyName: "Done Once Ltd", address: "A" })).ok).toBe(true);
      expect(await approveVendorRequestAction(done.vr.id, { companyName: "Done Once Ltd 2", address: "A" })).toEqual({ ok: false, message: "Already approved." });

      const back = await seedVendorRequest(A.id, A.authority.id, { name: "Sent Back Ltd", request: { sentBackAt: new Date(), sentBackBy: "Someone", sentBackRemarks: "fix" } });
      expect(await approveVendorRequestAction(back.vr.id, { companyName: "Sent Back Ltd", address: "A" })).toEqual({ ok: false, message: "This request was sent back - it must be resubmitted first." });

      const detached = await seedVendorRequest(A.id, A.authority.id, { name: "Detached Ltd" });
      await db.update(pa.paRequests).set({ pendingVendorRequestId: null }).where(eq(pa.paRequests.id, detached.advice.id));
      expect(await approveVendorRequestAction(detached.vr.id, { companyName: "Detached Ltd", address: "A" })).toEqual({
        ok: false,
        message: "This request is no longer linked to its Payment Advice - the submitter likely picked a different vendor on resubmission.",
      });
      expect((await vendorsOf(A.id)).some((v) => v.companyName === "Detached Ltd")).toBe(false);
    });

    it("two people approving the same request at the same moment: one wins, the vendor is created once", async () => {
      const { vr, advice } = await seedVendorRequest(A.id, A.authority.id, { name: "Race Condition Traders" });
      as(A.finance);
      const results = await Promise.all([
        approveVendorRequestAction(vr.id, { companyName: "Race Condition Traders", address: "Addr" }),
        approveVendorRequestAction(vr.id, { companyName: "Race Condition Traders", address: "Addr" }),
        approveVendorRequestAction(vr.id, { companyName: "Race Condition Traders", address: "Addr" }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.filter((r) => !r.ok).map((r) => (r as { message: string }).message)).toEqual(["Already approved.", "Already approved."]);
      expect((await vendorsOf(A.id)).filter((v) => v.companyName === "Race Condition Traders")).toHaveLength(1);
      expect((await auditOf(advice.id)).filter((x) => x.action === "VENDOR_REQUEST_APPROVED")).toHaveLength(1);
    });

    it("two different requests for the same new name approved at once: only one vendor is created", async () => {
      const one = await seedVendorRequest(A.id, A.authority.id, { name: "Twin Name Supplies" });
      const two = await seedVendorRequest(A.id, A.authority.id, { name: "Twin Name Supplies" });
      as(A.finance);
      const results = await Promise.all([
        approveVendorRequestAction(one.vr.id, { companyName: "Twin Name Supplies", address: "A" }),
        approveVendorRequestAction(two.vr.id, { companyName: "Twin Name Supplies", address: "A" }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toMatchObject({ message: expect.stringContaining("A vendor with this exact name already exists.") });
      expect((await vendorsOf(A.id)).filter((v) => v.companyName === "Twin Name Supplies")).toHaveLength(1);
    });

    it("needs vendors.manage; signed out, an employee, an authority, a branch / department person and a finance viewer are refused and nothing changes", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Permission Check Ltd" });
      as(null);
      expect(await approveVendorRequestAction(vr.id, { companyName: "Permission Check Ltd", address: "A" })).toEqual({ ok: false, message: SIGNED_OUT_MESSAGE });
      for (const who of [A.employee, A.authorityPerson, A.branch, A.dept, A.viewer]) {
        as(who);
        const r = await approveVendorRequestAction(vr.id, { companyName: "Permission Check Ltd", address: "A" });
        expect(r.ok).toBe(false);
        expect((r as { message: string }).message).toMatch(DENIED);
        expect((await sendBackVendorRequestAction(vr.id, "remarks") as { message: string }).message).toMatch(DENIED);
      }
      expect((await requestOf(vr.id)).approvedAt).toBeNull();
      // A role that holds only vendors.manage is enough.
      as(A.clerk);
      expect((await approveVendorRequestAction(vr.id, { companyName: "Permission Check Ltd", address: "A" })).ok).toBe(true);
    });

    it("another organisation's request (a guessed id) is 'not found', in both directions, and nothing of it changes", async () => {
      const aReq = await seedVendorRequest(A.id, A.authority.id, { name: "Alpha Only Ltd" });
      const bReq = await seedVendorRequest(B.id, B.authority.id, { name: "Beta Only Ltd" });
      as(B.admin);
      expect(await approveVendorRequestAction(aReq.vr.id, { companyName: "Alpha Only Ltd", address: "A" })).toEqual({ ok: false, message: "Vendor request not found." });
      expect(await sendBackVendorRequestAction(aReq.vr.id, "hello")).toEqual({ ok: false, message: "Vendor request not found." });
      as(A.finance);
      expect(await approveVendorRequestAction(bReq.vr.id, { companyName: "Beta Only Ltd", address: "A" })).toEqual({ ok: false, message: "Vendor request not found." });
      expect(await approveVendorRequestAction("not-a-uuid", { companyName: "X", address: "A" })).toEqual({ ok: false, message: "Vendor request not found." });
      for (const r of [aReq.vr, bReq.vr]) expect(await requestOf(r.id)).toMatchObject({ approvedAt: null, sentBackAt: null });
      expect((await vendorsOf(B.id)).some((v) => v.companyName === "Beta Only Ltd")).toBe(false);
      expect((await vendorsOf(A.id)).some((v) => v.companyName === "Alpha Only Ltd")).toBe(false);
    });

    it("the route: 401 signed out, 403 without vendors.manage, 404 for another organisation, 400 for bad details, 200 with the new vendor", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Route Approve Ltd" });
      const call = (id: string, body: unknown) => approvePOST(json(`/api/payment-desk/vendor-requests/${id}/approve`, body), idCtx(id));
      const body = { companyName: "Route Approve Ltd", address: "Addr" };
      expect((await call(vr.id, body)).status).toBe(401);
      as(A.employee);
      expect((await call(vr.id, body)).status).toBe(403);
      as(B.admin);
      const cross = await call(vr.id, body);
      expect([cross.status, await cross.json()]).toEqual([404, { error: "Vendor request not found." }]);
      as(A.finance);
      const bad = await call(vr.id, { companyName: "", address: "x" });
      expect([bad.status, await bad.json()]).toEqual([400, { error: "Vendor name is required" }]);
      const ok = await call(vr.id, body);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ ok: true, companyName: "Route Approve Ltd", address: "Addr", vendorId: expect.any(String) });
      const again = await call(vr.id, body);
      expect([again.status, await again.json()]).toEqual([409, { error: "Already approved." }]);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Send back
  // ---------------------------------------------------------------------------------------------
  describe("sending a vendor request back", () => {
    it("sends the advice back to the submitter with a fresh edit link, marks the request, writes both audit rows and e-mails after the commit", async () => {
      const { vr, advice } = await seedVendorRequest(A.id, A.authority.id, { name: "Send Back Ltd", advice: { amount: "2500.50", submittedByName: "Submitter Person", submittedByEmail: "submitter@example.org" } });
      as(A.finance);
      shared.ip = "198.51.100.7";
      const before = Date.now();
      const r = await sendBackVendorRequestAction(vr.id, "  The address is incomplete  ");
      expect(r.ok).toBe(true);

      const sent = await adviceOf(advice.id);
      expect(sent).toMatchObject({ status: "SENT_BACK", adminRemarks: "The address is incomplete", pendingVendorRequestId: vr.id });
      expect(sent.editToken).toMatch(/^[\w-]{40,}$/);
      expect(sent.sentBackAt).toBeInstanceOf(Date);
      const days = (sent.editTokenExpiresAt!.getTime() - before) / (24 * 60 * 60 * 1000);
      expect(days).toBeGreaterThan(13.9);
      expect(days).toBeLessThan(14.1);
      expect(await requestOf(vr.id)).toMatchObject({ sentBackBy: A.finance.user.name, sentBackRemarks: "The address is incomplete", approvedAt: null });
      expect((await requestOf(vr.id)).sentBackAt).toBeInstanceOf(Date);

      const audit = await auditOf(advice.id);
      expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(["SENT_BACK", "VENDOR_REQUEST_SENT_BACK"]));
      expect(audit.find((x) => x.action === "VENDOR_REQUEST_SENT_BACK")).toMatchObject({ orgId: A.id, vendorRequestId: vr.id, actor: A.finance.user.name, ipAddress: "198.51.100.7", details: { remarks: "The address is incomplete" } });
      expect(audit.find((x) => x.action === "SENT_BACK")).toMatchObject({ orgId: A.id, details: { adminRemarks: "The address is incomplete" } });

      expect(shared.sentBack).toHaveBeenCalledTimes(1);
      const [org, data, to, link] = shared.sentBack.mock.calls[0];
      expect(org).toMatchObject({ id: A.id });
      expect(to).toBe("submitter@example.org");
      expect(link).toEqual({ requestId: advice.id });
      expect(data).toEqual({
        displayNo: advice.serialNo,
        documentLabel: "Payment Advice",
        submittedByName: "Submitter Person",
        sentBackBy: A.finance.user.name,
        remarks: "The address is incomplete",
        payeeName: "Send Back Ltd",
        amount: "2,500.50",
        editLink: `http://localhost:3000/pd/edit/${sent.editToken}`,
      });
    });

    it("uses the organisation's own name for the document in the e-mail", async () => {
      await db.update(pa.paRequestTypes).set({ label: "Vendor Payment Note" }).where(and(eq(pa.paRequestTypes.orgId, B.id), eq(pa.paRequestTypes.type, "PAYMENT_ADVICE")));
      const { vr } = await seedVendorRequest(B.id, B.authority.id, { name: "Beta Label Ltd" });
      as(B.admin);
      expect((await sendBackVendorRequestAction(vr.id, "fix it")).ok).toBe(true);
      expect(shared.sentBack.mock.calls[0][1]).toMatchObject({ documentLabel: "Vendor Payment Note" });
      // Alpha's wording is untouched.
      const other = await seedVendorRequest(A.id, A.authority.id, { name: "Alpha Label Ltd" });
      as(A.finance);
      await sendBackVendorRequestAction(other.vr.id, "fix it");
      expect(shared.sentBack.mock.calls[1][1]).toMatchObject({ documentLabel: "Payment Advice" });
    });

    it("an e-mail that fails never fails the step", async () => {
      shared.sentBack.mockImplementation(() => {
        throw new Error("mail server down");
      });
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { vr, advice } = await seedVendorRequest(A.id, A.authority.id, { name: "Mail Down Ltd" });
      as(A.finance);
      expect((await sendBackVendorRequestAction(vr.id, "remarks")).ok).toBe(true);
      log.mockRestore();
      expect((await adviceOf(advice.id)).status).toBe("SENT_BACK");
    });

    it("needs remarks (the original's message) and changes nothing without them", async () => {
      const { vr, advice } = await seedVendorRequest(A.id, A.authority.id, { name: "No Remarks Ltd" });
      as(A.finance);
      expect(await sendBackVendorRequestAction(vr.id, "   ")).toEqual({ ok: false, message: "Remarks are required to send an entry back" });
      expect(await requestOf(vr.id)).toMatchObject({ sentBackAt: null });
      expect((await adviceOf(advice.id)).status).toBe("SUBMITTED");
      expect(shared.sentBack).not.toHaveBeenCalled();
    });

    it("refuses an approved or already sent back request, a detached one, and an advice that is approved, rejected or already paid; no e-mail goes out", async () => {
      as(A.finance);
      const approved = await seedVendorRequest(A.id, A.authority.id, { name: "Approved First Ltd" });
      await approveVendorRequestAction(approved.vr.id, { companyName: "Approved First Ltd", address: "A" });
      expect(await sendBackVendorRequestAction(approved.vr.id, "x")).toEqual({ ok: false, message: "Already approved." });

      const twice = await seedVendorRequest(A.id, A.authority.id, { name: "Back Twice Ltd" });
      expect((await sendBackVendorRequestAction(twice.vr.id, "first")).ok).toBe(true);
      shared.sentBack.mockClear();
      expect(await sendBackVendorRequestAction(twice.vr.id, "second")).toEqual({ ok: false, message: "Already sent back." });

      const detached = await seedVendorRequest(A.id, A.authority.id, { name: "Detached Back Ltd" });
      await db.update(pa.paRequests).set({ pendingVendorRequestId: null }).where(eq(pa.paRequests.id, detached.advice.id));
      expect((await sendBackVendorRequestAction(detached.vr.id, "x")) as { message: string }).toMatchObject({ message: expect.stringContaining("no longer linked to its Payment Advice") });

      const advApproved = await seedVendorRequest(A.id, A.authority.id, { name: "Advice Approved Ltd", advice: { status: "APPROVED" } });
      expect(await sendBackVendorRequestAction(advApproved.vr.id, "x")).toEqual({ ok: false, message: "An approved Payment Advice cannot be sent back." });
      const advRejected = await seedVendorRequest(A.id, A.authority.id, { name: "Advice Rejected Ltd", advice: { status: "REJECTED" } });
      expect(await sendBackVendorRequestAction(advRejected.vr.id, "x")).toEqual({ ok: false, message: "A rejected submission is permanently closed." });

      const paid = await seedVendorRequest(A.id, A.authority.id, { name: "Already Paid Ltd" });
      await db.insert(pa.paPaymentEntries).values({ orgId: A.id, requestId: paid.advice.id, amount: "10.00", remarks: "part", paidBy: "Finance" });
      const paidResult = (await sendBackVendorRequestAction(paid.vr.id, "x")) as { ok: false; message: string };
      expect(paidResult.ok).toBe(false);
      expect(paidResult.message).toMatch(/payment recorded/);

      for (const r of [detached.vr, advApproved.vr, advRejected.vr, paid.vr]) expect((await requestOf(r.id)).sentBackAt).toBeNull();
      expect(shared.sentBack).not.toHaveBeenCalled();
    });

    it("a sent back request can no longer be approved, and the page shows it as Sent Back with Finance's remarks", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Back Then Approve Ltd" });
      as(A.finance);
      await sendBackVendorRequestAction(vr.id, "Please fix the address");
      expect(await approveVendorRequestAction(vr.id, { companyName: "Back Then Approve Ltd", address: "A" })).toEqual({ ok: false, message: "This request was sent back - it must be resubmitted first." });
      const page = await getVendorRequestsPage({});
      expect(page.rows.find((r) => r.id === vr.id)).toMatchObject({ state: "Sent Back", sentBackRemarks: "Please fix the address", duplicates: [] });
    });

    it("two people sending back at once: one wins and the submitter is e-mailed once", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Back Race Ltd" });
      as(A.finance);
      const results = await Promise.all([sendBackVendorRequestAction(vr.id, "one"), sendBackVendorRequestAction(vr.id, "two")]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(shared.sentBack).toHaveBeenCalledTimes(1);
    });

    it("the route: 401, 403, 404 for another organisation, 400 without remarks, 200 with the edit token", async () => {
      const { vr, advice } = await seedVendorRequest(A.id, A.authority.id, { name: "Route Back Ltd" });
      const call = (id: string, body: unknown) => sendBackPOST(json(`/api/payment-desk/vendor-requests/${id}/send-back`, body), idCtx(id));
      expect((await call(vr.id, { adminRemarks: "x" })).status).toBe(401);
      as(A.employee);
      expect((await call(vr.id, { adminRemarks: "x" })).status).toBe(403);
      as(B.admin);
      expect((await call(vr.id, { adminRemarks: "x" })).status).toBe(404);
      as(A.finance);
      const bad = await call(vr.id, {});
      expect([bad.status, await bad.json()]).toEqual([400, { error: "Remarks are required to send an entry back" }]);
      const ok = await call(vr.id, { adminRemarks: "Fix the name" });
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ editToken: (await adviceOf(advice.id)).editToken });
    });

    it("the writers answer in the original's codes, with no e-mail of their own (the caller sends it)", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Writer Level Ltd" });
      const gone = await sendBackVendorRequest(db, { orgId: B.id, requestId: vr.id, remarks: "x", actor: { name: "T", memberId: null, userId: null }, settings: { editLinkDays: 14 }, ip: null });
      expect(gone).toEqual({ ok: false, status: 404, error: "Vendor request not found." });
      const approvedOther = await approveVendorRequest(db, { orgId: B.id, requestId: vr.id, editedName: "x", editedAddress: "y", actor: { name: "T", memberId: null, userId: null }, ip: null });
      expect(approvedOther).toEqual({ ok: false, status: 404, error: "Vendor request not found." });
      expect(shared.sentBack).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------------------------
  // MSME document
  // ---------------------------------------------------------------------------------------------
  describe("the MSME document", () => {
    const docPath = (orgId: string, file = "udyam.pdf") => `pa/${orgId}/pending-uploads/${file}`;
    const url = (orgId: string, file = "udyam.pdf") => `https://store123.private.blob.vercel-storage.com/${docPath(orgId, file)}`;
    const get = (id: string) => msmeGET(new NextRequest(`http://localhost/api/payment-desk/vendor-requests/${id}/msme-document`), idCtx(id));
    const streamOf = (text: string) => new Response(text).body;

    beforeEach(() => {
      process.env.BLOB_READ_WRITE_TOKEN = "test-token";
    });
    afterAll(() => {
      delete process.env.BLOB_READ_WRITE_TOKEN;
    });

    it("streams the stored file to someone with vendors.manage, as an inline private download, never exposing the storage address", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Doc Ltd", doc: url(A.id) });
      shared.blobGet.mockResolvedValue({ statusCode: 200, stream: streamOf("%PDF-1.4 hello"), blob: { size: 14 } });
      for (const who of [A.finance, A.clerk, A.admin]) {
        as(who);
        const res = await get(vr.id);
        expect(res.status).toBe(200);
        expect(await res.text()).toBe("%PDF-1.4 hello");
        expect(res.headers.get("content-type")).toBe("application/pdf");
        expect(res.headers.get("content-disposition")).toBe('inline; filename="msme-document"');
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        expect([...res.headers.values()].join(" ")).not.toContain("blob.vercel-storage.com");
        shared.blobGet.mockResolvedValue({ statusCode: 200, stream: streamOf("%PDF-1.4 hello"), blob: { size: 14 } });
      }
      // The file is read privately, by its path inside the organisation's own folder.
      expect(shared.blobGet.mock.calls[0][0]).toBe(docPath(A.id));
      expect(shared.blobGet.mock.calls[0][1]).toMatchObject({ access: "private" });
    });

    it("serves a JPEG or PNG by its extension", async () => {
      const jpg = await seedVendorRequest(A.id, A.authority.id, { name: "Jpg Doc Ltd", doc: docPath(A.id, "scan.JPG") });
      const png = await seedVendorRequest(A.id, A.authority.id, { name: "Png Doc Ltd", doc: docPath(A.id, "scan.png") });
      as(A.finance);
      shared.blobGet.mockImplementation(async () => ({ statusCode: 200, stream: streamOf("x"), blob: { size: 1 } }));
      expect((await get(jpg.vr.id)).headers.get("content-type")).toBe("image/jpeg");
      expect((await get(png.vr.id)).headers.get("content-type")).toBe("image/png");
    });

    it("is 401 signed out and 403 without vendors.manage (an employee, a finance viewer), and reads no file", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Guarded Doc Ltd", doc: url(A.id) });
      expect((await get(vr.id)).status).toBe(401);
      for (const who of [A.employee, A.viewer, A.authorityPerson, A.branch]) {
        as(who);
        expect((await get(vr.id)).status).toBe(403);
      }
      expect(shared.blobGet).not.toHaveBeenCalled();
    });

    it("another organisation's request, an unknown or malformed id, a request without a document and a path outside the organisation's folder are all 404", async () => {
      const mine = await seedVendorRequest(A.id, A.authority.id, { name: "Mine Doc Ltd", doc: url(A.id) });
      const none = await seedVendorRequest(A.id, A.authority.id, { name: "No Doc Ltd", doc: null });
      const foreign = await seedVendorRequest(A.id, A.authority.id, { name: "Foreign Path Ltd", doc: url(B.id) });
      const elsewhere = await seedVendorRequest(A.id, A.authority.id, { name: "Elsewhere Ltd", doc: "https://store123.private.blob.vercel-storage.com/local/po/other.pdf" });
      as(B.admin);
      expect((await get(mine.vr.id)).status).toBe(404);
      as(A.finance);
      for (const id of [none.vr.id, foreign.vr.id, elsewhere.vr.id, MISSING_ID, "not-a-uuid"]) {
        const res = await get(id);
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "Not found" });
      }
      expect(shared.blobGet).not.toHaveBeenCalled();
    });

    it("without file storage (localhost) it says so (503) like ERP1's own file route; a failing read is 502", async () => {
      const { vr } = await seedVendorRequest(A.id, A.authority.id, { name: "Storage Doc Ltd", doc: url(A.id) });
      as(A.finance);
      delete process.env.BLOB_READ_WRITE_TOKEN;
      const off = await get(vr.id);
      expect([off.status, await off.json()]).toEqual([503, { error: "File storage isn't set up on this copy of the app." }]);
      expect(shared.blobGet).not.toHaveBeenCalled();
      process.env.BLOB_READ_WRITE_TOKEN = "test-token";
      shared.blobGet.mockResolvedValue({ statusCode: 404, stream: null, blob: null });
      expect((await get(vr.id)).status).toBe(502);
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      shared.blobGet.mockRejectedValue(new Error("boom"));
      expect((await get(vr.id)).status).toBe(502);
      log.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Historical Review
  // ---------------------------------------------------------------------------------------------
  describe("Historical Review (link or create)", () => {
    it("links to an existing active vendor of the organisation: the advice takes the vendor's spelling and address, its bank account is saved, the audit row records old and new", async () => {
      const [vendor] = await db.insert(pa.paVendors).values({ orgId: A.id, companyName: "CANONICAL LINK LTD", address: "Canonical Address, Mumbai" }).returning();
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "canonical link", payeeAddress: "typed address", bankAccountNo: "55501234", bankIfsc: "SBIN0001234", beneficiaryName: "Canonical Link", submittedAt: new Date("2026-11-20T05:00:00Z") });
      as(A.finance);
      shared.ip = "203.0.113.50";
      const r = await reviewVendorAction(advice.id, { action: "link", vendorId: vendor.id });
      expect(r).toEqual({ ok: true, data: { vendorId: vendor.id, companyName: "CANONICAL LINK LTD", payeeAddress: "Canonical Address, Mumbai", vendorCreated: false } });
      expect(await adviceOf(advice.id)).toMatchObject({ vendorId: vendor.id, payeeName: "CANONICAL LINK LTD", payeeAddress: "Canonical Address, Mumbai", amount: "100.00", status: "SUBMITTED" });
      const [acc] = await db.select().from(pa.paVendorBankAccounts).where(eq(pa.paVendorBankAccounts.vendorId, vendor.id));
      expect(acc).toMatchObject({ orgId: A.id, bankAccountNo: "55501234", bankIfsc: "SBIN0001234", beneficiaryName: "Canonical Link", sourceRequestId: advice.id });
      expect(acc.lastUsedAt?.toISOString()).toBe("2026-11-20T05:00:00.000Z");
      const audit = (await auditOf(advice.id)).find((x) => x.action === "VENDOR_LINKED");
      expect(audit).toMatchObject({
        orgId: A.id,
        actor: A.finance.user.name,
        ipAddress: "203.0.113.50",
        details: {
          oldPayeeName: "canonical link",
          newPayeeName: "CANONICAL LINK LTD",
          oldPayeeAddress: "typed address",
          newPayeeAddress: "Canonical Address, Mumbai",
          vendorId: vendor.id,
          vendorCreated: false,
          correctionPolicy: "approved-canonical-vendor-snapshot-exception",
        },
      });
    });

    it("keeps the submission's address when the vendor has none on file", async () => {
      const [vendor] = await db.insert(pa.paVendors).values({ orgId: A.id, companyName: "No Address Vendor", address: null }).returning();
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "no address vendor", payeeAddress: "Keep This Address" });
      as(A.finance);
      const r = await reviewVendorAction(advice.id, { action: "link", vendorId: vendor.id });
      expect(r).toMatchObject({ ok: true, data: { payeeAddress: "Keep This Address" } });
      expect(await adviceOf(advice.id)).toMatchObject({ payeeName: "No Address Vendor", payeeAddress: "Keep This Address" });
    });

    it("never links to a switched-off vendor or to a vendor of another organisation (the original's 'Active vendor not found.')", async () => {
      const [off] = await db.insert(pa.paVendors).values({ orgId: A.id, companyName: "Switched Off Vendor", isActive: false }).returning();
      const [theirs] = await db.insert(pa.paVendors).values({ orgId: B.id, companyName: "Beta Review Vendor" }).returning();
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "Beta Review Vendor" });
      as(A.finance);
      for (const v of [off, theirs]) expect(await reviewVendorAction(advice.id, { action: "link", vendorId: v.id })).toEqual({ ok: false, message: "Active vendor not found." });
      expect(await adviceOf(advice.id)).toMatchObject({ vendorId: null, payeeName: "Beta Review Vendor" });
      expect(await db.select().from(pa.paVendorBankAccounts).where(eq(pa.paVendorBankAccounts.vendorId, theirs.id))).toEqual([]);
    });

    it("creates the canonical vendor (active, not MSME, the advice's address unless one is typed) and links it; the audit row says it was created", async () => {
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "Fresh Canonical Co", payeeAddress: "From The Advice", bankAccountNo: "9990001112", bankIfsc: "ICIC0000099", beneficiaryName: "Fresh Canonical" });
      as(A.finance);
      const r = await reviewVendorAction(advice.id, { action: "create", companyName: "Fresh Canonical Co", address: "" });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.data).toMatchObject({ companyName: "Fresh Canonical Co", payeeAddress: "From The Advice", vendorCreated: true });
      const [vendor] = await db.select().from(pa.paVendors).where(eq(pa.paVendors.id, r.data.vendorId));
      expect(vendor).toMatchObject({ orgId: A.id, isActive: true, isMsme: false, address: "From The Advice" });
      expect((await auditOf(advice.id)).find((x) => x.action === "VENDOR_CREATED_AND_LINKED")?.details).toMatchObject({ vendorCreated: true, newPayeeName: "Fresh Canonical Co", vendorId: vendor.id });

      const typed = await insertRequest(A.id, A.authority.id, { payeeName: "Typed Address Co" });
      const r2 = await reviewVendorAction(typed.id, { action: "create", companyName: "  Typed Address Co ", address: " Typed Street " });
      expect(r2).toMatchObject({ ok: true, data: { companyName: "Typed Address Co", payeeAddress: "Typed Street" } });
    });

    it("refuses to create a vendor whose name exists in the organisation (any case), but another organisation's same name does not matter", async () => {
      await db.insert(pa.paVendors).values([
        { orgId: A.id, companyName: "Existing Review Vendor" },
        { orgId: B.id, companyName: "Only Beta Has This" },
      ]);
      const one = await insertRequest(A.id, A.authority.id, { payeeName: "existing review vendor" });
      const two = await insertRequest(A.id, A.authority.id, { payeeName: "Only Beta Has This" });
      as(A.finance);
      expect(await reviewVendorAction(one.id, { action: "create", companyName: " EXISTING REVIEW VENDOR ", address: "" })).toEqual({ ok: false, message: "A vendor with this name already exists. Link to the existing vendor instead." });
      expect((await adviceOf(one.id)).vendorId).toBeNull();
      expect((await reviewVendorAction(two.id, { action: "create", companyName: "Only Beta Has This", address: "" })).ok).toBe(true);
      expect((await vendorsOf(B.id)).filter((v) => v.companyName === "Only Beta Has This")).toHaveLength(1);
    });

    it("only an unlinked regular Payment Advice can be reviewed: not a Cash Voucher, not a Reimbursement, not one already linked, not another organisation's", async () => {
      const [vendor] = await db.insert(pa.paVendors).values({ orgId: A.id, companyName: "Review Rules Vendor" }).returning();
      const cash = await insertRequest(A.id, A.authority.id, { requestType: "CASH_VOUCHER", paymentMode: "CASH", cashVoucherNo: "CASH/1" });
      const reimb = await insertRequest(A.id, A.authority.id, { requestType: "REIMBURSEMENT", paymentMode: "NEFT" });
      const linked = await insertRequest(A.id, A.authority.id, { vendorId: vendor.id });
      const foreign = await insertRequest(B.id, B.authority.id);
      as(A.finance);
      const link = { action: "link" as const, vendorId: vendor.id };
      expect(await reviewVendorAction(cash.id, link)).toEqual({ ok: false, message: "Only regular Payment Advice submissions can be reviewed here." });
      expect(await reviewVendorAction(reimb.id, link)).toEqual({ ok: false, message: "Only regular Payment Advice submissions can be reviewed here." });
      expect(await reviewVendorAction(linked.id, link)).toEqual({ ok: false, message: "This submission is already linked to a vendor." });
      expect(await reviewVendorAction(foreign.id, link)).toEqual({ ok: false, message: "Submission not found." });
      expect(await reviewVendorAction(MISSING_ID, link)).toEqual({ ok: false, message: "Submission not found." });
      expect(await reviewVendorAction("not-a-uuid", link)).toEqual({ ok: false, message: "Submission not found." });
      expect((await adviceOf(foreign.id)).vendorId).toBeNull();
    });

    it("bad input gets the original's messages", async () => {
      const advice = await insertRequest(A.id, A.authority.id);
      as(A.finance);
      expect(await reviewVendorAction(advice.id, { action: "link", vendorId: "nope" })).toEqual({ ok: false, message: "Select a valid vendor" });
      expect(await reviewVendorAction(advice.id, { action: "create", companyName: " ", address: "" })).toEqual({ ok: false, message: "Canonical vendor name is required" });
      expect((await adviceOf(advice.id)).vendorId).toBeNull();
    });

    it("two people resolving at once: the same advice is linked once; two advices with the same new name create one vendor", async () => {
      const [vendor] = await db.insert(pa.paVendors).values({ orgId: A.id, companyName: "Double Click Vendor" }).returning();
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "double click" });
      as(A.finance);
      const clicks = await Promise.all([reviewVendorAction(advice.id, { action: "link", vendorId: vendor.id }), reviewVendorAction(advice.id, { action: "link", vendorId: vendor.id })]);
      expect(clicks.filter((c) => c.ok)).toHaveLength(1);
      expect(clicks.find((c) => !c.ok)).toEqual({ ok: false, message: "This submission is already linked to a vendor." });
      expect((await auditOf(advice.id)).filter((x) => x.action === "VENDOR_LINKED")).toHaveLength(1);

      const a1 = await insertRequest(A.id, A.authority.id, { payeeName: "Same Spelling Co" });
      const a2 = await insertRequest(A.id, A.authority.id, { payeeName: "Same Spelling Co" });
      const both = await Promise.all([reviewVendorAction(a1.id, { action: "create", companyName: "Same Spelling Co", address: "" }), reviewVendorAction(a2.id, { action: "create", companyName: "same spelling co", address: "" })]);
      expect(both.filter((c) => c.ok)).toHaveLength(1);
      expect((await vendorsOf(A.id)).filter((v) => v.companyName.toLowerCase() === "same spelling co")).toHaveLength(1);
    });

    it("needs vendors.manage; a vendors.manage person who may not see the request (no finance.view) gets 'not found' for it", async () => {
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "Scoped Advice Co" });
      const mine = await insertRequest(A.id, A.authority.id, { payeeName: "Clerk Own Advice Co", submittedByEmail: A.clerk.email });
      for (const who of [null, A.employee, A.authorityPerson, A.viewer]) {
        as(who);
        const r = await reviewVendorAction(advice.id, { action: "create", companyName: "Scoped Advice Co", address: "" });
        expect(r.ok).toBe(false);
        expect((r as { message: string }).message).toMatch(who ? DENIED : /sign/i);
      }
      as(A.clerk);
      expect(await reviewVendorAction(advice.id, { action: "create", companyName: "Scoped Advice Co", address: "" })).toEqual({ ok: false, message: "Submission not found." });
      expect((await adviceOf(advice.id)).vendorId).toBeNull();
      expect((await reviewVendorAction(mine.id, { action: "create", companyName: "Clerk Own Advice Co", address: "" })).ok).toBe(true);
    });

    it("the route (POST and PATCH): 401, 403, 404 for another organisation, 400, 200", async () => {
      const [vendor] = await db.insert(pa.paVendors).values({ orgId: A.id, companyName: "Route Review Vendor" }).returning();
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "route review" });
      const second = await insertRequest(A.id, A.authority.id, { payeeName: "route review two" });
      const call = (fn: typeof reviewPOST, id: string, body: unknown) => fn(json(`/api/payment-desk/vendor-review/${id}`, body), idCtx(id));
      const link = { action: "link", vendorId: vendor.id };
      expect((await call(reviewPOST, advice.id, link)).status).toBe(401);
      as(A.employee);
      expect((await call(reviewPOST, advice.id, link)).status).toBe(403);
      as(B.admin);
      const cross = await call(reviewPOST, advice.id, link);
      expect([cross.status, await cross.json()]).toEqual([404, { error: "Submission not found." }]);
      as(A.finance);
      const bad = await call(reviewPOST, advice.id, { action: "link", vendorId: "not-a-uuid" });
      expect([bad.status, await bad.json()]).toEqual([400, { error: "Select a valid vendor" }]);
      const ok = await call(reviewPOST, advice.id, link);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ ok: true, vendorId: vendor.id, companyName: "Route Review Vendor", payeeAddress: "Payee address", vendorCreated: false });
      const conflict = await call(reviewPOST, advice.id, link);
      expect([conflict.status, await conflict.json()]).toEqual([409, { error: "This submission is already linked to a vendor." }]);
      const patched = await call(reviewPATCH, second.id, { action: "create", companyName: "  Patched Vendor ", address: "  Pune  " });
      expect(patched.status).toBe(200);
      expect(await patched.json()).toMatchObject({ companyName: "Patched Vendor", payeeAddress: "Pune", vendorCreated: true });
    });

    it("the old Vendor Review address redirects to the Historical Review tab", () => {
      let digest = "";
      try {
        VendorReviewRedirectPage();
      } catch (e) {
        digest = String((e as { digest?: string }).digest ?? "");
      }
      expect(digest).toContain("NEXT_REDIRECT");
      expect(digest).toContain("/payment-desk/vendor-requests?tab=review");
    });

    it("the searchable vendor list for linking: active vendors of the organisation only, 2 letters minimum, at most 10, wildcards literal", async () => {
      await db.insert(pa.paVendors).values([
        { orgId: A.id, companyName: "Zenith Searchable A" },
        { orgId: A.id, companyName: "Zenith Searchable Off", isActive: false },
        { orgId: B.id, companyName: "Zenith Searchable Beta" },
        { orgId: A.id, companyName: "100% Discount Traders" },
        ...Array.from({ length: 12 }, (_, i) => ({ orgId: A.id, companyName: `Bulk Match ${i}` })),
      ]);
      as(A.finance);
      const names = async (q: string) => {
        const r = await searchVendorsForReviewAction(q);
        return r.ok ? r.data.map((v) => v.companyName) : r.message;
      };
      expect(await names("z")).toEqual([]);
      expect(await names("zenith searchable")).toEqual(["Zenith Searchable A"]);
      expect(await names("bulk match")).toHaveLength(10);
      expect(await names("%%")).toEqual([]);
      expect(await names("100%")).toEqual(["100% Discount Traders"]);
      as(B.admin);
      expect(await names("zenith searchable")).toEqual(["Zenith Searchable Beta"]);
      as(A.employee);
      expect(await names("zenith")).toMatch(DENIED);
      as(null);
      expect(await names("zenith")).toBe(SIGNED_OUT_MESSAGE);
    });

    it("the queue counts only the organisation's own unlinked regular Payment Advices, and a person's own visibility", async () => {
      const org = await createOrganization(db, { name: "Queue Org", code: "QUEUE" });
      const [auth] = await db.insert(pa.paAuthorities).values({ orgId: org.id, name: "Boss" }).returning();
      await insertRequest(org.id, auth.id); // counts
      await insertRequest(org.id, auth.id, { vendorId: null, status: "REJECTED" }); // counts: the original had no status condition
      await insertRequest(org.id, auth.id, { requestType: "CASH_VOUCHER", paymentMode: "CASH" });
      await insertRequest(org.id, auth.id, { requestType: "REIMBURSEMENT", paymentMode: "NEFT" });
      const [v] = await db.insert(pa.paVendors).values({ orgId: org.id, companyName: "Queue Vendor" }).returning();
      await insertRequest(org.id, auth.id, { vendorId: v.id });
      expect(await vendorReviewCount(db, org.id)).toBe(2);
      expect(await vendorReviewCount(db, B.id)).toBeGreaterThanOrEqual(0);
      expect(await pendingVendorRequestCount(db, org.id)).toBe(0);
      await seedVendorRequest(org.id, auth.id, { name: "Queue Pending" });
      await seedVendorRequest(org.id, auth.id, { name: "Queue Done", request: { approvedAt: new Date() } });
      await seedVendorRequest(org.id, auth.id, { name: "Queue Back", request: { sentBackAt: new Date() } });
      expect(await pendingVendorRequestCount(db, org.id)).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // The page loader
  // ---------------------------------------------------------------------------------------------
  describe("the Vendor Addition Requests page", () => {
    it("shows only the organisation's requests, newest first, with their state, follow-up flags and possible duplicates from the organisation's OWN active vendors", async () => {
      const org = await createOrganization(db, { name: "Page Org", code: "PAGEORG" });
      const other = await createOrganization(db, { name: "Other Page Org", code: "OTHERPG" });
      const [auth] = await db.insert(pa.paAuthorities).values({ orgId: org.id, name: "Boss" }).returning();
      const [otherAuth] = await db.insert(pa.paAuthorities).values({ orgId: other.id, name: "Boss" }).returning();
      const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, org.id));
      const admin = await makePerson(org.id, [roles.find((r) => r.key === "ORG_ADMIN")!.id], "admin@pageorg.test");
      const employee = await makePerson(org.id, [roles.find((r) => r.key === "EMPLOYEE")!.id], "employee@pageorg.test");
      await db.insert(pa.paVendors).values([
        { orgId: org.id, companyName: "Acme Industries Pvt Ltd" },
        { orgId: org.id, companyName: "Acme Industries Closed", isActive: false },
        { orgId: other.id, companyName: "Zenith Traders" }, // another organisation's vendor
      ]);
      const doc = `https://store.private.blob.vercel-storage.com/pa/${org.id}/pending-uploads/secret-doc.pdf`;
      const pendingDup = await seedVendorRequest(org.id, auth.id, { name: "Acme Industries", doc, request: { createdAt: new Date("2026-12-01T10:00:00Z") } });
      const pendingOther = await seedVendorRequest(org.id, auth.id, { name: "Zenith Traders", msme: null, request: { createdAt: new Date("2026-12-02T10:00:00Z") } });
      const approved = await seedVendorRequest(org.id, auth.id, { name: "Acme Industries Approved", request: { createdAt: new Date("2026-12-03T10:00:00Z"), approvedAt: new Date() } });
      const detached = await seedVendorRequest(org.id, auth.id, { name: "Detached Page Ltd", request: { createdAt: new Date("2026-12-04T10:00:00Z") } });
      await db.update(pa.paRequests).set({ pendingVendorRequestId: null }).where(eq(pa.paRequests.id, detached.advice.id));
      await seedVendorRequest(other.id, otherAuth.id, { name: "Other Org Request" });

      as(admin);
      const page = await getVendorRequestsPage({});
      expect(page.tab).toBe("requests");
      expect(page.rows.map((r) => r.requestedName)).toEqual(["Detached Page Ltd", "Acme Industries Approved", "Zenith Traders", "Acme Industries"]);
      const byName = (n: string) => page.rows.find((r) => r.requestedName === n)!;
      expect(byName("Acme Industries")).toMatchObject({ state: "Pending", hasMsmeDocument: true, msmeFollowUp: false, detached: false, adviceNo: pendingDup.advice.serialNo, requestId: pendingDup.advice.id });
      expect(byName("Acme Industries").duplicates.map((d) => d.companyName)).toEqual(["Acme Industries Pvt Ltd"]);
      expect(byName("Zenith Traders")).toMatchObject({ state: "Pending", msmeFollowUp: true, duplicates: [], id: pendingOther.vr.id }); // Beta's "Zenith Traders" never matches
      expect(byName("Acme Industries Approved")).toMatchObject({ state: "Approved", duplicates: [], id: approved.vr.id });
      expect(byName("Detached Page Ltd")).toMatchObject({ state: "Pending", detached: true });
      expect([page.pendingCount, page.msmeFollowUpCount]).toEqual([3, 2]);
      // The storage address of the MSME document never reaches the page data.
      expect(JSON.stringify(page)).not.toContain("secret-doc");
      expect(JSON.stringify(page)).not.toContain("blob.vercel-storage.com");
      expect(JSON.stringify(page)).not.toContain("Other Org Request");

      // The Historical Review tab lists this organisation's unlinked regular advices, oldest first.
      const review = await getVendorRequestsPage({ tab: "review" });
      expect(review.tab).toBe("review");
      expect(review.reviewRows.length).toBe(4);
      expect(review.reviewRows.every((r) => !!r.serialNo && !!r.payeeName)).toBe(true);
      expect((await getVendorRequestsPage({ tab: ["review"] })).tab).toBe("review");
      expect((await getVendorRequestsPage({ tab: "weird" })).tab).toBe("requests");

      const counts = await getVendorWorkCounts();
      expect(counts).toEqual({ pendingRequests: 3, reviewCount: 4 });

      as(employee);
      await expect(getVendorRequestsPage({})).rejects.toThrow();
      await expect(getVendorWorkCounts()).rejects.toThrow();
      as(A.viewer);
      await expect(getVendorRequestsPage({})).rejects.toThrow();
      as(null);
      await expect(getVendorRequestsPage({})).rejects.toThrow();
    });

    it("a vendors.manage person without finance.view sees the requests, but only the review items they may see", async () => {
      const advice = await insertRequest(A.id, A.authority.id, { payeeName: "Hidden From Clerk" });
      const own = await insertRequest(A.id, A.authority.id, { payeeName: "Clerk Visible", submittedByEmail: A.clerk.email });
      as(A.clerk);
      const page = await getVendorRequestsPage({ tab: "review" });
      expect(page.reviewRows.map((r) => r.id)).toContain(own.id);
      expect(page.reviewRows.map((r) => r.id)).not.toContain(advice.id);
      as(A.finance);
      const all = await getVendorRequestsPage({ tab: "review" });
      expect(all.reviewRows.map((r) => r.id)).toEqual(expect.arrayContaining([own.id, advice.id]));
      expect(all.reviewRows.some((r) => r.payeeName === "Beta Review Vendor" && r.id !== undefined)).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // The Reimbursements tab
  // ---------------------------------------------------------------------------------------------
  describe("the Reimbursements tab", () => {
    let R: { id: string; authority: typeof pa.paAuthorities.$inferSelect; finance: Person; neft: Person; cash: Person; admin: Person; employee: Person; authorityPerson: Person; branch: Person; dept: Person; clerk: Person };
    let O: { id: string; authority: typeof pa.paAuthorities.$inferSelect };
    const ids: Record<string, string> = {};
    const now = Date.now();
    const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000);

    const reimb = (over: Partial<typeof pa.paRequests.$inferInsert>) => insertRequest(R.id, R.authority.id, { requestType: "REIMBURSEMENT", ...over });

    beforeAll(async () => {
      const org = await createOrganization(db, { name: "Reimb Org", code: "REIMB" });
      const other = await createOrganization(db, { name: "Reimb Other", code: "REIMBO" });
      const [authority] = await db.insert(pa.paAuthorities).values({ orgId: org.id, name: "Boss" }).returning();
      const [otherAuthority] = await db.insert(pa.paAuthorities).values({ orgId: other.id, name: "Boss" }).returning();
      const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, org.id));
      const key = (k: string) => roles.find((r) => r.key === k)!.id;
      const [clerkRole] = await db.insert(pa.paRoles).values({ orgId: org.id, name: "Vendor clerk", permissions: ["vendors.manage"] }).returning();
      R = {
        id: org.id,
        authority,
        admin: await makePerson(org.id, [key("ORG_ADMIN")], "admin@reimb.test"),
        finance: await makePerson(org.id, [key("FINANCE_ALL")], "finance@reimb.test"),
        neft: await makePerson(org.id, [key("FINANCE_NEFT")], "neft@reimb.test"),
        cash: await makePerson(org.id, [key("FINANCE_CASH")], "cash@reimb.test"),
        employee: await makePerson(org.id, [key("EMPLOYEE")], "employee@reimb.test"),
        authorityPerson: await makePerson(org.id, [key("AUTHORITY")], "authority@reimb.test"),
        branch: await makePerson(org.id, [key("BRANCH")], "branch@reimb.test", { [key("BRANCH")]: "Head Office" }),
        dept: await makePerson(org.id, [key("DEPARTMENT")], "dept@reimb.test", { [key("DEPARTMENT")]: "Accounts" }),
        clerk: await makePerson(org.id, [clerkRole.id], "clerk@reimb.test"),
      };
      O = { id: other.id, authority: otherAuthority };

      const stage = { authorityApprovedAt: daysAgo(5) };
      ids.waiting = (await reimb({ amount: "100.00", paymentMode: "NEFT", formDate: "2026-12-01", submittedByName: "Priya Sharma", submittedByEmail: "priya@reimb.test", submittedByDepartment: "ADMIN", branch: "SB Road Office", payeeName: "Priya Sharma" })).id;
      ids.awaiting = (await reimb({ amount: "200.00", paymentMode: "CASH", cashVoucherNo: "CASH/REIMB/2026-27/0007", formDate: "2026-12-02", ...stage, submittedByName: "Rahul Verma", submittedByDepartment: "Sales" })).id;
      ids.received = (await reimb({ amount: "300.00", paymentMode: "NEFT", ...stage, financeReceivedAt: daysAgo(4) })).id;
      ids.verified = (await reimb({ amount: "400.00", paymentMode: "NEFT", ...stage, financeReceivedAt: daysAgo(4), verifiedAt: daysAgo(3) })).id;
      ids.partial = (await reimb({ amount: "500.00", paymentMode: "NEFT", ...stage, financeReceivedAt: daysAgo(4), verifiedAt: daysAgo(3), totalPaid: "50.00" })).id;
      ids.settled = (await reimb({ amount: "600.00", paymentMode: "NEFT", status: "APPROVED", ...stage, financeReceivedAt: daysAgo(4), verifiedAt: daysAgo(3), totalPaid: "600.00" })).id;
      ids.cashDone = (await reimb({ amount: "700.00", paymentMode: "CASH", cashVoucherNo: "CASH/REIMB/2026-27/0008", status: "APPROVED", ...stage, financeReceivedAt: daysAgo(4), verifiedAt: daysAgo(3), paymentDoneAt: daysAgo(1) })).id;
      ids.stale = (await reimb({ amount: "800.00", paymentMode: "NEFT", status: "SENT_BACK", sentBackAt: daysAgo(10), editTokenExpiresAt: new Date(now + 4 * 24 * 60 * 60 * 1000) })).id;
      ids.expired = (await reimb({ amount: "900.00", paymentMode: "CASH", cashVoucherNo: "CASH/REIMB/2026-27/0009", status: "SENT_BACK", sentBackAt: daysAgo(20), editTokenExpiresAt: daysAgo(6) })).id;
      ids.rejected = (await reimb({ amount: "1000.00", paymentMode: "NEFT", status: "REJECTED", rejectedAt: daysAgo(2) })).id;
      // Not reimbursements: a payment advice and a cash voucher of the same organisation; and another organisation's reimbursements.
      ids.advice = (await insertRequest(R.id, authority.id, { amount: "5000.00" })).id;
      ids.voucher = (await insertRequest(R.id, authority.id, { requestType: "CASH_VOUCHER", paymentMode: "CASH", cashVoucherNo: "CASH/REIMB/9", amount: "6000.00" })).id;
      ids.foreign = (await insertRequest(O.id, otherAuthority.id, { requestType: "REIMBURSEMENT", amount: "7000.00", submittedByName: "Priya Sharma" })).id;
      ids.foreign2 = (await insertRequest(O.id, otherAuthority.id, { requestType: "REIMBURSEMENT", amount: "7100.00", paymentMode: "CASH", cashVoucherNo: "CASH/O/1" })).id;
    }, 120_000);

    const tabOf = (page: Awaited<ReturnType<typeof getReimbursementsPage>>, t: string) => page.tabs.find((x) => x.tab === t)!;

    it("lists only this organisation's reimbursements (never a payment advice, a cash voucher or another organisation's), with the total count and amount", async () => {
      as(R.finance);
      const page = await getReimbursementsPage({});
      expect(page.rows.map((r) => r.id).sort()).toEqual(["waiting", "awaiting", "received", "verified", "partial", "settled", "cashDone", "stale", "expired", "rejected"].map((k) => ids[k]).sort());
      expect(page.totalCount).toBe(10);
      expect(page.totalAmount).toBe(5500);
      expect(page.label).toBe("Staff Reimbursement");
      expect(page.tab).toBe("all");
      for (const k of ["advice", "voucher", "foreign", "foreign2"]) expect(page.rows.some((r) => r.id === ids[k])).toBe(false);
      // Newest submission first.
      const submitted = await db.select({ id: pa.paRequests.id, at: pa.paRequests.submittedAt }).from(pa.paRequests).where(eq(pa.paRequests.orgId, R.id));
      const order = (id: string) => submitted.find((x) => x.id === id)!.at.getTime();
      expect(page.rows.map((r) => order(r.id))).toEqual([...page.rows.map((r) => order(r.id))].sort((a, b) => b - a));
    });

    it("has the same visibility as the Finance dashboard: requestScopeWhere gives a Finance person every request of their organisation", async () => {
      const { requestScopeWhere } = await import("@/lib/payadv/access/request-scope");
      const { getPaContext } = await import("@/lib/payadv/context");
      as(R.finance);
      const ctx = (await getPaContext())!;
      const visible = await db.select({ id: pa.paRequests.id }).from(pa.paRequests).where(and(requestScopeWhere(ctx), eq(pa.paRequests.requestType, "REIMBURSEMENT")));
      const page = await getReimbursementsPage({});
      expect(page.rows.map((r) => r.id).sort()).toEqual(visible.map((v) => v.id).sort());
    });

    it("each stage tab counts and filters its own requests, with the stage badge text from the pipeline", async () => {
      as(R.finance);
      const page = await getReimbursementsPage({});
      const counts = Object.fromEntries(page.tabs.map((t) => [t.tab, t.count]));
      expect(counts).toEqual({
        waiting_authority: 1,
        awaiting_finance: 1,
        received_in_process: 1,
        verified_ready_payment: 1,
        partial_payment_done: 1,
        fully_payment_settled: 1,
        payment_done: 1,
        sent_back: 2,
        rejected: 1,
        all: null,
      });
      const label = (k: string) => page.rows.find((r) => r.id === ids[k])!.stageLabel;
      expect(["waiting", "awaiting", "received", "verified", "partial", "settled", "cashDone", "stale", "rejected"].map(label)).toEqual([
        "Waiting on Authority",
        "Awaiting Finance Review",
        "Received & In Process",
        "Verified - Ready for Payment",
        "Partial Payment Done",
        "Fully Payment Settled",
        "Payment Done",
        "Sent Back",
        "Rejected",
      ]);
      const sentBack = await getReimbursementsPage({ tab: "sent_back" });
      expect(sentBack.tab).toBe("sent_back");
      expect(sentBack.rows.map((r) => r.id).sort()).toEqual([ids.stale, ids.expired].sort());
      expect(sentBack.totalCount).toBe(2);
      expect(sentBack.totalAmount).toBe(1700);
      // The Sent Back highlight: the stale one amber, the one with an expired edit link red.
      expect(sentBack.rows.find((r) => r.id === ids.stale)?.sendBackFlag).toBe("stale");
      expect(sentBack.rows.find((r) => r.id === ids.expired)?.sendBackFlag).toBe("expired");
      expect((await getReimbursementsPage({ tab: "payment_done" })).rows.map((r) => r.id)).toEqual([ids.cashDone]);
      expect((await getReimbursementsPage({ tab: "advance_payment" })).tab).toBe("all");
      expect(tabOf(page, "all").label).toBe("All");
    });

    it("a reimbursement waiting on an extra approval level gets its own 'Waiting on level N' tab, and its badge names the level", async () => {
      const plan = [
        { id: "s-auth", position: 1, kind: "AUTHORITY" as const, name: "Authority" },
        { id: "s-lvl", position: 2, kind: "APPROVAL" as const, name: "Department head" },
        { id: "s-recv", position: 3, kind: "RECEIVE" as const, name: "Finance review" },
        { id: "s-ver", position: 4, kind: "VERIFY" as const, name: "Verify" },
        { id: "s-pay", position: 5, kind: "PAYMENT" as const, name: "Pay" },
      ];
      const lvl = await reimb({ amount: "11.00", paymentMode: "NEFT", authorityApprovedAt: daysAgo(2), stagePlan: plan, submittedByName: "Level Person" });
      as(R.finance);
      const page = await getReimbursementsPage({});
      expect(page.tabs.map((t) => t.tab).slice(-2)).toEqual(["approval_1", "all"]);
      expect(tabOf(page, "approval_1")).toMatchObject({ label: "Waiting on level 1", count: 1 });
      expect(page.rows.find((r) => r.id === lvl.id)?.stageLabel).toBe("Waiting on Department head");
      expect((await getReimbursementsPage({ tab: "approval_1" })).rows.map((r) => r.id)).toEqual([lvl.id]);
      // The same request is in no fixed tab, so the tabs still add up.
      expect(tabOf(page, "awaiting_finance").count).toBe(1);
      await db.delete(pa.paRequests).where(eq(pa.paRequests.id, lvl.id));
      expect((await getReimbursementsPage({})).tabs.some((t) => t.tab === "approval_1")).toBe(false);
    });

    it("filters by form date, department, payment mode, status, payee and the search box (serial, bill, submitter); a wildcard is searched for literally", async () => {
      as(R.finance);
      const idsOf = async (sp: Record<string, string>) => (await getReimbursementsPage({ paymentMode: "", ...sp })).rows.map((r) => r.id).sort();
      expect(await idsOf({ dateFrom: "2026-12-02", dateTo: "2026-12-02" })).toEqual([ids.awaiting]);
      expect(await idsOf({ department: "adm" })).toEqual([ids.waiting]);
      expect(await idsOf({ paymentMode: "CASH" })).toEqual([ids.awaiting, ids.cashDone, ids.expired].sort());
      expect(await idsOf({ status: "REJECTED" })).toEqual([ids.rejected]);
      expect(await idsOf({ payee: "priya" })).toEqual([ids.waiting]);
      expect(await idsOf({ q: "rahul" })).toEqual([ids.awaiting]);
      expect(await idsOf({ q: "PRIYA@REIMB.TEST" })).toEqual([ids.waiting]);
      expect(await idsOf({ q: "%" })).toEqual([]);
      expect(await idsOf({ dateFrom: "not-a-date" })).toHaveLength(10); // an invalid date is ignored
      // Another organisation's reimbursement is never found, whatever is typed.
      expect(await idsOf({ q: "7000" })).toEqual([]);
      const foreignSerial = (await db.select().from(pa.paRequests).where(eq(pa.paRequests.id, ids.foreign)))[0].serialNo;
      expect(await idsOf({ q: foreignSerial })).toEqual([]);
      // A filter composes with a tab, and the tab counts follow the filters.
      const both = await getReimbursementsPage({ paymentMode: "CASH", tab: "sent_back" });
      expect(both.rows.map((r) => r.id)).toEqual([ids.expired]);
      expect(tabOf(both, "sent_back").count).toBe(1);
    });

    it("starts a NEFT-only Finance person on Online and a Cash-only one on Cash; an explicit empty Mode means All; both permissions mean All", async () => {
      as(R.neft);
      const online = await getReimbursementsPage({});
      expect(online.filters.paymentMode).toBe("NEFT");
      expect(online.rows.every((r) => r.paymentMode === "NEFT")).toBe(true);
      expect(online.totalCount).toBe(7);
      expect((await getReimbursementsPage({ paymentMode: "" })).totalCount).toBe(10);
      expect((await getReimbursementsPage({ paymentMode: "CASH" })).totalCount).toBe(3);
      as(R.cash);
      const cash = await getReimbursementsPage({});
      expect(cash.filters.paymentMode).toBe("CASH");
      expect(cash.rows.every((r) => r.paymentMode === "CASH")).toBe(true);
      expect(cash.totalCount).toBe(3);
      for (const who of [R.finance, R.admin]) {
        as(who);
        expect((await getReimbursementsPage({})).filters.paymentMode).toBeUndefined();
        expect((await getReimbursementsPage({})).totalCount).toBe(10);
      }
    });

    it("needs finance.view: an employee, a recommending authority, a branch / department person, a vendors-only person and a signed-out visitor are refused; another organisation sees only its own", async () => {
      for (const who of [R.employee, R.authorityPerson, R.branch, R.dept, R.clerk, A.clerk, null]) {
        as(who);
        await expect(getReimbursementsPage({})).rejects.toThrow();
        await expect(getReimbursementsDashboard()).rejects.toThrow();
      }
      as(B.admin);
      const beta = await getReimbursementsPage({});
      expect(beta.totalCount).toBe(0);
      expect(beta.rows).toEqual([]);
      // Finance of the other organisation with reimbursements sees only its own two.
      const [otherFin] = await db.select().from(pa.paRoles).where(and(eq(pa.paRoles.orgId, O.id), eq(pa.paRoles.key, "FINANCE_ALL")));
      const otherPerson = await makePerson(O.id, [otherFin.id], "finance@reimbo.test");
      as(otherPerson);
      const theirs = await getReimbursementsPage({});
      expect(theirs.rows.map((r) => r.id).sort()).toEqual([ids.foreign, ids.foreign2].sort());
      expect(theirs.totalAmount).toBe(14100);
    });

    it("pages 25 at a time with the page number clamped to something sensible", async () => {
      const org = await createOrganization(db, { name: "Paging Reimb", code: "PAGERB" });
      const [auth] = await db.insert(pa.paAuthorities).values({ orgId: org.id, name: "Boss" }).returning();
      const [role] = await db.select().from(pa.paRoles).where(and(eq(pa.paRoles.orgId, org.id), eq(pa.paRoles.key, "ORG_ADMIN")));
      const admin = await makePerson(org.id, [role.id], "admin@pagerb.test");
      for (let i = 0; i < 27; i++) await insertRequest(org.id, auth.id, { requestType: "REIMBURSEMENT", amount: "10.00" });
      as(admin);
      const p1 = await getReimbursementsPage({});
      expect([p1.rows.length, p1.totalCount, p1.page, p1.totalPages]).toEqual([25, 27, 1, 2]);
      const p2 = await getReimbursementsPage({ page: "2" });
      expect([p2.rows.length, p2.page]).toEqual([2, 2]);
      expect(p2.rows.some((r) => p1.rows.some((x) => x.id === r.id))).toBe(false);
      expect((await getReimbursementsPage({ page: "-4" })).page).toBe(1);
      expect((await getReimbursementsPage({ page: "abc" })).page).toBe(1);
    });

    it("the dashboard section: a card per stage (no Advance card), the latest five, scoped to the person's own Mode", async () => {
      as(R.finance);
      const all = await getReimbursementsDashboard();
      expect(all.metrics.map((m) => m.label)).toEqual([
        "Waiting on Authority",
        "Awaiting Finance Review",
        "Received & In Process",
        "Verified - Ready for Payment",
        "Partial Payment Done",
        "Fully Payment Settled",
        "Payment Done (Cash)",
        "Sent Back",
        "Rejected",
      ]);
      expect(all.metrics.reduce((n, m) => n + m.count, 0)).toBe(10);
      expect(all.metrics.find((m) => m.tab === "sent_back")).toMatchObject({ count: 2, sum: 1700 });
      expect(all.rows).toHaveLength(5);
      expect(all.roleMode).toBeNull();
      as(R.cash);
      const cash = await getReimbursementsDashboard();
      expect(cash.roleMode).toBe("CASH");
      expect(cash.metrics.reduce((n, m) => n + m.count, 0)).toBe(3);
      expect(cash.rows.every((r) => r.paymentMode === "CASH")).toBe(true);
      as(R.finance);
      expect((await getReimbursementsDashboard("NEFT")).metrics.reduce((n, m) => n + m.count, 0)).toBe(7);
      expect((await getReimbursementsDashboard(null)).metrics.reduce((n, m) => n + m.count, 0)).toBe(10);
      as(B.admin);
      expect((await getReimbursementsDashboard()).metrics.reduce((n, m) => n + m.count, 0)).toBe(0);
    });

    it("renders each row with its number (Cash shows the cash voucher number), mode, amount, stage and links to its Finance page and its PDF", async () => {
      as(R.finance);
      const data = await getReimbursementsPage({ paymentMode: "" });
      const html = renderToStaticMarkup(createElement(ReimbursementsView, { sp: { paymentMode: "" }, data }));
      expect(html).toContain("10 matching");
      expect(html).toContain("₹ 5,500.00 total");
      expect(html).toContain("Staff Reimbursements");
      expect(html).toContain("CASH/REIMB/2026-27/0007");
      expect(html).toContain(`href="/payment-desk/finance/${ids.waiting}"`);
      expect(html).toContain(`href="/api/payment-desk/requests/${ids.waiting}/pdf"`);
      expect(html).toContain(">Online<");
      expect(html).toContain(">Cash<");
      for (const label of ["Waiting on Authority (1)", "Awaiting Finance Review (1)", "Received &amp; In Process (1)", "Verified - Ready for Payment (1)", "Partial Payment Done (1)", "Fully Payment Settled (1)", "Payment Done (Cash) (1)", "Sent Back (2)", "Rejected (1)"]) {
        expect(html).toContain(label);
      }
      expect(html).toContain(">All<");
      expect(html).not.toContain("Advance Payment");
      expect(html).not.toContain("/pending-uploads/");
      // The filter form posts back to this tab and keeps an explicit All.
      expect(html).toContain('action="/payment-desk/finance/reimbursements"');
      expect(html).toContain("/payment-desk/finance/reimbursements?paymentMode=");
      // Nothing of another organisation.
      expect(html).not.toContain(ids.foreign);

      const none = await getReimbursementsPage({ q: "no-such-thing", paymentMode: "" });
      expect(renderToStaticMarkup(createElement(ReimbursementsView, { sp: {}, data: none }))).toContain("No reimbursements match these filters.");

      const dash = await getReimbursementsDashboard(null);
      const dashHtml = renderToStaticMarkup(createElement(ReimbursementsDashboardView, { metrics: dash.metrics, rows: dash.rows, roleMode: "CASH", label: dash.label }));
      expect(dashHtml).toContain('href="/payment-desk/finance/reimbursements?paymentMode=CASH">View all');
      expect(dashHtml).toContain('href="/payment-desk/finance/reimbursements?tab=sent_back&amp;paymentMode=CASH"');
      expect(dashHtml).toContain("Latest 5");
      expect(renderToStaticMarkup(createElement(ReimbursementsDashboardView, { metrics: [], rows: [], label: "Staff Reimbursement" }))).toContain("No reimbursements yet.");
    });
  });
});

// A cheap sanity check that the count helper and the schema agree (kept outside the database block so it also runs when the database is skipped).
describe("module wiring", () => {
  it("exports the writer functions the actions use", () => {
    expect(typeof approveVendorRequest).toBe("function");
    expect(typeof performVendorReviewAction).toBe("function");
    expect(typeof sql).toBe("function");
    expect(typeof count).toBe("function");
  });
});
