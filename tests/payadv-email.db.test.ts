/**
 * Payment Desk emails, the email-preview page and invoice auto-fill, end to end against a real database
 * (run with TEST_DATABASE_URL=postgres://postgres@localhost:54329/pa_test_n).
 *
 * What is checked:
 * - every previewed email is recorded as an EMAIL_PREVIEW row of the ORGANISATION that sent it (linked to its
 *   own record), and no organisation can see another's rows on the Email previews page, nor open another's email
 *   by guessing its id;
 * - a failing live send never throws and writes an EMAIL_SEND_FAILED row for the right organisation and record;
 *   a good live send writes nothing; no password is ever stored;
 * - the Email previews page needs "see the audit log" (forbidden for everyone else);
 * - the invoice auto-fill route refuses a signed-out person (401), a person without an organisation (404) and a
 *   person who may not submit requests (403); reads only the organisation's own uploads; offers only the
 *   organisation's own active vendors.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { attachMember, createOrganization } from "@/db/payadv/org-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import type { CurrentUser } from "@/lib/auth/current-user";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;

const shared = vi.hoisted(() => ({
  current: null as CurrentUser | null,
  pool: null as { end: () => Promise<void> } | null,
  sendMail: vi.fn(),
  head: vi.fn(),
  get: vi.fn(),
  generate: vi.fn(),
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
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: shared.sendMail }) }, createTransport: () => ({ sendMail: shared.sendMail }) }));
vi.mock("@vercel/blob", () => ({ head: shared.head, get: shared.get }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: shared.generate };
  },
}));

import { POST as autofillPOST } from "@/app/api/payment-desk/invoice-autofill/route";
import { getEmailsPage } from "@/lib/payadv/data/emails";
import { notifyAuthorityApproval, notifyRefundSubmitted, notifySentBack, notifySubmissionConfirmation, notifyVerified, sendVendorMsmeRequestEmail } from "@/lib/payadv/email/notify";
import type { PaEmailOrg } from "@/lib/payadv/email/types";

const { db, pool } = testDb();

// ---- Helpers ---------------------------------------------------------------------------------------
interface Person {
  user: CurrentUser;
  memberId: string;
}

async function makePerson(orgId: string, roleKeys: string[], email: string): Promise<Person> {
  const [tm] = await db.insert(s.teamMembers).values({ name: email, email, isActive: false }).returning();
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: email, email, canSignIn: true }).returning();
  const roles = (await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, orgId))).filter((r) => roleKeys.includes(r.key ?? r.name));
  const needsAuthority = roles.some((r) => r.permissions.includes("authority.act") && r.key !== "ORG_ADMIN");
  const authorityId = needsAuthority ? (await db.insert(pa.paAuthorities).values({ orgId, name: `Linked to ${email}`, email, isActive: false }).returning())[0].id : null;
  const memberId = await attachMember(db, orgId, u.id, { roleIds: roles.map((r) => r.id), authorityId });
  return { user: personUser(u.id, tm.id, email), memberId };
}
const personUser = (id: string, teamMemberId: string, email: string): CurrentUser => ({ id, authUserId: "t", sessionId: "t", name: email, email, mobile: null, teamMemberId, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants: { "payadv.access": true } });
const as = (p: Person | null) => {
  shared.current = p?.user ?? null;
};

let serial = 0;
async function insertRequest(orgId: string, authorityId: string) {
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
      payeeAddress: "Addr",
      billNo: "B1",
      billDate: "2026-12-01",
      amount: "100.00",
      natureOfExpenditure: "Stationery",
      paymentMode: "NEFT",
      submittedByName: "Someone",
      submittedByEmail: "someone@example.org",
      submittedByDepartment: "Accounts",
      recommendingAuthorityId: authorityId,
      submittedAt: new Date("2026-12-01T10:00:00Z"),
    })
    .returning();
  return r;
}
async function insertRefund(orgId: string, authorityId: string) {
  serial++;
  const [r] = await db
    .insert(pa.paRefundRequests)
    .values({
      orgId,
      serialNo: `R/${serial}`,
      financialYear: "2026-27",
      requestDate: "2026-12-02",
      submittedByName: "Refund Person",
      submittedByEmail: "refund.person@example.org",
      submittedByDepartment: "Accounts",
      branch: "Head Office",
      recommendingAuthority: "Auth",
      authorityId,
      payeeName: "P",
      basicAmount: "100.00",
      gstAmount: "0.00",
      totalAmount: "100.00",
      natureOfExpenditure: "Refund",
      fromDate: "2026-12-01",
    })
    .returning();
  return r;
}

const auditRows = (orgId: string, action: string) => db.select().from(pa.paAuditLog).where(and(eq(pa.paAuditLog.orgId, orgId), eq(pa.paAuditLog.action, action)));
type Details = { kind?: string; to?: string | null; subject?: string; html?: string; provider?: string; error?: string; cc?: string[]; hasLogo?: boolean };
const detailsOf = (row: { details: unknown }) => row.details as Details;

const sentBackData = (displayNo: string, editLink: string) => ({ displayNo, documentLabel: "Payment Advice", submittedByName: "Priya Sharma", sentBackBy: "Admin", remarks: "Please fix the amount", payeeName: "Acme Supplies", amount: "850.00", editLink });
const authorityData = (displayNo: string, approvalLink: string) => ({ displayNo, documentLabel: "Payment Advice", authorityName: "Ganesh Mate", submittedByName: "Priya Sharma", payeeName: "Acme Supplies", amount: "1,250.00", natureOfExpenditure: "Event printing", billReference: "INV-101", paymentMode: "NEFT", formDate: "2026-12-01", approvalLink });

const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };

describe.skipIf(skip)("Payment Desk emails, previews and invoice auto-fill (database)", () => {
  let orgA: pa.PaOrganization;
  let orgB: pa.PaOrganization;
  let A: { adminA: Person; employee: Person; readOnly: Person };
  let B: { admin: Person; employee: Person };
  let noOrg: Person;
  let reqA: pa.PaRequest, reqB: pa.PaRequest;
  let refundA: pa.PaRefundRequest;
  let vendorA: pa.PaVendor, vendorAOff: pa.PaVendor, vendorB: pa.PaVendor;

  const emailOrg = (o: pa.PaOrganization): PaEmailOrg => o;

  beforeAll(async () => {
    orgA = await createOrganization(db, { name: "Alpha Chamber", code: "ALPHA", address: "1 Alpha Road, Pune", letterheadTitle: "Alpha Chamber of Commerce" });
    orgB = await createOrganization(db, { name: "Beta Guild", code: "BETA", address: "2 Beta Street, Mumbai" });
    // A role that may sign in to the Payment Desk but may not submit requests.
    await db.insert(pa.paRoles).values({ orgId: orgA.id, key: null, name: "Look only", permissions: ["view.own"], dashboardScope: null });
    A = {
      adminA: await makePerson(orgA.id, ["ORG_ADMIN"], "admin@email-alpha.test"),
      employee: await makePerson(orgA.id, ["EMPLOYEE"], "employee@email-alpha.test"),
      readOnly: await makePerson(orgA.id, ["Look only"], "look@email-alpha.test"),
    };
    B = { admin: await makePerson(orgB.id, ["ORG_ADMIN"], "admin@email-beta.test"), employee: await makePerson(orgB.id, ["EMPLOYEE"], "employee@email-beta.test") };
    // Signed in to the ERP with Payment Desk access, but in no organisation.
    const [tm] = await db.insert(s.teamMembers).values({ name: "Nobody", email: "nobody@example.test", isActive: false }).returning();
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: "Nobody", email: "nobody@example.test", canSignIn: true }).returning();
    noOrg = { user: personUser(u.id, tm.id, "nobody@example.test"), memberId: "" };

    const [authA] = await db.insert(pa.paAuthorities).values({ orgId: orgA.id, name: "Director A", email: "director@alpha.test" }).returning();
    const [authB] = await db.insert(pa.paAuthorities).values({ orgId: orgB.id, name: "Director B", email: "director@beta.test" }).returning();
    reqA = await insertRequest(orgA.id, authA.id);
    reqB = await insertRequest(orgB.id, authB.id);
    refundA = await insertRefund(orgA.id, authA.id);
    [vendorA] = await db.insert(pa.paVendors).values({ orgId: orgA.id, companyName: "ACME SERVICES PRIVATE LIMITED" }).returning();
    [vendorAOff] = await db.insert(pa.paVendors).values({ orgId: orgA.id, companyName: "Switched Off Traders", isActive: false }).returning();
    [vendorB] = await db.insert(pa.paVendors).values({ orgId: orgB.id, companyName: "ACME SERVICES PRIVATE LIMITED" }).returning();
  }, 120_000);

  afterAll(async () => {
    shared.current = null;
    await pool.end();
    await shared.pool?.end();
  });

  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    shared.sendMail.mockReset();
    shared.current = null;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  // ---------------------------------------------------------------------------------------------
  describe("preview mode (the default): EMAIL_PREVIEW rows per organisation", () => {
    it("records each organisation's emails under its own id, linked to its own record, and sends nothing", async () => {
      expect(await notifySentBack(emailOrg(orgA), sentBackData(reqA.serialNo, "https://app.test/pd/edit/tokA"), "priya@alpha.test", { requestId: reqA.id })).toBe("preview");
      expect(await notifySubmissionConfirmation(emailOrg(orgB), { displayNo: reqB.serialNo, documentLabel: "Payment Advice", authorityName: "Director B", submittedByName: "Bala", payeeName: "Beta Supplies", amount: "10.00", paymentMode: "NEFT", formDate: "2026-12-01", paymentAdvicePdfLink: "https://app.test/api/payment-desk/requests/b/pdf" }, "bala@beta.test", { requestId: reqB.id })).toBe("preview");
      expect(await notifyRefundSubmitted(emailOrg(orgA), { displayNo: "REF/ALPHA/1", submittedByName: "Priya", payeeName: "P", amount: "5.00", authorityName: "Director A", requestDate: "2026-12-02", myRefundsLink: "https://app.test/payment-desk/refunds" }, "priya@alpha.test", refundA.id)).toBe("preview");
      expect(shared.sendMail).not.toHaveBeenCalled();

      const a = await auditRows(orgA.id, "EMAIL_PREVIEW");
      const b = await auditRows(orgB.id, "EMAIL_PREVIEW");
      expect(a).toHaveLength(2);
      expect(b).toHaveLength(1);
      const sentBack = a.find((r) => detailsOf(r).kind === "sent back")!;
      expect(sentBack).toMatchObject({ orgId: orgA.id, requestId: reqA.id, refundId: null, vendorRequestId: null, actor: "System" });
      expect(detailsOf(sentBack)).toMatchObject({ to: "priya@alpha.test", subject: `Action Required: Payment Advice ${reqA.serialNo} Sent Back`, hasLogo: false });
      expect(detailsOf(sentBack).html).toContain("https://app.test/pd/edit/tokA");
      expect(a.find((r) => detailsOf(r).kind === "refund submitted")).toMatchObject({ refundId: refundA.id, requestId: null });
      expect(b[0]).toMatchObject({ orgId: orgB.id, requestId: reqB.id });
      // Each email carries its own organisation's name and nothing of the other's.
      expect(detailsOf(sentBack).html).toContain("Alpha Chamber of Commerce");
      expect(detailsOf(sentBack).html).toContain("Alpha Chamber Payment Desk");
      expect(detailsOf(sentBack).html).not.toContain("Beta Guild");
      expect(detailsOf(b[0]).html).toContain("Beta Guild Payment Desk");
      expect(detailsOf(b[0]).html).not.toContain("Alpha");
    });

    it("an authority without an email address still gets a recorded preview (so the link can be opened), and the MSME email previews with its own copy list", async () => {
      expect(await notifyAuthorityApproval(emailOrg(orgA), authorityData(reqA.serialNo, "https://app.test/pd/authority/tokNoMail"), null, { requestId: reqA.id })).toBe("preview");
      const row = (await auditRows(orgA.id, "EMAIL_PREVIEW")).find((r) => detailsOf(r).kind === "authority recommendation")!;
      expect(detailsOf(row).to).toBeNull();
      expect(detailsOf(row).html).toContain("https://app.test/pd/authority/tokNoMail");

      const result = await sendVendorMsmeRequestEmail(emailOrg(orgB), { vendorName: "Vendor Co", submitterName: "Bala", deadline: "08/12/2026" }, "vendor@example.test", ["bala@beta.test"], [{ filename: "a.pdf", content: Buffer.from("x") }]);
      expect(result).toEqual({});
      const msme = (await auditRows(orgB.id, "EMAIL_PREVIEW")).find((r) => detailsOf(r).kind === "vendor MSME request")!;
      expect(detailsOf(msme)).toMatchObject({ to: "vendor@example.test", cc: ["bala@beta.test"] });
      expect(detailsOf(msme).html).toContain("Regards,<br>Bala<br>Beta Guild</p>");
      expect((await auditRows(orgA.id, "EMAIL_PREVIEW")).some((r) => detailsOf(r).kind === "vendor MSME request")).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe("live mode: a failing send", () => {
    beforeEach(() => {
      vi.stubEnv("EMAIL_MODE", "live");
      vi.stubEnv("GMAIL_USER", "desk@gmail.test");
      vi.stubEnv("GMAIL_APP_PASSWORD", "db-test-app-password");
    });

    it("never throws and writes an EMAIL_SEND_FAILED row for the right organisation and record", async () => {
      const before = (await auditRows(orgA.id, "EMAIL_SEND_FAILED")).length;
      const beforeB = (await auditRows(orgB.id, "EMAIL_SEND_FAILED")).length;
      shared.sendMail.mockRejectedValue(new Error("Invalid login: 535-5.7.8 Username and Password not accepted"));
      await expect(notifyVerified(emailOrg(orgA), { displayNo: reqA.serialNo, submittedByName: "Priya", verifiedBy: "Finance", documentLabel: "Payment Advice", payeeName: "P", amount: "1.00", formDate: "2026-12-01" }, "priya@alpha.test", { requestId: reqA.id })).resolves.toBe("failed");
      const rows = await auditRows(orgA.id, "EMAIL_SEND_FAILED");
      expect(rows).toHaveLength(before + 1);
      const row = rows[rows.length - 1];
      expect(row).toMatchObject({ orgId: orgA.id, requestId: reqA.id, actor: "System" });
      expect(detailsOf(row)).toMatchObject({ kind: "verified", provider: "gmail", error: expect.stringContaining("Username and Password not accepted") });
      expect(JSON.stringify(row.details)).not.toContain("db-test-app-password");
      expect((await auditRows(orgB.id, "EMAIL_SEND_FAILED")).length).toBe(beforeB);
    });

    it("a refund email that fails is filed against the refund; with no record link nothing is written", async () => {
      shared.sendMail.mockRejectedValue(new Error("boom"));
      const before = (await auditRows(orgA.id, "EMAIL_SEND_FAILED")).length;
      await notifyRefundSubmitted(emailOrg(orgA), { displayNo: "REF/ALPHA/1", submittedByName: "Priya", payeeName: "P", amount: "5.00", authorityName: "Director A", requestDate: "2026-12-02", myRefundsLink: "https://app.test/x" }, "priya@alpha.test", refundA.id);
      const rows = await auditRows(orgA.id, "EMAIL_SEND_FAILED");
      expect(rows).toHaveLength(before + 1);
      expect(rows[rows.length - 1]).toMatchObject({ refundId: refundA.id, requestId: null });
      await notifyVerified(emailOrg(orgA), { displayNo: "X", submittedByName: "P", verifiedBy: "F", documentLabel: "Payment Advice", payeeName: "P", amount: "1", formDate: "2026-12-01" }, "priya@alpha.test");
      expect(await auditRows(orgA.id, "EMAIL_SEND_FAILED")).toHaveLength(before + 1);
    });

    it("a good live send writes no audit row and goes out under the organisation's sender name", async () => {
      shared.sendMail.mockResolvedValue({ messageId: "<ok@gmail.test>" });
      const previewsBefore = (await auditRows(orgB.id, "EMAIL_PREVIEW")).length;
      const failedBefore = (await auditRows(orgB.id, "EMAIL_SEND_FAILED")).length;
      await expect(notifySentBack(emailOrg(orgB), sentBackData(reqB.serialNo, "https://app.test/pd/edit/tokB"), "bala@beta.test", { requestId: reqB.id })).resolves.toBe("sent");
      expect(shared.sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: '"Beta Guild" <desk@gmail.test>', to: "bala@beta.test" }));
      expect(await auditRows(orgB.id, "EMAIL_PREVIEW")).toHaveLength(previewsBefore);
      expect(await auditRows(orgB.id, "EMAIL_SEND_FAILED")).toHaveLength(failedBefore);
    });

    it("the MSME email is the one that lets a live failure through", async () => {
      shared.sendMail.mockRejectedValue(new Error("SMTP connection refused"));
      await expect(sendVendorMsmeRequestEmail(emailOrg(orgA), { vendorName: "V", submitterName: "S", deadline: "08/12/2026" }, "v@example.test", [], [])).rejects.toThrow("SMTP connection refused");
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe("the Email previews page (loader)", () => {
    it("shows an organisation administrator only their own organisation's emails, with the record's number", async () => {
      as(A.adminA);
      const page = await getEmailsPage();
      expect(page.mode).toBe("preview");
      expect(page.rows.length).toBeGreaterThan(0);
      const ownIds = new Set([...(await auditRows(orgA.id, "EMAIL_PREVIEW")), ...(await auditRows(orgA.id, "EMAIL_SEND_FAILED"))].map((r) => r.id));
      expect(page.rows.every((r) => ownIds.has(r.id))).toBe(true);
      expect(page.rows).toHaveLength(ownIds.size);
      expect(page.rows.some((r) => r.status === "failed")).toBe(true);
      expect(page.rows.some((r) => r.status === "preview" && r.record === reqA.serialNo)).toBe(true);
      expect(page.rows.some((r) => r.record === refundA.serialNo)).toBe(true);
      expect(JSON.stringify(page)).not.toContain(reqB.serialNo);
      expect(JSON.stringify(page)).not.toContain("Beta Guild Payment Desk");

      as(B.admin);
      const pageB = await getEmailsPage();
      const bIds = new Set([...(await auditRows(orgB.id, "EMAIL_PREVIEW")), ...(await auditRows(orgB.id, "EMAIL_SEND_FAILED"))].map((r) => r.id));
      expect(pageB.rows.map((r) => r.id).sort()).toEqual([...bIds].sort());
      expect(pageB.rows.some((r) => ownIds.has(r.id))).toBe(false);
      expect(JSON.stringify(pageB)).not.toContain(reqA.serialNo);
    });

    it("opens one email with its links and an image-safe body, and refuses to open another organisation's by its id", async () => {
      const aRow = (await auditRows(orgA.id, "EMAIL_PREVIEW")).find((r) => detailsOf(r).kind === "sent back")!;
      as(A.adminA);
      const mine = await getEmailsPage(aRow.id);
      expect(mine.open).toMatchObject({ id: aRow.id, kind: "sent back", to: "priya@alpha.test" });
      expect(mine.open!.links).toEqual(["https://app.test/pd/edit/tokA"]);
      expect(mine.open!.html).not.toContain("cid:");

      as(B.admin);
      expect((await getEmailsPage(aRow.id)).open).toBeNull();
      const bRow = (await auditRows(orgB.id, "EMAIL_PREVIEW"))[0];
      as(A.adminA);
      expect((await getEmailsPage(bRow.id)).open).toBeNull();
      // Anything that is not an id, and a failed send (which has no email body), open nothing.
      expect((await getEmailsPage("not-an-id' or 1=1 --")).open).toBeNull();
      const failed = (await auditRows(orgA.id, "EMAIL_SEND_FAILED"))[0];
      expect((await getEmailsPage(failed.id)).open).toBeNull();
    });

    it("needs the audit-log permission: forbidden for an employee, for a person in no organisation, and sent to sign in when signed out", async () => {
      for (const p of [A.employee, B.employee, A.readOnly, noOrg]) {
        as(p);
        await expect(getEmailsPage()).rejects.toMatchObject(FORBIDDEN);
      }
      as(null);
      await expect(getEmailsPage()).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    });
  });

  // ---------------------------------------------------------------------------------------------
  describe("invoice auto-fill route", () => {
    const pathFor = (org: pa.PaOrganization) => `pa/${org.id}/pending-uploads/batch1/TAX_INVOICE-invoice.pdf`;
    const post = (pathname: string) => autofillPOST(new Request("http://localhost/api/payment-desk/invoice-autofill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pathname }) }));
    const extraction = (payeeName: string) => ({ billNo: "INV-7", billDate: "2026-12-01", basicAmount: 1000, gstAmount: 180, payeeName, bankAccountNo: null, bankIfsc: null, bankName: null });
    const readable = (payeeName: string) => {
      vi.stubEnv("GEMINI_API_KEY", "test-key");
      shared.head.mockResolvedValue({ size: 100, contentType: "application/pdf" });
      shared.get.mockImplementation(async () => ({ statusCode: 200, stream: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(100)); c.close(); } }) }));
      shared.generate.mockResolvedValue({ text: JSON.stringify(extraction(payeeName)) });
    };
    beforeEach(() => {
      shared.head.mockReset();
      shared.get.mockReset();
      shared.generate.mockReset();
    });

    it("refuses a signed-out person (401), a person in no organisation (404) and a person who may not submit requests (403), before reading anything", async () => {
      readable("ACME SERVICES PRIVATE LIMITED");
      as(null);
      expect((await post(pathFor(orgA))).status).toBe(401);
      as(noOrg);
      expect((await post(pathFor(orgA))).status).toBe(404);
      as(A.readOnly);
      expect((await post(pathFor(orgA))).status).toBe(403);
      expect(shared.head).not.toHaveBeenCalled();
      expect(shared.generate).not.toHaveBeenCalled();
    });

    it("is off without GEMINI_API_KEY: the original's 'not available' answer, and the invoice is never read", async () => {
      as(A.employee);
      const response = await post(pathFor(orgA));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ autoFill: null, error: "Invoice auto-fill is not available right now. Please fill the form manually." });
      expect(shared.head).not.toHaveBeenCalled();
    });

    it("reads only the organisation's own uploads: another organisation's folder (or any other path) is refused as an invalid reference", async () => {
      readable("ACME SERVICES PRIVATE LIMITED");
      as(A.employee);
      for (const path of [pathFor(orgB), `pa/${orgA.id}/pending-uploads/batch1/PURCHASE_ORDER-x.pdf`, `pending-uploads/batch1/TAX_INVOICE-x.pdf`, `pa/${orgA.id}/pending-uploads/../../${orgB.id}/pending-uploads/b/TAX_INVOICE-x.pdf`]) {
        const response = await post(path);
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ autoFill: null, error: "The uploaded invoice reference is invalid. Attach the file again." });
      }
      expect(shared.head).not.toHaveBeenCalled();
      expect(shared.get).not.toHaveBeenCalled();
    });

    it("offers only the organisation's own ACTIVE vendors: the same name resolves to each organisation's own vendor, never another's", async () => {
      readable("Acme Services Pvt. Ltd.");
      as(A.employee);
      const forA = await (await post(pathFor(orgA))).json();
      expect(forA.autoFill.vendor).toMatchObject({ id: vendorA.id, companyName: "ACME SERVICES PRIVATE LIMITED" });
      expect(forA.autoFill).toMatchObject({ billNo: "INV-7", billDate: "2026-12-01", basicAmount: 1000, gstAmount: 180, payeeName: "Acme Services Pvt. Ltd." });
      as(B.employee);
      const forB = await (await post(pathFor(orgB))).json();
      expect(forB.autoFill.vendor.id).toBe(vendorB.id);
      expect(forB.autoFill.vendor.id).not.toBe(vendorA.id);
      // The file read is always the one in the caller's own folder.
      expect(shared.head).toHaveBeenNthCalledWith(1, pathFor(orgA), expect.anything());
      expect(shared.head).toHaveBeenNthCalledWith(2, pathFor(orgB), expect.anything());
    });

    it("a switched-off vendor is never offered, and a name that matches nobody in the organisation gives no vendor", async () => {
      as(A.employee);
      readable("Switched Off Traders");
      const off = await (await post(pathFor(orgA))).json();
      expect(off.autoFill.vendor).toBeNull();
      expect(off.autoFill.payeeName).toBe("Switched Off Traders");
      expect(vendorAOff.isActive).toBe(false);
      readable("Completely Unknown Vendor Pvt Ltd");
      expect((await (await post(pathFor(orgA))).json()).autoFill.vendor).toBeNull();
    });
  });
});
