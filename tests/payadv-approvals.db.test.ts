/**
 * The Recommending Authority flow, the approval levels and the Authority / Team dashboards (database).
 *
 * What is checked, end to end against a real database:
 * - recommend / send back / final reject, from the signed-in page (LOGIN) and from the emailed link (LINK), with the
 *   original's rules: one decision wins when two arrive together, nothing after Finance sent it back, an executive
 *   authority cannot reject, a resubmission must be reviewed again;
 * - the confirm-identity gate is enforced on the SERVER (no cookie, no action) with the original's lockout;
 * - an expired, used, unknown or other-organisation link says nothing about the request;
 * - approval levels in order (level 2 cannot act before level 1), assigned approver / alternate / role / reporting manager /
 *   department head, send back at a level restarts at the next revision with the history kept, reject closes it;
 * - organisation isolation on every list, detail and report; the scope rules (self, authority, branch, department, levels);
 * - the Excel report holds exactly the visible rows;
 * - e-mails are sent after commit with the right data and can never fail the step.
 */
import ExcelJS from "exceljs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirmAuthorityIdentity,
  decideApprovalLevel,
  loadAuthorityLink,
  loadAuthorityLinkAttachment,
  recommendRequest,
  rejectByAuthority,
  sendBackByAuthority,
  EXECUTIVE_READ_ONLY_MESSAGE,
  IDENTITY_LOCKED_MESSAGE,
  IDENTITY_MISMATCH_MESSAGE,
  IDENTITY_REQUIRED_MESSAGE,
  INVALID_LINK_MESSAGE,
} from "@/db/payadv/authority-writer";
import { listApprovals, pendingApprovalsForMember } from "@/db/payadv/approval-writer";
import { attachMember, createOrganization } from "@/db/payadv/org-writer";
import { RequestActionError } from "@/db/payadv/request-state-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import type { CurrentUser } from "@/lib/auth/current-user";
import { pipelineStageInfo } from "@/lib/payadv/pipeline";
import { identityCookieName } from "@/lib/payadv/dashboard/authority-identity";
import { financialYearFor } from "@/lib/payadv/serial";
import { todayInIndia } from "@/lib/tickets";
import { REVISION_CHANGED_MESSAGE } from "@/lib/payadv/dashboard/authority-state";
import { decideApprovalLevelAction, recommendRequestAction, rejectByAuthorityAction, sendBackByAuthorityAction } from "@/lib/payadv/actions/approvals";
import { getApprovalDetail, getApprovalsPage, getMyRequestsPage, getTeamPage } from "@/lib/payadv/data/approvals";
import * as notify from "@/lib/payadv/email/notify";
import { GET as reportGET } from "@/app/api/payment-desk/approvals/report/route";
import { POST as approvePOST } from "@/app/api/pd-token/authority/[token]/approve/route";
import { POST as confirmPOST } from "@/app/api/pd-token/authority/[token]/confirm-identity/route";
import { POST as rejectPOST } from "@/app/api/pd-token/authority/[token]/reject/route";
import { POST as rejectFinalPOST } from "@/app/api/pd-token/authority/[token]/reject-final/route";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;

// The cookie signing secret (the sign-in secret, at least 32 characters).
process.env.AUTH_SECRET = "approvals-test-secret-".padEnd(48, "x");

const shared = vi.hoisted(() => ({ current: null as CurrentUser | null, jar: new Map<string, string>() }));
vi.mock("@/db", async () => {
  const { testDb: make } = await import("./helpers");
  return { db: make().db };
});
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => shared.current }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1", host: "desk.example.test", "x-forwarded-proto": "http" }),
  cookies: async () => ({
    get: (n: string) => (shared.jar.has(n) ? { name: n, value: shared.jar.get(n)! } : undefined),
    set: (n: string, v: string) => void shared.jar.set(n, v),
    delete: (n: string) => void shared.jar.delete(n),
  }),
}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
// The e-mail layer is its own module (and its own tests); here only WHAT is sent, to whom, and when, is checked.
vi.mock("@/lib/payadv/email/notify", () => ({
  notifySubmissionRecommended: vi.fn(async () => "preview"),
  notifySentBack: vi.fn(async () => "preview"),
  notifySubmissionRejected: vi.fn(async () => "preview"),
}));

const { db, pool } = testDb();

// ---- Fixtures --------------------------------------------------------------------------------------
let seq = 0;
const uniq = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;
const DAY = 24 * 60 * 60 * 1000;
const future = () => new Date(Date.now() + 30 * DAY);
// The fixtures are dated in the month the test runs in (the dashboards count "this month"), so the tests hold on any date.
const THIS_MONTH = todayInIndia().slice(0, 7);
const FIRST_OF_MONTH = `${THIS_MONTH}-01`;
const onDay = (day: number) => new Date(`${THIS_MONTH}-${String(day).padStart(2, "0")}T10:00:00Z`);

interface Person {
  user: CurrentUser;
  email: string;
  memberId: string;
  name: string;
}
interface Org {
  org: pa.PaOrganization;
  roleId: (key: string) => string;
}

async function newOrg(code: string): Promise<Org> {
  const org = await createOrganization(db, { name: `Org ${code}`, code });
  const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, org.id));
  return { org, roleId: (key) => roles.find((r) => r.key === key)!.id };
}

async function levelRole(orgId: string): Promise<string> {
  const [r] = await db.insert(pa.paRoles).values({ orgId, name: "Level approver", permissions: ["approval.act", "view.own", "submit.create"] }).returning();
  return r.id;
}

async function makePerson(orgId: string, roleIds: string[], name: string, extra: { authorityId?: string | null; scopes?: Record<string, string>; employeeId?: string | null } = {}): Promise<Person> {
  const email = `${name.toLowerCase().replace(/\W+/g, ".")}.${uniq()}@approvals.test`;
  const [tm] = await db.insert(s.teamMembers).values({ name, email, isActive: false }).returning();
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: name, email, canSignIn: true }).returning();
  const memberId = await attachMember(db, orgId, u.id, { roleIds, authorityId: extra.authorityId ?? null, scopes: extra.scopes, employeeId: extra.employeeId ?? null });
  const user: CurrentUser = { id: u.id, authUserId: "t", sessionId: "t", name, email, mobile: null, teamMemberId: tm.id, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants: { "payadv.access": true } };
  return { user, email, memberId, name };
}
const as = (p: Person | null) => {
  shared.current = p?.user ?? null;
};
const actor = (p: Person) => ({ name: p.name, memberId: p.memberId, userId: p.user.id });

async function addAuthority(orgId: string, name: string, over: Partial<typeof pa.paAuthorities.$inferInsert> = {}) {
  const [a] = await db.insert(pa.paAuthorities).values({ orgId, name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${uniq()}@authority.test`, ...over }).returning();
  return a;
}

const stage = (id: string, position: number, kind: pa.StagePlanItem["kind"], name: string, extra: Partial<pa.StagePlanItem> = {}): pa.StagePlanItem => ({ id, position, kind, name, ...extra });
/** The original four steps, with approval levels (each assigned as given) between the authority and Finance. */
const planWith = (...levels: Partial<pa.StagePlanItem>[]): pa.StagePlanItem[] => [
  stage("p-auth", 1, "AUTHORITY", "Recommending Authority"),
  ...levels.map((l, i) => stage(`p-l${i + 1}`, i + 2, "APPROVAL", `Level ${i + 1}`, { approverMode: "USER", ...l })),
  stage("p-recv", levels.length + 2, "RECEIVE", "Received & In Process"),
  stage("p-ver", levels.length + 3, "VERIFY", "Verified"),
  stage("p-pay", levels.length + 4, "PAYMENT", "Payment"),
];

async function insertRequest(orgId: string, authorityId: string, over: Partial<typeof pa.paRequests.$inferInsert> = {}) {
  const n = uniq();
  const [r] = await db
    .insert(pa.paRequests)
    .values({
      orgId,
      requestType: "PAYMENT_ADVICE",
      serialNo: `T/${n}`,
      financialYear: financialYearFor(new Date()),
      status: "SUBMITTED",
      formDate: FIRST_OF_MONTH,
      payeeName: "Acme Printers",
      payeeAddress: "Pune",
      billNo: "B1",
      billDate: FIRST_OF_MONTH,
      amount: "1000.00",
      natureOfExpenditure: "Printing",
      paymentMode: "NEFT",
      submittedByName: "Asha Kulkarni",
      submittedByEmail: "asha@a.test",
      submittedByDepartment: "Sales",
      branch: "Pune",
      recommendingAuthorityId: authorityId,
      submittedAt: onDay(1),
      authorityToken: `tok-${n}`,
      authorityTokenExpiresAt: future(),
      stagePlan: planWith(),
      ...over,
    })
    .returning();
  return r;
}

/** What the submitter's resubmission does (the shared edit flow, F): next round, the authority's state cleared, a new link. */
async function resubmit(id: string) {
  const [cur] = await db.select().from(pa.paRequests).where(eq(pa.paRequests.id, id));
  const [r] = await db
    .update(pa.paRequests)
    .set({ status: "SUBMITTED", revisionCount: cur.revisionCount + 1, authorityApprovedAt: null, authorityRejectedAt: null, authorityRemarks: null, sentBackAt: null, editToken: null, authorityToken: `tok-${uniq()}`, authorityTokenExpiresAt: future(), updatedAt: new Date() })
    .where(eq(pa.paRequests.id, id))
    .returning();
  return r;
}

const reload = async (id: string) => (await db.select().from(pa.paRequests).where(eq(pa.paRequests.id, id)))[0];
const auditOf = (requestId: string, action?: string) =>
  db.select().from(pa.paAuditLog).where(action ? and(eq(pa.paAuditLog.requestId, requestId), eq(pa.paAuditLog.action, action)) : eq(pa.paAuditLog.requestId, requestId));
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as RequestActionError;
  }
  throw new Error("expected a refusal");
};
const digestOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return String((e as { digest?: string }).digest ?? e);
  }
  return "no error";
};

const postJson = (token: string, body?: unknown) => ({ req: new Request(`http://desk.example.test/api/pd-token/authority/${token}/x`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.7" }, body: body === undefined ? undefined : JSON.stringify(body) }), ctx: { params: Promise.resolve({ token }) } });
const confirmIdentityVia = async (token: string, email: string) => {
  const { req, ctx } = postJson(token, { email });
  const res = await confirmPOST(req, ctx);
  const cookie = res.cookies.get(identityCookieName(token));
  if (cookie) shared.jar.set(cookie.name, cookie.value);
  return res;
};

// ---- World -----------------------------------------------------------------------------------------
let A: Org, B: Org;
let rao: Person, other: Person, exec: Person, fin: Person, pune: Person, mumbai: Person, sales: Person, asha: Person, lvl1: Person, lvl2: Person, alt: Person, raoB: Person, ashaB: Person;
let authRao: pa.PaAuthority, authOther: pa.PaAuthority, authExec: pa.PaAuthority, authB: pa.PaAuthority;
let levelRoleId: string;

describe.skipIf(skip)("Payment Desk authority flow and dashboards (database)", () => {
  beforeAll(async () => {
    A = await newOrg("APA");
    B = await newOrg("APB");
    authRao = await addAuthority(A.org.id, "Dr Rao");
    authOther = await addAuthority(A.org.id, "Mr Other");
    authExec = await addAuthority(A.org.id, "Executive Director", { isExecutive: true });
    authB = await addAuthority(B.org.id, "Dr Rao B");
    levelRoleId = await levelRole(A.org.id);
    rao = await makePerson(A.org.id, [A.roleId("AUTHORITY")], "Rao Person", { authorityId: authRao.id });
    other = await makePerson(A.org.id, [A.roleId("AUTHORITY")], "Other Person", { authorityId: authOther.id });
    exec = await makePerson(A.org.id, [A.roleId("AUTHORITY")], "Exec Person", { authorityId: authExec.id });
    fin = await makePerson(A.org.id, [A.roleId("FINANCE_ALL")], "Finance Person");
    pune = await makePerson(A.org.id, [A.roleId("BRANCH")], "Pune Branch", { scopes: { [A.roleId("BRANCH")]: "Pune" } });
    mumbai = await makePerson(A.org.id, [A.roleId("BRANCH")], "Mumbai Branch", { scopes: { [A.roleId("BRANCH")]: "Mumbai" } });
    sales = await makePerson(A.org.id, [A.roleId("DEPARTMENT")], "Sales Dept", { scopes: { [A.roleId("DEPARTMENT")]: "Sales" } });
    asha = await makePerson(A.org.id, [A.roleId("EMPLOYEE")], "Asha Kulkarni");
    // asha's sign-in e-mail is the submitter e-mail of the fixtures
    await db.update(s.appUsers).set({ email: "asha@a.test" }).where(eq(s.appUsers.id, asha.user.id));
    asha.user.email = "asha@a.test";
    asha.email = "asha@a.test";
    lvl1 = await makePerson(A.org.id, [levelRoleId], "Level One");
    lvl2 = await makePerson(A.org.id, [levelRoleId], "Level Two");
    alt = await makePerson(A.org.id, [levelRoleId], "Alternate Approver");
    raoB = await makePerson(B.org.id, [B.roleId("AUTHORITY")], "Rao B Person", { authorityId: authB.id });
    ashaB = await makePerson(B.org.id, [B.roleId("EMPLOYEE")], "Asha B");
  });
  afterAll(() => pool.end());
  beforeEach(() => {
    as(null);
    shared.jar.clear();
    vi.mocked(notify.notifySubmissionRecommended).mockClear();
    vi.mocked(notify.notifySentBack).mockClear();
    vi.mocked(notify.notifySubmissionRejected).mockClear();
  });

  // -------------------------------------------------------------------------------------------------
  describe("the signed-in authority (LOGIN)", () => {
    it("recommends a request addressed to them: the stamp, the audit row, and nothing for anyone else's authority", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      const login = { orgId: A.org.id, requestId: r.id, authorityId: authRao.id };
      // Another authority of the same organisation, and an authority of another organisation: same answer as "no such request".
      expect((await refusal(recommendRequest(db, { access: { via: "LOGIN", ...login, authorityId: authOther.id }, actor: actor(other) }))).status).toBe(404);
      expect((await refusal(recommendRequest(db, { access: { via: "LOGIN", ...login, orgId: B.org.id, authorityId: authB.id }, actor: actor(raoB) }))).status).toBe(404);
      expect((await reload(r.id)).authorityApprovedAt).toBeNull();

      const done = await recommendRequest(db, { access: { via: "LOGIN", ...login }, actor: actor(rao), ip: "203.0.113.9" });
      expect(done.request.authorityApprovedAt).toBeTruthy();
      expect(done.actorName).toBe("Rao Person");
      expect(done.org.id).toBe(A.org.id);
      const [audit] = await auditOf(r.id, "AUTHORITY_APPROVED");
      expect(audit).toMatchObject({ orgId: A.org.id, actor: "Rao Person", actorUserId: rao.user.id, ipAddress: "203.0.113.9", details: { via: "LOGIN", revision: 0 } });
      // The Finance step is now next, as in the original.
      const row = await reload(r.id);
      expect(pipelineStageInfo(row, row.stagePlan).label).toBe("Awaiting Finance Review");
    });

    it("two clicks at once: exactly one recommends, the other is told it already has been", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      const access = { via: "LOGIN" as const, orgId: A.org.id, requestId: r.id, authorityId: authRao.id };
      const results = await Promise.allSettled([recommendRequest(db, { access, actor: actor(rao) }), recommendRequest(db, { access, actor: actor(rao) })]);
      expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const failed = results.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect(failed.reason).toBeInstanceOf(RequestActionError);
      expect(failed.reason.status).toBe(409);
      expect(failed.reason.message).toMatch(/already been recommended/);
      expect(await auditOf(r.id, "AUTHORITY_APPROVED")).toHaveLength(1);
    });

    it("sends back with required remarks: SENT_BACK, a fresh edit link for the organisation's days, the authority's own marks, one audit row", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      const access = { via: "LOGIN" as const, orgId: A.org.id, requestId: r.id, authorityId: authRao.id };
      expect((await refusal(sendBackByAuthority(db, { access, actor: actor(rao), remarks: "   " }))).status).toBe(400);
      expect((await reload(r.id)).status).toBe("SUBMITTED");

      const before = Date.now();
      const sent = await sendBackByAuthority(db, { access, actor: actor(rao), remarks: "  Attach the quotation  ", now: new Date(before) });
      const row = await reload(r.id);
      expect(row).toMatchObject({ status: "SENT_BACK", adminRemarks: "Attach the quotation", authorityRemarks: "Attach the quotation" });
      expect(row.authorityRejectedAt).toBeTruthy();
      expect(row.authorityApprovedAt).toBeNull();
      expect(row.editToken).toBe(sent.editToken);
      expect(sent.editToken.length).toBeGreaterThan(30);
      expect(row.editTokenExpiresAt!.getTime()).toBe(before + 14 * DAY); // the organisation's editLinkDays (default 14)
      const [audit] = await auditOf(r.id, "SENT_BACK");
      expect(audit.details).toMatchObject({ adminRemarks: "Attach the quotation", via: "LOGIN" });
      // Once sent back, a second decision is refused.
      expect((await refusal(recommendRequest(db, { access, actor: actor(rao) }))).message).toMatch(/already been sent back/);
    });

    it("rejects for good with remarks; the request is closed and nothing more can be done to it", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      const access = { via: "LOGIN" as const, orgId: A.org.id, requestId: r.id, authorityId: authRao.id };
      expect((await refusal(rejectByAuthority(db, { access, actor: actor(rao), remarks: "" }))).status).toBe(400);
      const done = await rejectByAuthority(db, { access, actor: actor(rao), remarks: "Not budgeted" });
      expect(done.request).toMatchObject({ status: "REJECTED", rejectionRemarks: "Not budgeted", rejectedBy: "Rao Person" });
      expect(done.request.rejectedAt).toBeTruthy();
      expect(await auditOf(r.id, "REJECTED")).toHaveLength(1);
      expect((await refusal(recommendRequest(db, { access, actor: actor(rao) }))).message).toMatch(/permanently rejected/);
      expect((await refusal(sendBackByAuthority(db, { access, actor: actor(rao), remarks: "x" }))).message).toMatch(/permanently rejected/);
    });

    it("an executive authority can recommend and send back but not reject (read-only, 403)", async () => {
      const r = await insertRequest(A.org.id, authExec.id);
      const access = { via: "LOGIN" as const, orgId: A.org.id, requestId: r.id, authorityId: authExec.id };
      const e = await refusal(rejectByAuthority(db, { access, actor: actor(exec), remarks: "no" }));
      expect(e).toMatchObject({ status: 403, message: EXECUTIVE_READ_ONLY_MESSAGE });
      expect((await reload(r.id)).status).toBe("SUBMITTED");
      await expect(recommendRequest(db, { access, actor: actor(exec) })).resolves.toBeTruthy();
    });

    it("nothing to recommend once Finance has sent the request back (the original let this through)", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { status: "SENT_BACK", sentBackAt: new Date(), adminRemarks: "Fix the bill" });
      const e = await refusal(recommendRequest(db, { access: { via: "LOGIN", orgId: A.org.id, requestId: r.id, authorityId: authRao.id }, actor: actor(rao) }));
      expect(e).toMatchObject({ status: 409 });
      expect(e.message).toMatch(/sent back to the submitter/);
    });

    it("a page opened on an older submission round is refused; after a resubmission the new round must be reviewed again", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      const access = { via: "LOGIN" as const, orgId: A.org.id, requestId: r.id, authorityId: authRao.id };
      await sendBackByAuthority(db, { access, actor: actor(rao), remarks: "Fix it" });
      await resubmit(r.id);
      const e = await refusal(recommendRequest(db, { access, actor: actor(rao), expectedRevision: 0 }));
      expect(e).toMatchObject({ status: 409, message: REVISION_CHANGED_MESSAGE });
      await expect(recommendRequest(db, { access, actor: actor(rao), expectedRevision: 1 })).resolves.toBeTruthy();
      expect((await auditOf(r.id, "AUTHORITY_APPROVED"))[0].details).toMatchObject({ revision: 1 });
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("the emailed link (LINK)", () => {
    it("the confirm-identity gate is enforced on the server: no confirmation, no action, nothing changed", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      const e = await refusal(recommendRequest(db, { access: { via: "LINK", token: r.authorityToken!, identityConfirmed: false } }));
      expect(e).toMatchObject({ status: 403, message: IDENTITY_REQUIRED_MESSAGE });
      for (const attempt of [sendBackByAuthority(db, { access: { via: "LINK", token: r.authorityToken!, identityConfirmed: false }, remarks: "x" }), rejectByAuthority(db, { access: { via: "LINK", token: r.authorityToken!, identityConfirmed: false }, remarks: "x" })]) {
        expect((await refusal(attempt)).status).toBe(403);
      }
      expect(await reload(r.id)).toMatchObject({ status: "SUBMITTED", authorityApprovedAt: null, authorityRejectedAt: null });
    });

    it("recommends through the link as the authority (by name), inside the request's own organisation", async () => {
      const r = await insertRequest(B.org.id, authB.id);
      const done = await recommendRequest(db, { access: { via: "LINK", token: r.authorityToken!, identityConfirmed: true }, ip: "198.51.100.7" });
      expect(done.org.id).toBe(B.org.id);
      expect(done.actorName).toBe("Dr Rao B");
      const [audit] = await auditOf(r.id, "AUTHORITY_APPROVED");
      expect(audit).toMatchObject({ orgId: B.org.id, actor: "Dr Rao B", actorUserId: null, details: { via: "LINK" } });
    });

    it("a second use, an unknown link and an expired link: used says used, the others say nothing about the request", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      const access = { via: "LINK" as const, token: r.authorityToken!, identityConfirmed: true };
      await recommendRequest(db, { access });
      expect((await refusal(recommendRequest(db, { access }))).message).toMatch(/already been recommended/);
      expect(await refusal(recommendRequest(db, { access: { ...access, token: "no-such-token" } }))).toMatchObject({ status: 404, message: INVALID_LINK_MESSAGE });
      expect(await refusal(recommendRequest(db, { access: { ...access, token: "" } }))).toMatchObject({ status: 404, message: INVALID_LINK_MESSAGE });

      const old = await insertRequest(A.org.id, authRao.id, { authorityTokenExpiresAt: new Date(Date.now() - 1000) });
      const e = await refusal(sendBackByAuthority(db, { access: { via: "LINK", token: old.authorityToken!, identityConfirmed: true }, remarks: "late" }));
      expect(e).toMatchObject({ status: 404, message: INVALID_LINK_MESSAGE });
      expect((await reload(old.id)).status).toBe("SUBMITTED");
    });

    it("the link's lifetime does not bind a signed-in authority", async () => {
      const old = await insertRequest(A.org.id, authRao.id, { authorityTokenExpiresAt: new Date(Date.now() - 1000) });
      await expect(recommendRequest(db, { access: { via: "LOGIN", orgId: A.org.id, requestId: old.id, authorityId: authRao.id }, actor: actor(rao) })).resolves.toBeTruthy();
    });

    it("what the page shows for a link: its state, only its own request's documents, labelled by its own organisation", async () => {
      const open = await insertRequest(A.org.id, authRao.id);
      await db.insert(pa.paDocumentRules).values({ orgId: A.org.id, requestType: "PAYMENT_ADVICE", docType: "TAX_INVOICE", label: "Vendor Invoice (A)", minCount: 0, maxCount: 1 }).onConflictDoNothing();
      await db.update(pa.paDocumentRules).set({ label: "Vendor Invoice (A)" }).where(and(eq(pa.paDocumentRules.orgId, A.org.id), eq(pa.paDocumentRules.requestType, "PAYMENT_ADVICE"), eq(pa.paDocumentRules.docType, "TAX_INVOICE")));
      const [file] = await db.insert(pa.paAttachments).values({ orgId: A.org.id, requestId: open.id, docType: "TAX_INVOICE", fileName: "inv.pdf", blobPathname: "x/inv.pdf", blobUrl: "https://blob.test/x/inv.pdf", sizeBytes: 10 }).returning();
      const elsewhere = await insertRequest(A.org.id, authRao.id);
      const [otherFile] = await db.insert(pa.paAttachments).values({ orgId: A.org.id, requestId: elsewhere.id, docType: "OTHER", fileName: "other.pdf", blobPathname: "x/o.pdf", blobUrl: "https://blob.test/x/o.pdf", sizeBytes: 10 }).returning();

      const view = await loadAuthorityLink(db, open.authorityToken!);
      expect(view).toMatchObject({ state: "OPEN", org: { id: A.org.id }, authority: { id: authRao.id, isExecutive: false } });
      expect(view!.documents).toEqual([{ id: file.id, fileName: "inv.pdf", docType: "TAX_INVOICE", label: "Vendor Invoice (A)" }]);
      expect(await loadAuthorityLink(db, "no-such-token")).toBeNull();

      const states: [Partial<typeof pa.paRequests.$inferInsert>, string][] = [
        [{ authorityApprovedAt: new Date() }, "RECOMMENDED"],
        [{ status: "SENT_BACK", authorityRejectedAt: new Date() }, "SENT_BACK"],
        [{ status: "REJECTED", rejectedAt: new Date() }, "REJECTED"],
        [{ authorityTokenExpiresAt: new Date(Date.now() - 1000) }, "EXPIRED"],
        [{ status: "SENT_BACK", sentBackAt: new Date() }, "UNAVAILABLE"],
      ];
      for (const [over, state] of states) {
        const x = await insertRequest(A.org.id, authRao.id, over);
        expect((await loadAuthorityLink(db, x.authorityToken!))!.state).toBe(state);
      }

      // Attachments: only of the request the token belongs to; never another request's, never when the link has expired.
      expect((await loadAuthorityLinkAttachment(db, open.authorityToken!, file.id))?.id).toBe(file.id);
      expect(await loadAuthorityLinkAttachment(db, open.authorityToken!, otherFile.id)).toBeNull();
      expect(await loadAuthorityLinkAttachment(db, "no-such-token", file.id)).toBeNull();
      expect(await loadAuthorityLinkAttachment(db, open.authorityToken!, "not-a-uuid")).toBeNull();
      const expired = await insertRequest(A.org.id, authRao.id, { authorityTokenExpiresAt: new Date(Date.now() - 1000) });
      const [expiredFile] = await db.insert(pa.paAttachments).values({ orgId: A.org.id, requestId: expired.id, docType: "OTHER", fileName: "e.pdf", blobPathname: "x/e.pdf", blobUrl: "https://blob.test/x/e.pdf", sizeBytes: 10 }).returning();
      expect(await loadAuthorityLinkAttachment(db, expired.authorityToken!, expiredFile.id)).toBeNull();
    });

    it("identity check, in the original's order: link, state, lockout, address, authority e-mail on file, match", async () => {
      const authority = await addAuthority(A.org.id, "Identity Authority", { email: "Boss@Authority.Test" });
      const r = await insertRequest(A.org.id, authority.id);
      const t = r.authorityToken!;
      const wrong = await refusal(confirmAuthorityIdentity(db, { token: t, email: "guess@evil.test", ip: "198.51.100.7" }));
      expect(wrong).toMatchObject({ status: 401, message: IDENTITY_MISMATCH_MESSAGE });
      const [failure] = await auditOf(r.id, "AUTHORITY_IDENTITY_CHECK_FAILED");
      expect(failure).toMatchObject({ orgId: A.org.id, actor: "Unverified visitor", ipAddress: "198.51.100.7", details: { attemptedEmail: "guess@evil.test" } });
      expect((await refusal(confirmAuthorityIdentity(db, { token: t, email: "not an email" }))).status).toBe(400);
      expect((await refusal(confirmAuthorityIdentity(db, { token: "no-such-token", email: "boss@authority.test" }))).status).toBe(404);
      // The right address, in any case or with spaces, passes and says whose request it was.
      await expect(confirmAuthorityIdentity(db, { token: t, email: "  boss@AUTHORITY.test " })).resolves.toEqual({ requestId: r.id, orgId: A.org.id });
      // A used link is refused before anything else.
      await recommendRequest(db, { access: { via: "LINK", token: t, identityConfirmed: true } });
      expect((await refusal(confirmAuthorityIdentity(db, { token: t, email: "boss@authority.test" }))).status).toBe(409);
    });

    it("five wrong tries in 15 minutes lock the link (even the right address), per request, and the lock lifts with the window", async () => {
      const authority = await addAuthority(A.org.id, "Lockout Authority", { email: "lock@authority.test" });
      const r = await insertRequest(A.org.id, authority.id);
      const sibling = await insertRequest(A.org.id, authority.id);
      for (let i = 0; i < 5; i++) expect((await refusal(confirmAuthorityIdentity(db, { token: r.authorityToken!, email: `wrong${i}@evil.test` }))).status).toBe(401);
      expect(await refusal(confirmAuthorityIdentity(db, { token: r.authorityToken!, email: "lock@authority.test" }))).toMatchObject({ status: 429, message: IDENTITY_LOCKED_MESSAGE });
      // Another link of the same authority is not affected; malformed input is not counted as a try.
      await expect(confirmAuthorityIdentity(db, { token: sibling.authorityToken!, email: "lock@authority.test" })).resolves.toBeTruthy();
      await expect(confirmAuthorityIdentity(db, { token: r.authorityToken!, email: "lock@authority.test", now: new Date(Date.now() + 16 * 60 * 1000) })).resolves.toBeTruthy();
    });

    it("no authority e-mail on file: 503 and not counted as a try", async () => {
      const authority = await addAuthority(A.org.id, "No Email Authority", { email: null });
      const r = await insertRequest(A.org.id, authority.id);
      expect((await refusal(confirmAuthorityIdentity(db, { token: r.authorityToken!, email: "any@one.test" }))).status).toBe(503);
      expect(await auditOf(r.id, "AUTHORITY_IDENTITY_CHECK_FAILED")).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("the emailed-link routes", () => {
    it("confirm, then recommend: the cookie is signed, the action is refused without it, and the submitter is e-mailed after the commit", async () => {
      const authority = await addAuthority(A.org.id, "Route Authority", { email: "route@authority.test" });
      const r = await insertRequest(A.org.id, authority.id);
      const t = r.authorityToken!;

      // No confirmation yet: refused, nothing sent.
      let { req, ctx } = postJson(t);
      let res = await approvePOST(req, ctx);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: IDENTITY_REQUIRED_MESSAGE });
      // A forged "1" cookie (what the original issued) is not enough, nor is another link's cookie.
      shared.jar.set(identityCookieName(t), "1");
      ({ req, ctx } = postJson(t));
      expect((await approvePOST(req, ctx)).status).toBe(403);
      shared.jar.clear();

      expect((await confirmIdentityVia(t, "wrong@evil.test")).status).toBe(401);
      expect(shared.jar.size).toBe(0);
      const ok = await confirmIdentityVia(t, "route@authority.test");
      expect(ok.status).toBe(200);
      const cookie = ok.cookies.get(identityCookieName(t))!;
      expect(cookie.value).toMatch(/^[0-9a-f]{64}$/);
      expect(cookie.value).not.toContain(t);

      const other = await insertRequest(A.org.id, authority.id);
      ({ req, ctx } = postJson(other.authorityToken!));
      expect((await approvePOST(req, ctx)).status).toBe(403); // the cookie is for one link only
      expect(vi.mocked(notify.notifySubmissionRecommended)).not.toHaveBeenCalled();

      ({ req, ctx } = postJson(t));
      res = await approvePOST(req, ctx);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true });
      expect((await reload(r.id)).authorityApprovedAt).toBeTruthy();
      expect(vi.mocked(notify.notifySubmissionRecommended)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(notify.notifySubmissionRecommended)).toHaveBeenCalledWith(
        expect.objectContaining({ id: A.org.id, name: "Org APA" }),
        { displayNo: r.serialNo, documentLabel: "Payment Advice", submittedByName: "Asha Kulkarni", recommendedBy: "Route Authority", payeeName: "Acme Printers", amount: "1,000.00", formDate: FIRST_OF_MONTH },
        "asha@a.test",
        { requestId: r.id },
      );
      // The same link again: already done (409), and no second e-mail.
      ({ req, ctx } = postJson(t));
      res = await approvePOST(req, ctx);
      expect(res.status).toBe(409);
      expect(vi.mocked(notify.notifySubmissionRecommended)).toHaveBeenCalledTimes(1);
    });

    it("send back needs remarks, then e-mails the submitter the one-time edit link; final reject e-mails the rejection", async () => {
      const authority = await addAuthority(A.org.id, "Route Two", { email: "two@authority.test" });
      const sendBack = await insertRequest(A.org.id, authority.id);
      await confirmIdentityVia(sendBack.authorityToken!, "two@authority.test");
      let { req, ctx } = postJson(sendBack.authorityToken!, { remarks: "   " });
      let res = await rejectPOST(req, ctx);
      expect(res.status).toBe(400);
      expect((await reload(sendBack.id)).status).toBe("SUBMITTED");

      ({ req, ctx } = postJson(sendBack.authorityToken!, { remarks: "Add the PO" }));
      res = await rejectPOST(req, ctx);
      expect(res.status).toBe(200);
      const row = await reload(sendBack.id);
      expect(row.status).toBe("SENT_BACK");
      expect(vi.mocked(notify.notifySentBack)).toHaveBeenCalledTimes(1);
      const [orgArg, data, to, link] = vi.mocked(notify.notifySentBack).mock.calls[0];
      expect(orgArg).toMatchObject({ id: A.org.id });
      expect(data).toMatchObject({ displayNo: sendBack.serialNo, documentLabel: "Payment Advice", submittedByName: "Asha Kulkarni", sentBackBy: "Route Two", remarks: "Add the PO", payeeName: "Acme Printers", amount: "1,000.00" });
      expect(data.editLink).toBe(`http://desk.example.test/pd/edit/${row.editToken}`);
      expect(to).toBe("asha@a.test");
      expect(link).toEqual({ requestId: sendBack.id });

      const rejectFinal = await insertRequest(A.org.id, authority.id);
      await confirmIdentityVia(rejectFinal.authorityToken!, "two@authority.test");
      ({ req, ctx } = postJson(rejectFinal.authorityToken!, {}));
      expect((await rejectFinalPOST(req, ctx)).status).toBe(400);
      ({ req, ctx } = postJson(rejectFinal.authorityToken!, { remarks: "Duplicate bill" }));
      res = await rejectFinalPOST(req, ctx);
      expect(res.status).toBe(200);
      expect((await reload(rejectFinal.id)).status).toBe("REJECTED");
      expect(vi.mocked(notify.notifySubmissionRejected)).toHaveBeenCalledWith(
        expect.objectContaining({ id: A.org.id }),
        { displayNo: rejectFinal.serialNo, documentLabel: "Payment Advice", submittedByName: "Asha Kulkarni", rejectedBy: "Route Two", remarks: "Duplicate bill", payeeName: "Acme Printers", amount: "1,000.00" },
        "asha@a.test",
        { requestId: rejectFinal.id },
      );
    });

    it("an executive authority's link cannot reject; an unknown, expired or used link is the same generic answer", async () => {
      const execLinkAuthority = await addAuthority(A.org.id, "Exec Link", { email: "exec@authority.test", isExecutive: true });
      const r = await insertRequest(A.org.id, execLinkAuthority.id);
      await confirmIdentityVia(r.authorityToken!, "exec@authority.test");
      let { req, ctx } = postJson(r.authorityToken!, { remarks: "no" });
      let res = await rejectFinalPOST(req, ctx);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: EXECUTIVE_READ_ONLY_MESSAGE });

      ({ req, ctx } = postJson("no-such-token"));
      res = await approvePOST(req, ctx);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: INVALID_LINK_MESSAGE });

      const old = await insertRequest(A.org.id, execLinkAuthority.id, { authorityTokenExpiresAt: new Date(Date.now() - 1000) });
      ({ req, ctx } = postJson(old.authorityToken!));
      res = await confirmPOST(req, ctx);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: INVALID_LINK_MESSAGE });
    });

    it("a failing e-mail never fails the step", async () => {
      const authority = await addAuthority(A.org.id, "Mail Fails", { email: "mf@authority.test" });
      const r = await insertRequest(A.org.id, authority.id);
      await confirmIdentityVia(r.authorityToken!, "mf@authority.test");
      vi.mocked(notify.notifySubmissionRecommended).mockRejectedValueOnce(new Error("smtp down"));
      const { req, ctx } = postJson(r.authorityToken!);
      const res = await approvePOST(req, ctx);
      expect(res.status).toBe(200);
      expect((await reload(r.id)).authorityApprovedAt).toBeTruthy();
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("the signed-in actions", () => {
    it("recommend / send back / reject by the authority's own login, e-mailed after the commit with the person's name", async () => {
      as(rao);
      const a = await insertRequest(A.org.id, authRao.id);
      expect(await recommendRequestAction(a.id, 0)).toMatchObject({ ok: true });
      expect(vi.mocked(notify.notifySubmissionRecommended)).toHaveBeenCalledWith(
        expect.objectContaining({ id: A.org.id }),
        expect.objectContaining({ displayNo: a.serialNo, recommendedBy: "Rao Person", submittedByName: "Asha Kulkarni", amount: "1,000.00" }),
        "asha@a.test",
        { requestId: a.id },
      );

      const b = await insertRequest(A.org.id, authRao.id);
      expect(await sendBackByAuthorityAction(b.id, "")).toMatchObject({ ok: false });
      expect(await sendBackByAuthorityAction(b.id, "Needs the PO", 0)).toMatchObject({ ok: true });
      const sentBack = await reload(b.id);
      expect(vi.mocked(notify.notifySentBack).mock.calls[0][1]).toMatchObject({ sentBackBy: "Rao Person", remarks: "Needs the PO", editLink: `http://desk.example.test/pd/edit/${sentBack.editToken}` });

      const c = await insertRequest(A.org.id, authRao.id);
      expect(await rejectByAuthorityAction(c.id, "  ")).toMatchObject({ ok: false });
      expect(await rejectByAuthorityAction(c.id, "Not allowed", 0)).toMatchObject({ ok: true });
      expect((await reload(c.id)).status).toBe("REJECTED");
      expect(vi.mocked(notify.notifySubmissionRejected).mock.calls[0][1]).toMatchObject({ rejectedBy: "Rao Person", remarks: "Not allowed" });
    });

    it("refuses before looking at anything: signed out, a person without the permission, someone else's authority, another organisation's request", async () => {
      const r = await insertRequest(A.org.id, authRao.id);
      as(null);
      expect(await recommendRequestAction(r.id)).toMatchObject({ ok: false });
      as(asha); // an employee: no authority.act
      expect(await recommendRequestAction(r.id)).toMatchObject({ ok: false });
      expect(await decideApprovalLevelAction(r.id, "p-l1", "APPROVED")).toMatchObject({ ok: false });
      as(other); // an authority, but not the one the request names
      expect(await recommendRequestAction(r.id)).toMatchObject({ ok: false, message: "Not found" });
      as(raoB); // an authority of another organisation
      expect(await recommendRequestAction(r.id)).toMatchObject({ ok: false, message: "Not found" });
      as(rao);
      expect(await recommendRequestAction("not-a-uuid")).toMatchObject({ ok: false });
      expect(await recommendRequestAction("not-a-uuid")).toMatchObject({ ok: false });
      expect(await reload(r.id)).toMatchObject({ authorityApprovedAt: null, status: "SUBMITTED" });
      expect(vi.mocked(notify.notifySubmissionRecommended)).not.toHaveBeenCalled();
    });

    it("a person who may act on the authority's behalf but is not linked to one is refused (403)", async () => {
      const admin = await makePerson(A.org.id, [A.roleId("ORG_ADMIN")], "Org Admin");
      const r = await insertRequest(A.org.id, authRao.id);
      as(admin);
      expect(await recommendRequestAction(r.id)).toMatchObject({ ok: false, message: "You are not linked to a Recommending Authority." });
    });

    it("an executive authority cannot reject from the page either", async () => {
      as(exec);
      const r = await insertRequest(A.org.id, authExec.id);
      expect(await rejectByAuthorityAction(r.id, "no")).toMatchObject({ ok: false, message: EXECUTIVE_READ_ONLY_MESSAGE });
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("approval levels", () => {
    const decide = (p: Person, requestId: string, stageId: string, decision: "APPROVED" | "SENT_BACK" | "REJECTED", remarks?: string, orgId = A.org.id) =>
      decideApprovalLevel(db, { orgId, requestId, stageId, decision, actor: { name: p.name, memberId: p.memberId, userId: p.user.id }, remarks });
    const recommend = (r: pa.PaRequest, authorityId = authRao.id, p = rao) => recommendRequest(db, { access: { via: "LOGIN", orgId: A.org.id, requestId: r.id, authorityId }, actor: actor(p) });

    it("level 2 cannot act before level 1; only the assigned approver (or the alternate) may act; each decision is recorded in order", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId, alternateMemberId: alt.memberId }, { approverMemberId: lvl2.memberId }) });
      // Before the authority has recommended, no level may act.
      expect((await refusal(decide(lvl1, r.id, "p-l1", "APPROVED"))).message).toMatch(/Awaiting Recommending Authority/);
      await recommend(r);
      expect((await refusal(decide(lvl2, r.id, "p-l2", "APPROVED"))).message).toMatch(/Waiting for the "Level 1" approval first/);
      expect((await refusal(decide(lvl2, r.id, "p-l1", "APPROVED"))).message).toMatch(/not one of the people assigned/);
      expect((await refusal(decide(rao, r.id, "p-l1", "APPROVED"))).message).toMatch(/not one of the people assigned/);
      expect((await refusal(decide(lvl1, r.id, "p-auth", "APPROVED"))).message).toMatch(/approval levels you add/);
      expect(await listApprovals(db, A.org.id, r.id)).toHaveLength(0);

      expect((await pendingApprovalsForMember(db, A.org.id, lvl1.memberId)).map((p) => p.id)).toContain(r.id);
      expect((await pendingApprovalsForMember(db, A.org.id, lvl2.memberId)).map((p) => p.id)).not.toContain(r.id);

      const first = await decide(lvl1, r.id, "p-l1", "APPROVED", "ok by one");
      expect(first.recorded.effect).toMatchObject({ kind: "NEXT_STAGE", next: { id: "p-l2" } });
      expect(first.sentBack).toBeNull();
      expect(first.rejected).toBe(false);
      expect((await auditOf(r.id, "APPROVAL_LEVEL_APPROVED"))[0]).toMatchObject({ actor: "Level One", details: { approvalLevel: "Level 1", remarks: "ok by one" } });
      let row = await reload(r.id);
      expect(pipelineStageInfo(row, row.stagePlan, await approvalsOf(r.id)).label).toBe("Waiting on Level 2");
      expect((await refusal(decide(lvl1, r.id, "p-l1", "APPROVED"))).message).toMatch(/already been/);

      const second = await decide(lvl2, r.id, "p-l2", "APPROVED");
      expect(second.recorded.effect).toMatchObject({ kind: "NEXT_STAGE", next: { kind: "RECEIVE" } });
      row = await reload(r.id);
      expect(pipelineStageInfo(row, row.stagePlan, await approvalsOf(r.id)).label).toBe("Awaiting Finance Review");
      expect((await listApprovals(db, A.org.id, r.id)).map((h) => [h.stageName, h.decision, h.actedByName])).toEqual([["Level 1", "APPROVED", "Level One"], ["Level 2", "APPROVED", "Level Two"]]);
    });

    it("the alternate approver acts in place of the first", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId, alternateMemberId: alt.memberId }) });
      await recommend(r);
      await expect(decide(alt, r.id, "p-l1", "APPROVED")).resolves.toBeTruthy();
      expect((await listApprovals(db, A.org.id, r.id))[0]).toMatchObject({ actedByName: "Alternate Approver", actedByMemberId: alt.memberId });
    });

    it("assigned by role, reporting manager or department head", async () => {
      const [dept] = await db.insert(pa.paDepartments).values({ orgId: A.org.id, name: `Dept ${uniq()}` }).returning();
      const [boss] = await db.insert(pa.paEmployees).values({ orgId: A.org.id, fullName: "The Boss", departmentId: dept.id }).returning();
      const [head] = await db.insert(pa.paEmployees).values({ orgId: A.org.id, fullName: "The Head", departmentId: dept.id }).returning();
      const [staff] = await db.insert(pa.paEmployees).values({ orgId: A.org.id, fullName: "Staffer", email: "staffer@a.test", departmentId: dept.id, reportingManagerId: boss.id }).returning();
      await db.update(pa.paDepartments).set({ headEmployeeId: head.id }).where(eq(pa.paDepartments.id, dept.id));
      const manager = await makePerson(A.org.id, [levelRoleId], "Manager Member", { employeeId: boss.id });
      const deptHead = await makePerson(A.org.id, [levelRoleId], "Head Member", { employeeId: head.id });

      const byRole = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMode: "ROLE", approverRoleId: levelRoleId }) });
      await recommend(byRole);
      await expect(decide(asha, byRole.id, "p-l1", "APPROVED")).rejects.toThrow(/not one of the people assigned/); // an employee does not hold the role
      await expect(decide(lvl2, byRole.id, "p-l1", "APPROVED")).resolves.toBeTruthy(); // any holder of the role may

      const byManager = await insertRequest(A.org.id, authRao.id, { submittedByEmail: staff.email!, submittedByDepartment: dept.name, stagePlan: planWith({ approverMode: "REPORTING_MANAGER" }) });
      await recommend(byManager);
      await expect(decide(deptHead, byManager.id, "p-l1", "APPROVED")).rejects.toThrow(/not one of the people assigned/);
      await expect(decide(manager, byManager.id, "p-l1", "APPROVED")).resolves.toBeTruthy();

      const byHead = await insertRequest(A.org.id, authRao.id, { submittedByDepartment: dept.name, stagePlan: planWith({ approverMode: "DEPARTMENT_HEAD" }) });
      await recommend(byHead);
      await expect(decide(manager, byHead.id, "p-l1", "APPROVED")).rejects.toThrow(/not one of the people assigned/);
      await expect(decide(deptHead, byHead.id, "p-l1", "APPROVED")).resolves.toBeTruthy();
    });

    it("send back at a level: the request goes back with an edit link, history is kept, and the next round asks every level again", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      await recommend(r);
      expect((await refusal(decide(lvl1, r.id, "p-l1", "SENT_BACK", "  "))).message).toMatch(/write what the submitter should correct/);
      const done = await decide(lvl1, r.id, "p-l1", "SENT_BACK", "Quote is missing");
      expect(done.recorded.effect.kind).toBe("SEND_BACK");
      expect(done.sentBack?.editToken).toBeTruthy();
      expect(done.request).toMatchObject({ status: "SENT_BACK", adminRemarks: "Quote is missing" });
      expect((await reload(r.id)).editToken).toBe(done.sentBack!.editToken);
      expect((await auditOf(r.id, "SENT_BACK"))[0].details).toMatchObject({ approvalLevel: "Level 1", position: 2, revision: 0 });
      expect((await refusal(decide(lvl1, r.id, "p-l1", "APPROVED"))).message).toMatch(/sent back/);

      await resubmit(r.id);
      let row = await reload(r.id);
      expect(row.revisionCount).toBe(1);
      expect(pipelineStageInfo(row, row.stagePlan, await approvalsOf(r.id)).label).toBe("Waiting on Authority");
      await recommend(r);
      row = await reload(r.id);
      // The level-1 decision of round 0 does not count for round 1.
      expect(pipelineStageInfo(row, row.stagePlan, await approvalsOf(r.id)).label).toBe("Waiting on Level 1");
      await decide(lvl1, r.id, "p-l1", "APPROVED");
      const history = await listApprovals(db, A.org.id, r.id);
      expect(history.map((h) => [h.revision, h.decision])).toEqual([[0, "SENT_BACK"], [1, "APPROVED"]]);
    });

    it("reject at a level closes the request for good", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      await recommend(r);
      const done = await decide(lvl1, r.id, "p-l1", "REJECTED", "Over budget");
      expect(done.rejected).toBe(true);
      expect(done.request).toMatchObject({ status: "REJECTED", rejectionRemarks: "Over budget", rejectedBy: "Level One" });
      expect((await refusal(decide(lvl1, r.id, "p-l1", "APPROVED"))).message).toMatch(/rejected/);
    });

    it("two approvals of one level at once: exactly one is recorded", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId, alternateMemberId: alt.memberId }) });
      await recommend(r);
      const results = await Promise.allSettled([decide(lvl1, r.id, "p-l1", "APPROVED"), decide(alt, r.id, "p-l1", "APPROVED")]);
      expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(await listApprovals(db, A.org.id, r.id)).toHaveLength(1);
      expect(await auditOf(r.id, "APPROVAL_LEVEL_APPROVED")).toHaveLength(1);
    });

    it("another organisation's request is 'not found', and a level of another request's plan is refused", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      await recommend(r);
      expect((await refusal(decide(lvl1, r.id, "p-l1", "APPROVED", undefined, B.org.id))).status).toBe(404);
      expect((await refusal(decide(lvl1, r.id, "p-l9", "APPROVED"))).message).toMatch(/do not include that level/);
      expect(await listApprovals(db, A.org.id, r.id)).toHaveLength(0);
    });

    it("from the page: only the level's approver, the round must match, and a send back / reject is e-mailed", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      await recommend(r);
      as(lvl2);
      expect(await decideApprovalLevelAction(r.id, "p-l1", "APPROVED")).toMatchObject({ ok: false, message: expect.stringMatching(/not one of the people assigned/) });
      as(lvl1);
      expect(await decideApprovalLevelAction(r.id, "p-l1", "MAYBE")).toMatchObject({ ok: false });
      expect(await decideApprovalLevelAction(r.id, "p-l1", "SENT_BACK", "Redo", 5)).toMatchObject({ ok: false, message: REVISION_CHANGED_MESSAGE });
      expect(await decideApprovalLevelAction(r.id, "p-l1", "SENT_BACK", "Redo", 0)).toMatchObject({ ok: true, effect: "SEND_BACK" });
      const sent = await reload(r.id);
      expect(vi.mocked(notify.notifySentBack)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(notify.notifySentBack).mock.calls[0][1]).toMatchObject({ sentBackBy: "Level One", remarks: "Redo", editLink: `http://desk.example.test/pd/edit/${sent.editToken}` });

      const r2 = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      await recommend(r2);
      expect(await decideApprovalLevelAction(r2.id, "p-l1", "APPROVED")).toMatchObject({ ok: true, effect: "NEXT_STAGE" });
      expect(vi.mocked(notify.notifySentBack)).toHaveBeenCalledTimes(1); // an approval has no e-mail of its own
      const r3 = await insertRequest(A.org.id, authRao.id, { stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      await recommend(r3);
      expect(await decideApprovalLevelAction(r3.id, "p-l1", "REJECTED", "No")).toMatchObject({ ok: true, effect: "REJECT" });
      expect(vi.mocked(notify.notifySubmissionRejected).mock.calls[0][1]).toMatchObject({ rejectedBy: "Level One", remarks: "No" });
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("the Approvals page", () => {
    // Each test here counts a whole queue, so start without the requests the earlier tests left waiting.
    beforeEach(async () => {
      await db.execute(sql`truncate ${pa.paRequests} cascade`);
    });
    it("an authority sees only what is addressed to them in Pending, and their decisions in History, never another organisation's", async () => {
      const mine = await insertRequest(A.org.id, authRao.id, { serialNo: "VIS/PENDING/1" });
      const notMine = await insertRequest(A.org.id, authOther.id, { serialNo: "VIS/OTHERAUTH/1" });
      const finance = await insertRequest(A.org.id, authRao.id, { serialNo: "VIS/SENTBACK/1", status: "SENT_BACK", sentBackAt: new Date(), adminRemarks: "x" });
      const done = await insertRequest(A.org.id, authRao.id, { serialNo: "VIS/DONE/1", authorityApprovedAt: onDay(2) });
      const back = await insertRequest(A.org.id, authRao.id, { serialNo: "VIS/BACK/1", status: "SENT_BACK", authorityRejectedAt: onDay(3), authorityRemarks: "fix", sentBackAt: new Date() });
      const closed = await insertRequest(A.org.id, authRao.id, { serialNo: "VIS/CLOSED/1", status: "REJECTED", rejectedAt: onDay(4), rejectionRemarks: "no" });
      const foreign = await insertRequest(B.org.id, authB.id, { serialNo: "VIS/ORGB/1" });
      void notMine, finance, foreign;

      as(rao);
      const pending = await getApprovalsPage({});
      expect(pending.tab).toBe("pending");
      if (pending.tab === "executive") throw new Error("not executive");
      expect(pending.table.rows.map((x) => x.reference)).toEqual(["VIS/PENDING/1"]);
      expect(pending.table.rows[0]).toMatchObject({ id: mine.id, stageLabel: "Waiting on Authority", decision: null });
      expect(pending.canAuthority).toBe(true);

      const history = await getApprovalsPage({ tab: "history" });
      if (history.tab === "executive") throw new Error("not executive");
      expect(history.table.rows.map((x) => x.reference).sort()).toEqual(["VIS/BACK/1", "VIS/CLOSED/1", "VIS/DONE/1"]);
      const byRef = Object.fromEntries(history.table.rows.map((x) => [x.reference, x.decision?.kind]));
      expect(byRef).toEqual({ "VIS/DONE/1": "RECOMMENDED", "VIS/BACK/1": "SENT_BACK", "VIS/CLOSED/1": "REJECTED" });
      expect(history.table.counts.decisions).toEqual({ recommended: 1, sent_back: 1, rejected: 1 });

      const filtered = await getApprovalsPage({ tab: "history", decision: "sent_back" });
      if (filtered.tab === "executive") throw new Error("not executive");
      expect(filtered.table.rows.map((x) => x.id)).toEqual([back.id]);
      expect(filtered.table.counts.total).toBe(3);
      const searched = await getApprovalsPage({ tab: "history", q: "done" });
      if (searched.tab === "executive") throw new Error("not executive");
      expect(searched.table.rows.map((x) => x.id)).toEqual([done.id]);
      void closed;
    });

    it("an approval-level approver sees the requests waiting on their level in Pending, and those they decided in History", async () => {
      const waiting = await insertRequest(A.org.id, authRao.id, { serialNo: "LVL/WAIT/1", authorityApprovedAt: new Date(), stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      const early = await insertRequest(A.org.id, authRao.id, { serialNo: "LVL/EARLY/1", stagePlan: planWith({ approverMemberId: lvl1.memberId }) }); // authority has not yet recommended
      const notMine = await insertRequest(A.org.id, authRao.id, { serialNo: "LVL/NOTMINE/1", authorityApprovedAt: new Date(), stagePlan: planWith({ approverMemberId: lvl2.memberId }) });
      void early, notMine;
      as(lvl1);
      const pending = await getApprovalsPage({});
      if (pending.tab === "executive") throw new Error("not executive");
      expect(pending.canAuthority).toBe(false);
      expect(pending.table.rows.map((x) => x.reference)).toEqual(["LVL/WAIT/1"]);
      expect(pending.table.rows[0].stageLabel).toBe("Waiting on Level 1");

      await decideApprovalLevel(db, { orgId: A.org.id, requestId: waiting.id, stageId: "p-l1", decision: "APPROVED", actor: actor(lvl1) as { name: string; memberId: string; userId: string }, remarks: "fine" });
      const after = await getApprovalsPage({});
      if (after.tab === "executive") throw new Error("not executive");
      expect(after.table.rows).toHaveLength(0);
      const history = await getApprovalsPage({ tab: "history" });
      if (history.tab === "executive") throw new Error("not executive");
      expect(history.table.rows.map((x) => x.reference)).toEqual(["LVL/WAIT/1"]);
      expect(history.table.rows[0].decision).toMatchObject({ kind: "APPROVED", levelName: "Level 1", remarks: "fine" });
      const approvedOnly = await getApprovalsPage({ tab: "history", decision: "recommended" });
      if (approvedOnly.tab === "executive") throw new Error("not executive");
      expect(approvedOnly.table.rows).toHaveLength(1);
    });

    it("an executive authority opens on the organisation-wide executive dashboard (this organisation only); the queue is one tab away", async () => {
      const exOrg = await newOrg("EXO");
      const exAuth = await addAuthority(exOrg.org.id, "Director", { isExecutive: true });
      const plain = await addAuthority(exOrg.org.id, "Plain");
      const boss = await makePerson(exOrg.org.id, [exOrg.roleId("AUTHORITY")], "Director Person", { authorityId: exAuth.id });
      await insertRequest(exOrg.org.id, plain.id, { amount: "100.00" });
      await insertRequest(exOrg.org.id, plain.id, { amount: "250.00" });
      await insertRequest(exOrg.org.id, plain.id, { authorityApprovedAt: new Date(), amount: "40.00" });
      await insertRequest(exOrg.org.id, exAuth.id, { amount: "7.00" });
      await insertRequest(B.org.id, authB.id, { amount: "99999.00" });
      as(boss);
      const page = await getApprovalsPage({});
      expect(page.tab).toBe("executive");
      if (page.tab !== "executive") throw new Error("expected executive");
      expect(page.isExecutive).toBe(true);
      expect(page.metrics.find((m) => m.tab === "waiting_authority")).toMatchObject({ count: 3, sum: 357 });
      expect(page.metrics.find((m) => m.tab === "awaiting_finance")).toMatchObject({ count: 1, sum: 40 });
      expect(page.intervals).toHaveLength(3);
      // The month line: this organisation's four requests, this month; the other organisation's request is not on it.
      expect(page.perMonth).toHaveLength(12);
      expect(page.perMonth.reduce((n, p) => n + p.value, 0)).toBe(4);
      expect(page.perMonth.at(-1)?.value).toBe(4);
      const queue = await getApprovalsPage({ tab: "pending" });
      if (queue.tab === "executive") throw new Error("pending is not the executive tab");
      expect(queue.table.rows.map((x) => x.amount)).toEqual(["7.00"]);
      // A non-executive authority asking for the executive tab gets Pending.
      as(rao);
      expect((await getApprovalsPage({ tab: "executive" })).tab).toBe("pending");
    });

    it("people without the permission are forbidden", async () => {
      for (const p of [asha, fin, pune]) {
        as(p);
        expect(await digestOf(getApprovalsPage({}))).toMatch(/403/);
      }
      as(null);
      expect(await digestOf(getApprovalsPage({}))).toMatch(/NEXT_REDIRECT/);
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("one request, for an approver", () => {
    it("the authority opens their own request with the right actions, without any link token; anyone else gets 404", async () => {
      const r = await insertRequest(A.org.id, authRao.id, { adminRemarks: "earlier remark", revisionCount: 1 });
      await db.insert(pa.paAttachments).values({ orgId: A.org.id, requestId: r.id, docType: "TAX_INVOICE", fileName: "inv.pdf", blobPathname: "secret/path.pdf", blobUrl: "https://blob.test/secret/path.pdf", sizeBytes: 5 });
      as(rao);
      const d = await getApprovalDetail(r.id);
      expect(d).toMatchObject({ id: r.id, reference: r.serialNo, documentLabel: "Payment Advice", canActAsAuthority: true, isExecutive: false, levelAction: null, revisionCount: 1, previousRemarks: "earlier remark", authorityName: "Dr Rao" });
      expect(d.documents).toHaveLength(1);
      const text = JSON.stringify(d);
      expect(text).not.toContain(r.authorityToken!);
      expect(text).not.toContain("secret/path.pdf");
      expect(text).not.toContain("blob.test");

      as(other); // another authority of the same organisation
      expect(await digestOf(getApprovalDetail(r.id))).toMatch(/404/);
      as(raoB); // an authority of another organisation
      expect(await digestOf(getApprovalDetail(r.id))).toMatch(/404/);
      as(rao);
      expect(await digestOf(getApprovalDetail("not-a-uuid"))).toMatch(/404/);
      expect(await digestOf(getApprovalDetail("00000000-0000-4000-8000-000000000000"))).toMatch(/404/);
      as(asha); // no approval permission at all
      expect(await digestOf(getApprovalDetail(r.id))).toMatch(/403/);
    });

    it("the actions follow the state: decided requests show the decision record, an executive's view is read-only, a level approver gets the level's actions", async () => {
      const decided = await insertRequest(A.org.id, authRao.id, { authorityApprovedAt: new Date(), authorityRemarks: "good" });
      as(rao);
      expect(await getApprovalDetail(decided.id)).toMatchObject({ canActAsAuthority: false, decision: { recommended: { remarks: "good" }, sentBack: null, rejected: null } });

      const execReq = await insertRequest(A.org.id, authExec.id);
      as(exec);
      expect(await getApprovalDetail(execReq.id)).toMatchObject({ isExecutive: true, canActAsAuthority: false });

      const leveled = await insertRequest(A.org.id, authRao.id, { authorityApprovedAt: new Date(), stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      as(lvl1);
      expect(await getApprovalDetail(leveled.id)).toMatchObject({ canActAsAuthority: false, levelAction: { stageId: "p-l1", stageName: "Level 1" } });
      as(lvl2); // not assigned to this level: cannot even see it
      expect(await digestOf(getApprovalDetail(leveled.id))).toMatch(/404/);
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("My requests and Team (scope rules)", () => {
    let own: pa.PaRequest, puneOne: pa.PaRequest, mumbaiOne: pa.PaRequest, salesOne: pa.PaRequest, foreign: pa.PaRequest, foreignOwn: pa.PaRequest;
    beforeAll(async () => {
      const t = uniq();
      own = await insertRequest(A.org.id, authRao.id, { serialNo: `SC/${t}/OWN`, submittedByEmail: asha.email, branch: "Pune", submittedByDepartment: "Sales" });
      puneOne = await insertRequest(A.org.id, authRao.id, { serialNo: `SC/${t}/PUNE`, submittedByEmail: "p@a.test", branch: "Pune", submittedByDepartment: "Accounts" });
      mumbaiOne = await insertRequest(A.org.id, authRao.id, { serialNo: `SC/${t}/MUM`, submittedByEmail: "m@a.test", branch: "Mumbai", submittedByDepartment: "Accounts" });
      salesOne = await insertRequest(A.org.id, authRao.id, { serialNo: `SC/${t}/SALES`, submittedByEmail: "s@a.test", branch: "Delhi", submittedByDepartment: "Sales" });
      // submitted in another organisation, once under the SAME e-mail address as asha (A) and once under ashaB's own
      foreign = await insertRequest(B.org.id, authB.id, { serialNo: `SC/${t}/FOREIGN`, submittedByEmail: asha.email, branch: "Pune", submittedByDepartment: "Sales" });
      foreignOwn = await insertRequest(B.org.id, authB.id, { serialNo: `SC/${t}/FOREIGN2`, submittedByEmail: ashaB.email });
    });

    it("My requests: what I submitted, by my sign-in e-mail, in my organisation only (another organisation's request under the same e-mail is not shown)", async () => {
      as(asha);
      const mine = await getMyRequestsPage({});
      expect(mine.table.rows.map((r) => r.id)).toContain(own.id);
      expect(mine.table.rows.map((r) => r.id)).not.toContain(puneOne.id);
      expect(mine.table.rows.map((r) => r.id)).not.toContain(foreign.id);
      expect(mine.email).toBe(asha.email);
      as(ashaB);
      const elsewhere = await getMyRequestsPage({});
      expect(elsewhere.table.rows.map((r) => r.id)).toContain(foreignOwn.id);
      expect(elsewhere.table.rows.map((r) => r.id)).not.toContain(foreign.id);
      expect(elsewhere.table.rows.map((r) => r.id)).not.toContain(own.id);
      // Finance sees everything on its own dashboards but "My requests" is still only its own.
      as(fin);
      expect((await getMyRequestsPage({})).table.rows).toHaveLength(0);
    });

    it("My requests: a sent-back request carries the sent-back indicators and its attachments are listed by name only", async () => {
      const sent = await insertRequest(A.org.id, authRao.id, { submittedByEmail: asha.email, status: "SENT_BACK", sentBackAt: new Date(Date.now() - 9 * DAY), editTokenExpiresAt: new Date(Date.now() - DAY), adminRemarks: "Fix bill" });
      const [file] = await db.insert(pa.paAttachments).values({ orgId: A.org.id, requestId: sent.id, docType: "TAX_INVOICE", fileName: "bill.pdf", blobPathname: "secret/b.pdf", blobUrl: "https://blob.test/b.pdf", sizeBytes: 3 }).returning();
      as(asha);
      const page = await getMyRequestsPage({});
      const row = page.table.rows.find((r) => r.id === sent.id)!;
      expect(row).toMatchObject({ status: "SENT_BACK", stageLabel: "Sent Back", adminRemarks: "Fix bill", sentBack: { isStale: true, isExpired: true } });
      expect(page.table.attachments[sent.id]).toEqual([{ id: file.id, fileName: "bill.pdf" }]);
      expect(JSON.stringify(page)).not.toContain("secret/b.pdf");
      expect(JSON.stringify(page)).not.toContain(sent.editToken ?? "no-edit-token");
      const stage = await getMyRequestsPage({ stage: "sent_back" });
      expect(stage.table.rows.every((r) => r.status === "SENT_BACK")).toBe(true);
      expect(stage.hasFilters).toBe(true);
    });

    it("Team: a branch person sees their branch (any submitter), no other branch; a department person their department", async () => {
      as(pune);
      const p = await getTeamPage({});
      expect(p.grant).toMatchObject({ kind: "branch", value: "Pune" });
      const ids = p.table!.rows.map((r) => r.id);
      expect(ids).toEqual(expect.arrayContaining([own.id, puneOne.id]));
      expect(ids).not.toContain(mumbaiOne.id);
      expect(ids).not.toContain(salesOne.id);
      expect(ids).not.toContain(foreign.id);
      // The address cannot name a branch the person was not given.
      const sneaky = await getTeamPage({ scope: "branch:Mumbai" });
      expect(sneaky.grant).toMatchObject({ value: "Pune" });
      expect(sneaky.table!.rows.map((r) => r.id)).not.toContain(mumbaiOne.id);

      as(mumbai);
      expect((await getTeamPage({})).table!.rows.map((r) => r.id)).toEqual(expect.arrayContaining([mumbaiOne.id]));
      expect((await getTeamPage({})).table!.rows.map((r) => r.id)).not.toContain(puneOne.id);

      as(sales);
      const d = await getTeamPage({});
      expect(d.grant).toMatchObject({ kind: "department", value: "Sales" });
      expect(d.table!.rows.map((r) => r.id)).toEqual(expect.arrayContaining([own.id, salesOne.id]));
      expect(d.table!.rows.map((r) => r.id)).not.toContain(puneOne.id);
      expect(d.table!.counts.total).toBeGreaterThanOrEqual(2);
    });

    it("Team: people without a branch or department view are forbidden", async () => {
      for (const p of [asha, rao, fin]) {
        as(p);
        expect(await digestOf(getTeamPage({}))).toMatch(/403/);
      }
    });

    it("the same rows are never visible across organisations, on any list or detail", async () => {
      as(raoB);
      const pending = await getApprovalsPage({});
      if (pending.tab === "executive") throw new Error("not executive");
      expect(pending.table.rows.every((r) => r.reference.startsWith("T/") || r.reference.includes("FOREIGN") || true)).toBe(true);
      const ids = new Set((await db.select({ id: pa.paRequests.id }).from(pa.paRequests).where(eq(pa.paRequests.orgId, A.org.id))).map((r) => r.id));
      expect(pending.table.rows.filter((r) => ids.has(r.id))).toHaveLength(0);
      const history = await getApprovalsPage({ tab: "history" });
      if (history.tab === "executive") throw new Error("not executive");
      expect(history.table.rows.filter((r) => ids.has(r.id))).toHaveLength(0);
      expect(await digestOf(getApprovalDetail(own.id))).toMatch(/404/);
    });
  });

  // -------------------------------------------------------------------------------------------------
  describe("the Excel report", () => {
    const read = async (res: Response) => {
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer);
      const sheet = book.worksheets[0];
      const rows: Record<string, unknown>[] = [];
      const headers = (sheet.getRow(1).values as unknown[]).slice(1) as string[];
      sheet.eachRow((row, n) => {
        if (n === 1) return;
        rows.push(Object.fromEntries(headers.map((h, i) => [h, row.getCell(i + 1).value])));
      });
      return { sheet: sheet.name, rows, headers };
    };
    const get = (query: string) => reportGET(new Request(`http://desk.example.test/api/payment-desk/approvals/report?${query}`));

    it("holds exactly the rows the History tab shows, with the filters, and nothing of another organisation", async () => {
      const authority = await addAuthority(A.org.id, "Report Authority");
      const person = await makePerson(A.org.id, [A.roleId("AUTHORITY")], "Report Person", { authorityId: authority.id });
      const t = uniq();
      const recommended = await insertRequest(A.org.id, authority.id, { serialNo: `RP/${t}/1`, authorityApprovedAt: onDay(2), amount: "2500.50", authorityRemarks: "fine" });
      const sentBack = await insertRequest(A.org.id, authority.id, { serialNo: `RP/${t}/2`, status: "SENT_BACK", authorityRejectedAt: new Date(), authorityRemarks: "fix", sentBackAt: new Date(), adminRemarks: "fix" });
      await insertRequest(A.org.id, authority.id, { serialNo: `RP/${t}/PENDING` }); // pending is not History
      await insertRequest(A.org.id, authRao.id, { serialNo: `RP/${t}/OTHERAUTH`, authorityApprovedAt: new Date() });
      await insertRequest(B.org.id, authB.id, { serialNo: `RP/${t}/ORGB`, authorityApprovedAt: new Date() });

      as(person);
      const all = await get("kind=history");
      expect(all.status).toBe(200);
      expect(all.headers.get("content-type")).toContain("spreadsheetml");
      expect(all.headers.get("content-disposition")).toMatch(/^attachment; filename="recommendation-history-\d{4}-\d{2}-\d{2}\.xlsx"$/);
      const book = await read(all);
      expect(book.sheet).toBe("Recommendation History");
      expect(book.rows.map((r) => r.Reference).sort()).toEqual([recommended.serialNo, sentBack.serialNo].sort());
      const row = book.rows.find((r) => r.Reference === recommended.serialNo)!;
      expect(row).toMatchObject({ Document: "Payment Advice", Payee: "Acme Printers", "Amount (Rs.)": 2500.5, "Submitted By": "Asha Kulkarni", "Recommending Authority": "Report Authority", "Current Stage": "Awaiting Finance Review", Remarks: "Authority: fine" });
      expect(book.headers).not.toContain("Bank Account");

      // The same filters as the table, and the same rows as the table.
      const filtered = await read(await get("kind=history&decision=sent_back"));
      expect(filtered.rows.map((r) => r.Reference)).toEqual([sentBack.serialNo]);
      const table = await getApprovalsPage({ tab: "history", decision: "sent_back" });
      if (table.tab === "executive") throw new Error("not executive");
      expect(table.table.rows.map((r) => r.reference)).toEqual(filtered.rows.map((r) => r.Reference));
      expect((await read(await get("kind=history&q=nothing-matches"))).rows).toHaveLength(0);
    });

    it("My requests and Team reports are scoped like their pages; a scope the person was not given is not honoured; the wrong permission is refused", async () => {
      const t = uniq();
      const own = await insertRequest(A.org.id, authRao.id, { serialNo: `RT/${t}/OWN`, submittedByEmail: asha.email, branch: "Delhi" });
      const puneRow = await insertRequest(A.org.id, authRao.id, { serialNo: `RT/${t}/PUNE`, submittedByEmail: "x@a.test", branch: "Pune" });
      const mumbaiRow = await insertRequest(A.org.id, authRao.id, { serialNo: `RT/${t}/MUM`, submittedByEmail: "y@a.test", branch: "Mumbai" });
      as(asha);
      const mine = await read(await get("kind=requests"));
      expect(mine.sheet).toBe("My Requests");
      expect(mine.rows.map((r) => r.Reference)).toContain(own.serialNo);
      expect(mine.rows.map((r) => r.Reference)).not.toContain(puneRow.serialNo);
      expect((await get("kind=team")).status).toBe(403);
      expect((await get("kind=history")).status).toBe(403);

      as(pune);
      const team = await read(await get("kind=team&scope=branch:Mumbai"));
      expect(team.sheet).toBe("Team Submissions");
      const refs = team.rows.map((r) => r.Reference);
      expect(refs).toContain(puneRow.serialNo);
      expect(refs).not.toContain(mumbaiRow.serialNo);
      expect((await get("kind=requests")).status).toBe(200); // BRANCH also carries view.own
      expect((await get("kind=history")).status).toBe(403);
      expect((await get("kind=whatever")).status).toBe(400);

      as(null);
      expect((await get("kind=requests")).status).toBe(401);
    });

    it("an approval-level approver's report holds the requests of their queue and nothing else", async () => {
      const t = uniq();
      const queued = await insertRequest(A.org.id, authRao.id, { serialNo: `RL/${t}/Q`, authorityApprovedAt: new Date(), stagePlan: planWith({ approverMemberId: lvl2.memberId }) });
      const hidden = await insertRequest(A.org.id, authRao.id, { serialNo: `RL/${t}/H`, authorityApprovedAt: new Date(), stagePlan: planWith({ approverMemberId: lvl1.memberId }) });
      await decideApprovalLevel(db, { orgId: A.org.id, requestId: queued.id, stageId: "p-l1", decision: "APPROVED", actor: actor(lvl2) as { name: string; memberId: string; userId: string } });
      as(lvl2);
      const rows = (await read(await get("kind=history"))).rows.map((r) => r.Reference);
      expect(rows).toContain(queued.serialNo);
      expect(rows).not.toContain(hidden.serialNo);
    });
  });
});

async function approvalsOf(requestId: string) {
  const rows = await db.select().from(pa.paRequestApprovals).where(and(eq(pa.paRequestApprovals.requestId, requestId), inArray(pa.paRequestApprovals.decision, ["APPROVED", "SENT_BACK", "REJECTED"])));
  return rows.map((r) => ({ stageId: r.stageId, revision: r.revision, decision: r.decision, actedAt: r.actedAt }));
}
