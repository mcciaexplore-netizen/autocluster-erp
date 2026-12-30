/**
 * Issue #96, part 2 (below): only the head of the report's own department, or the department's alternate authorised signatory
 * (Settings > Lab work), issues a report. Level 1, Level 5, the AGM, the MD and an Admin do not; Level 1 only sends an issued report.
 *
 * Issue #96, part 1: issuing a test report and putting its email in the outbox are checked against the REPORT's department, like every
 * other lab action. Before, "lab.send" was not a department right, so the head of one department could issue another department's report.
 * (Who may issue at all, for example Level 1, is a separate decision: see the proposal for a "lab.issue" right.)
 */
import { readFileSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { ensureLabDefaults } from "@/db/lab-defaults";
import { openJobCard } from "@/db/lab-jobcard-writer";
import { createReport, issueReport, queueReportEmail, saveAmendment, saveReport, sendReportForReview } from "@/db/lab-report-writer";
import { saveNumbering } from "@/db/lab-settings-writer";
import { createSheet } from "@/db/lab-sheet-writer";
import { createLead, moveLead } from "@/db/lead-writer";
import { ensureFoundation, saveDeptPeople } from "@/db/org-writer";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { docNablCertificates, docNablTests } from "@/db/schema-documents";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
let hod = ""; // Level 4, head of ENV
let asst = ""; // Level 5, ENV
let exec = ""; // Level 6, ENV
let otherHod = ""; // Level 4, head of another department (PPF)
let support = ""; // Level 1, Customer Support
let agm = ""; // Level 12
let md = ""; // Level 13
let admin = ""; // Admin
let alternate = ""; // Level 5 of ENV, later named the alternate authorised signatory
let company: { id: string; name: string };

const person = async (name: string) => {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true }).returning({ id: s.appUsers.id });
  return u.id;
};
const giveLevel = async (userId: string, level: number) => {
  const [r] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.authorityLevel, level));
  await db.insert(s.userRoles).values({ userId, roleId: r.id });
};
const inDepartment = (userId: string, deptCode: string) => db.insert(s.userDepartments).values({ userId, deptCode });
const userAs = (role: string, scope: { allDepartments: boolean; departments: string[] }, id: string = hod): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope);
  return { id, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: role }], grants } as CurrentUser;
};
const reportRow = async (id: string) => (await db.select().from(s.labReports).where(eq(s.labReports.id, id)))[0];
const outboxOf = (id: string) => db.select().from(s.labOutbox).where(eq(s.labOutbox.reportId, id));

/** A report of ENV as a person has saved it: still a draft, never sent for review. */
async function draftReport(title: string) {
  const lead = await createLead(db, { title, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000100002", email: "asha@lab-test.example", deptCodes: ["ENV"] });
  const [po] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "receipt_of_po"));
  await moveLead(db, lead.id, po.id, { confirmation: { kind: "PO", note: "PO dated 2 Dec" } });
  const [project] = await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id));
  const card = await openJobCard(db, project.id, exec);
  const [tpl] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "salt_spray"));
  const sheet = await createSheet(db, card.id, tpl.id, "Salt spray", exec);
  const report = await createReport(db, card.id, exec, sheet.id);
  await saveReport(db, report.id, { reportDate: today, conclusion: "The samples passed.", customerName: company.name, testName: "Salt spray" }, exec);
  return report.id;
}

/** A report of ENV taken through review and authorisation by the Assistant Manager and the HOD. */
async function authorisedReport(title: string) {
  const reportId = await draftReport(title);
  const report = { id: reportId };
  const { requestId } = await sendReportForReview(db, report.id, exec);
  await decideFlow(db, requestId, asst, "APPROVE", "Readings checked against the sheet.");
  await decideFlow(db, requestId, hod, "APPROVE", "Authorised.");
  expect((await reportRow(report.id)).status).toBe("AUTHORISED");
  return report.id;
}

describe.skipIf(skip)("Test reports: issuing and sending are checked against the report's department (Issue #96)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await db.update(s.settings).set({ crmM3DefaultsAt: null }).where(eq(s.settings.id, 1));
    await ensureCrmModule3Defaults(db);
    await applyAcdriStages(db);
    await ensureQuoteDefaults(db);
    await ensureLabDefaults(db);
    await saveNumbering(db, { reportPrefix: "", reportPattern: "{prefix}/{dept}/{mm}{yy}/{seq4}", reportScope: "DEPARTMENT", reportReset: "MONTH", sampleRetentionMonths: 1, placeOfIssue: "Pune" });
    hod = await person("Hari HOD-Env");
    asst = await person("Anita Asst-Env");
    exec = await person("Esha Exec-Env");
    otherHod = await person("Pooja HOD-Ppf");
    await giveLevel(hod, 4);
    await giveLevel(asst, 5);
    await giveLevel(exec, 6);
    await giveLevel(otherHod, 4);
    await saveDeptPeople(db, "ENV", { head: hod, assistants: [asst] });
    await saveDeptPeople(db, "PPF", { head: otherHod, assistants: [] });
    for (const u of [hod, asst, exec]) await inDepartment(u, "ENV");
    await inDepartment(otherHod, "PPF");
    support = await person("Sunita Support-Env");
    agm = await person("Arun AGM-Env");
    md = await person("Madhav MD-Env");
    admin = await person("Aditi Admin-Env");
    alternate = await person("Vikas Alt-Env");
    await giveLevel(support, 1);
    await giveLevel(agm, 12);
    await giveLevel(md, 13);
    await giveLevel(alternate, 5);
    await inDepartment(alternate, "ENV");
    company = await createCompany(db, { name: "Demo Lab Test Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: false });
  }, 240_000);
  afterAll(() => pool.end());

  it("the head of another department cannot issue the report, and nothing changes; the head of its own department can", async () => {
    const { issueReportAction } = await import("@/lib/actions/lab-report");
    const id = await authorisedReport("Issue by department");
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["PPF"] }, otherHod);
    const refused = await issueReportAction(id);
    expect(refused).toMatchObject({ ok: false });
    expect((refused as { message: string }).message).toMatch(/Only the head of this report's department/);
    expect(await reportRow(id)).toMatchObject({ status: "AUTHORISED", issuedAt: null });
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["ENV"] });
    expect(await issueReportAction(id)).toMatchObject({ ok: true });
    expect((await reportRow(id)).status).toBe("ISSUED");
    current = null;
  });

  it("the email of an issued report goes to the outbox only from the report's own department", async () => {
    const { issueReportAction, queueReportEmailAction } = await import("@/lib/actions/lab-report");
    const id = await authorisedReport("Mail by department");
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["ENV"] });
    expect(await issueReportAction(id)).toMatchObject({ ok: true });
    const mail = { toEmail: "asha@lab-test.example", subject: "Your test report", body: "Please find your test report attached." };
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["PPF"] }, otherHod);
    const refused = await queueReportEmailAction(id, mail);
    expect(refused).toMatchObject({ ok: false });
    expect((refused as { message: string }).message).toMatch(/own departments/);
    expect(await outboxOf(id)).toHaveLength(0);
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["ENV"] });
    expect(await queueReportEmailAction(id, mail)).toMatchObject({ ok: true });
    expect(await outboxOf(id)).toHaveLength(1);
    current = null;
  });

  it("Level 1, Level 5, the AGM, the MD and an Admin cannot issue; Level 1 sends the report once the HOD has issued it", async () => {
    const { issueReportAction, queueReportEmailAction } = await import("@/lib/actions/lab-report");
    const id = await authorisedReport("Who issues");
    const tries: [string, { allDepartments: boolean; departments: string[] }, string][] = [
      ["Level 1: Customer Support", { allDepartments: true, departments: [] }, support],
      ["Level 5: Assistant Manager", { allDepartments: false, departments: ["ENV"] }, asst],
      ["Level 12: AGM", { allDepartments: true, departments: [] }, agm],
      ["Level 13: MD", { allDepartments: true, departments: [] }, md],
      ["Admin", { allDepartments: true, departments: [] }, admin],
    ];
    for (const [role, scope, who] of tries) {
      current = userAs(role, scope, who);
      const r = await issueReportAction(id);
      expect(r, role).toMatchObject({ ok: false });
      expect((r as { message: string }).message, role).toMatch(/Only the head of this report's department/);
    }
    expect(await reportRow(id)).toMatchObject({ status: "AUTHORISED", issuedAt: null });
    // The report page offers "Issue the report" to the HOD only.
    const { getReportPage } = await import("@/lib/lab-report-data");
    current = userAs("Level 1: Customer Support", { allDepartments: true, departments: [] }, support);
    expect((await getReportPage(id))?.can).toMatchObject({ issue: false, mail: false });
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["ENV"] }, hod);
    expect((await getReportPage(id))?.can.issue).toBe(true);
    expect(await issueReportAction(id)).toMatchObject({ ok: true });
    current = userAs("Level 1: Customer Support", { allDepartments: true, departments: [] }, support);
    expect((await getReportPage(id))?.can).toMatchObject({ issue: false, mail: true });
    expect(await queueReportEmailAction(id, { toEmail: "asha@lab-test.example", subject: "Report", body: "Attached." })).toMatchObject({ ok: true });
    current = null;
  });

  it("the department's alternate authorised signatory (Settings > Lab work, empty at first) issues too, and stops when removed", async () => {
    const { issueReportAction } = await import("@/lib/actions/lab-report");
    const { saveAlternateSignatoryAction } = await import("@/lib/actions/lab-settings");
    const { issuersOf } = await import("@/db/lab-issuer");
    expect(await issuersOf(db, "ENV")).toEqual([hod]); // only the head until somebody is named
    const first = await authorisedReport("Alternate signatory");
    current = userAs("Level 5: Assistant Manager", { allDepartments: false, departments: ["ENV"] }, alternate);
    expect(await issueReportAction(first)).toMatchObject({ ok: false });
    // Settings is for those with lab.settings; a Level 5 cannot name themselves.
    expect(await saveAlternateSignatoryAction("ENV", alternate)).toMatchObject({ ok: false });
    current = userAs("Admin", { allDepartments: true, departments: [] }, admin);
    expect(await saveAlternateSignatoryAction("ENV", alternate)).toMatchObject({ ok: true });
    expect(await saveAlternateSignatoryAction("ENV", "00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false });
    expect((await issuersOf(db, "ENV")).sort()).toEqual([hod, alternate].sort());
    expect(await issuersOf(db, "PPF")).toEqual([otherHod]); // named for ENV only
    current = userAs("Level 5: Assistant Manager", { allDepartments: false, departments: ["ENV"] }, alternate);
    expect(await issueReportAction(first)).toMatchObject({ ok: true });
    expect(await reportRow(first)).toMatchObject({ status: "ISSUED", issuedByName: "Vikas Alt-Env" });
    // Removed again: only the head.
    current = userAs("Admin", { allDepartments: true, departments: [] }, admin);
    expect(await saveAlternateSignatoryAction("ENV", null)).toMatchObject({ ok: true });
    const second = await authorisedReport("Alternate removed");
    current = userAs("Level 5: Assistant Manager", { allDepartments: false, departments: ["ENV"] }, alternate);
    expect(await issueReportAction(second)).toMatchObject({ ok: false });
    expect(await issuersOf(db, "ENV")).toEqual([hod]);
    current = null;
  });

  it("Preview, Print and PDF are one file: an issued report gives the same pages three ways; a report not issued gives them with a 'Not issued' mark on every page; while an amendment is under way Print and PDF stay on the issued version and only Preview shows the amendment", async () => {
    const { GET } = await import("@/app/(app)/lab/reports/[id]/pdf/route");
    const { readPdf } = await import("@/lib/pdf/pdf-read");
    const call = (id: string, qs = "") => GET(new Request(`http://erp.test/lab/reports/${id}/pdf${qs}`), { params: Promise.resolve({ id }) } as never);
    const words = async (res: Response) => (await readPdf(new Uint8Array(await res.arrayBuffer()))).runs.map((x) => x.text.trim()).filter(Boolean);
    const marks = (w: string[]) => w.filter((x) => /not issued/i.test(x)).length;
    const asExec = () => userAs("Level 6: Execution Team", { allDepartments: false, departments: ["ENV"] }, exec);

    // 1. An issued report: Print (the address as it is), PDF (download) and Preview are the same pages, with no mark.
    const done = await authorisedReport("Preview of an issued report");
    await issueReport(db, done, hod);
    current = asExec();
    const [print, download, preview] = [await call(done), await call(done, "?download=1"), await call(done, "?preview=1")];
    for (const res of [print, download, preview]) expect(res.status).toBe(200);
    expect(preview.headers.get("Content-Disposition")).toMatch(/^inline;/);
    expect(download.headers.get("Content-Disposition")).toMatch(/^attachment;.*Test-report-[^"]*\.pdf"$/);
    expect(download.headers.get("Content-Disposition")).not.toMatch(/DRAFT/);
    const [pw, dw, vw] = [await words(print), await words(download), await words(preview)];
    expect(pw.length).toBeGreaterThan(20);
    expect(dw).toEqual(pw);
    expect(vw).toEqual(pw);
    expect(marks(pw)).toBe(0);

    // 2. A report that is authorised but not issued yet, and a draft that was never sent: the file is drawn from what is saved, with the mark.
    const waiting = await authorisedReport("Preview of a report waiting to be issued");
    const draft = await draftReport("Preview of a draft");
    for (const id of [waiting, draft]) {
      const [a, b, c] = [await call(id), await call(id, "?download=1"), await call(id, "?preview=1")];
      for (const res of [a, b, c]) expect(res.status).toBe(200);
      expect(b.headers.get("Content-Disposition")).toMatch(/^attachment;.*-DRAFT\.pdf"$/);
      const [aw, bw, cw] = [await words(a), await words(b), await words(c)];
      expect(marks(aw)).toBeGreaterThanOrEqual(1);
      expect(bw).toEqual(aw);
      expect(cw).toEqual(aw);
      expect(aw).toContain("The samples passed.");
    }

    // 3. An issued report with an amendment under way: Print and PDF are the issued version the customer holds, Preview is the amendment, marked.
    await db.update(s.labReports).set({ status: "AMENDING", editRequestId: "00000000-0000-4000-8000-0000000000ee" }).where(eq(s.labReports.id, done));
    await saveAmendment(db, done, { ...(await reportRow(done)).content, conclusion: "The samples passed (corrected)." }, exec);
    const [print2, download2, preview2] = [await call(done), await call(done, "?download=1"), await call(done, "?preview=1")];
    const [p2, d2, v2] = [await words(print2), await words(download2), await words(preview2)];
    expect(p2).toEqual(pw); // the very pages the customer already has
    expect(d2).toEqual(pw);
    expect(marks(p2)).toBe(0);
    expect(v2).toContain("The samples passed (corrected).");
    expect(marks(v2)).toBeGreaterThanOrEqual(1);
    expect(p2).not.toContain("The samples passed (corrected).");
    // The amendment's file says it is a draft; the issued version's file does not.
    expect(preview2.headers.get("Content-Disposition")).toMatch(/-DRAFT\.pdf"$/);
    expect(download2.headers.get("Content-Disposition")).not.toMatch(/DRAFT/);
    current = null;
  }, 120_000);

  it("a draft, or a report waiting to be issued, can be previewed and printed but never emailed: the email is refused and nothing reaches the outbox", async () => {
    const { queueReportEmailAction } = await import("@/lib/actions/lab-report");
    const { getReportPage } = await import("@/lib/lab-report-data");
    const mail = { toEmail: "customer@example.test", subject: "Test report", body: "Please find the report attached." };
    const outbox = async () => (await db.select().from(s.labOutbox)).length;
    const draft = await draftReport("A draft that must not be sent");
    const waiting = await authorisedReport("A report waiting to be issued that must not be sent");
    const issued = await authorisedReport("An issued report that can be sent");
    await issueReport(db, issued, hod);
    current = userAs("Level 1: Customer Support", { allDepartments: true, departments: [] }, support);
    const before = await outbox();
    for (const id of [draft, waiting]) {
      expect((await getReportPage(id))!.can.mail, "the page offers no email").toBe(false);
      expect(await queueReportEmailAction(id, mail)).toEqual({ ok: false, message: "Only an issued report is sent to the customer." });
    }
    expect(await outbox()).toBe(before);
    // The same person can send the issued one: the refusal is about the report, not the person.
    expect((await getReportPage(issued))!.can.mail).toBe(true);
    expect(await queueReportEmailAction(issued, mail)).toMatchObject({ ok: true });
    expect(await outbox()).toBe(before + 1);
    current = null;
  }, 120_000);

  it("Issue #97 on the report page: while an amendment is under way the issued version stays the one printed and sent; once the HOD issues the amendment it says what it replaces, and the earlier version shows superseded", async () => {
    const { getReportPage } = await import("@/lib/lab-report-data");
    const id = await authorisedReport("Amendment on the page");
    await issueReport(db, id, hod);
    // Open it for an amendment as an approved change request would (row 8 is tested in lab-module6.db.test.ts).
    await db.update(s.labReports).set({ status: "AMENDING", editRequestId: "00000000-0000-4000-8000-0000000000ee" }).where(eq(s.labReports.id, id));
    await saveAmendment(db, id, { ...(await reportRow(id)).content, conclusion: "The samples passed (corrected)." }, exec);
    current = userAs("Level 1: Customer Support", { allDepartments: true, departments: [] }, support);
    let page = (await getReportPage(id))!;
    expect(page).toMatchObject({ status: "AMENDING", issuedAmendNo: 0, pdfVersion: 0, replaces: null });
    expect(page.can).toMatchObject({ pdf: true, mail: true, issue: false });
    const { requestId } = await sendReportForReview(db, id, exec);
    await decideFlow(db, requestId, asst, "APPROVE", "Readings checked again.");
    await decideFlow(db, requestId, hod, "APPROVE", "Amendment authorised.");
    page = (await getReportPage(id))!;
    expect(page).toMatchObject({ status: "AUTHORISED", amendNo: 1, issuedAmendNo: 0, pdfVersion: 0 });
    expect(page.can).toMatchObject({ issue: false, mail: true });
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["ENV"] }, hod);
    expect((await getReportPage(id))!.can.issue).toBe(true);
    await issueReport(db, id, hod);
    page = (await getReportPage(id))!;
    expect(page).toMatchObject({ status: "ISSUED", amendNo: 1, issuedAmendNo: 1, pdfVersion: null, supersededOn: null });
    expect(page.replaces).toMatchObject({ amendNo: 0 });
    expect(page.replaces?.issuedOn).toBe(today);
    const old = (await getReportPage(id, "0"))!;
    expect(old.supersededOn).toBe(today);
    expect(old.can).toMatchObject({ pdf: true, mail: false });
    expect(old.versions.map((v) => [v.amendNo, !!v.issuedAt, !!v.supersededAt])).toEqual([[0, true, true], [1, true, false]]);
    current = null;
  });

  it("the NABL scope (Module 11): it never blocks issuing, and an issued report keeps the answer of its day whatever happens to the scope later", async () => {
    const { getReportPage } = await import("@/lib/lab-report-data");
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["ENV"] }, hod);
    const nabl = async (id: string, v?: string) => (await getReportPage(id, v))!.nabl;
    // No scope entered for the lab: nothing is said, before or after issuing.
    const before = await authorisedReport("Issued before any scope");
    expect(await nabl(before)).toBeNull();
    await issueReport(db, before, hod);
    const [cert] = await db.insert(docNablCertificates).values({ deptCode: "ENV", certificateNo: "TC-DEMO-ENV", validUntil: "2099-12-31" }).returning();
    await db.insert(docNablTests).values({ certificateId: cert.id, testName: "Another demo test" });
    expect(await nabl(before)).toBeNull();
    const outside = await authorisedReport("Outside the scope");
    expect(await nabl(outside)).toMatchObject({ covered: false, missing: ["Salt spray"] });
    await issueReport(db, outside, hod);
    // The test is accredited afterwards: the next report is covered, the issued one still says what was true.
    await db.insert(docNablTests).values({ certificateId: cert.id, testName: "SALT SPRAY" });
    expect(await nabl(outside)).toMatchObject({ covered: false, missing: ["Salt spray"] });
    const inside = await authorisedReport("On the scope");
    expect(await nabl(inside)).toMatchObject({ covered: true, certificateNos: ["TC-DEMO-ENV"] });
    await issueReport(db, inside, hod);
    await db.delete(docNablCertificates);
    expect(await nabl(inside)).toMatchObject({ covered: true });
    current = null;
  }, 120_000);

  it("db/manual/2026-12-lab-issue-and-amendments.sql fills reports issued before the change, adds nothing else, and a second run changes nothing", async () => {
    const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim());
    expect(order.filter((f) => f === "2026-12-lab-issue-and-amendments.sql")).toHaveLength(1);
    const file = readFileSync("db/manual/2026-12-lab-issue-and-amendments.sql", "utf8");
    const code = file.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    for (const bad of [/\bDROP\b/i, /\bDELETE FROM\b/i, /\bTRUNCATE\b/i, /\bINSERT\b/i]) expect(code).not.toMatch(bad); // "ON DELETE set null" of the new key is fine
    // A report issued and amended the old way: amendment 1 was issued at once; one email of it still waits; nothing knows the version.
    const id = await authorisedReport("Issued before the change");
    await issueReport(db, id, hod);
    const r = await reportRow(id);
    await db.insert(s.labReportVersions).values({ reportId: id, amendNo: 1, content: r.content, reason: "Old-style amendment.", byName: "Esha Exec-Env" });
    await queueReportEmail(db, id, support, { toEmail: "asha@lab-test.example", subject: "Report", body: "Attached." });
    await db.update(s.labReports).set({ amendNo: 1, issuedAmendNo: null }).where(eq(s.labReports.id, id));
    await db.update(s.labReportVersions).set({ issuedAt: null, supersededAt: null }).where(eq(s.labReportVersions.reportId, id));
    await db.update(s.labOutbox).set({ amendNo: 0 }).where(eq(s.labOutbox.reportId, id));
    const untouched = await authorisedReport("Never issued");
    const snapshot = async () => ({
      report: (await reportRow(id)).issuedAmendNo,
      versions: (await db.select().from(s.labReportVersions).where(eq(s.labReportVersions.reportId, id)).orderBy(asc(s.labReportVersions.amendNo))).map((v) => [v.amendNo, v.issuedAt?.getTime() ?? null, v.supersededAt?.getTime() ?? null]),
      outbox: (await outboxOf(id)).map((o) => [o.amendNo, o.status]),
      other: (await reportRow(untouched)).issuedAmendNo,
    });
    await pool.query(file);
    const once = await snapshot();
    const issuedAt = (await reportRow(id)).issuedAt!.getTime();
    expect(once).toEqual({ report: 1, versions: [[0, issuedAt, issuedAt], [1, issuedAt, null]], outbox: [[1, "WAITING"]], other: null });
    await pool.query(file);
    expect(await snapshot()).toEqual(once);
  });
});
