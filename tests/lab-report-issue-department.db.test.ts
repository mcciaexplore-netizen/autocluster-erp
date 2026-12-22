/**
 * Issue #96, part 1: issuing a test report and putting its email in the outbox are checked against the REPORT's department, like every
 * other lab action. Before, "lab.send" was not a department right, so the head of one department could issue another department's report.
 * (Who may issue at all, for example Level 1, is a separate decision: see the proposal for a "lab.issue" right.)
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany } from "@/db/crm-company-writer";
import { ensureCrmModule3Defaults } from "@/db/crm-m3-defaults";
import { applyAcdriStages } from "@/db/crm-stage-setup";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { ensureLabDefaults } from "@/db/lab-defaults";
import { openJobCard } from "@/db/lab-jobcard-writer";
import { createReport, saveReport, sendReportForReview } from "@/db/lab-report-writer";
import { saveNumbering } from "@/db/lab-settings-writer";
import { createSheet } from "@/db/lab-sheet-writer";
import { createLead, moveLead } from "@/db/lead-writer";
import { ensureFoundation, saveDeptPeople } from "@/db/org-writer";
import { ensureQuoteDefaults } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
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
const userAs = (role: string, scope: { allDepartments: boolean; departments: string[] }): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope);
  return { id: hod, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: role }], grants } as CurrentUser;
};
const reportRow = async (id: string) => (await db.select().from(s.labReports).where(eq(s.labReports.id, id)))[0];
const outboxOf = (id: string) => db.select().from(s.labOutbox).where(eq(s.labOutbox.reportId, id));

/** A report of ENV taken through review and authorisation by the Assistant Manager and the HOD. */
async function authorisedReport(title: string) {
  const lead = await createLead(db, { title, companyId: company.id, companyName: company.name, contactName: "Asha Demo", phone: "9000100002", email: "asha@lab-test.example", deptCodes: ["ENV"] });
  const [po] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, "receipt_of_po"));
  await moveLead(db, lead.id, po.id, { confirmation: { kind: "PO", note: "PO dated 2 Dec" } });
  const [project] = await db.select().from(s.projects).where(eq(s.projects.leadId, lead.id));
  const card = await openJobCard(db, project.id, exec);
  const [tpl] = await db.select().from(s.labTemplates).where(eq(s.labTemplates.code, "salt_spray"));
  const sheet = await createSheet(db, card.id, tpl.id, "Salt spray", exec);
  const report = await createReport(db, card.id, exec, sheet.id);
  await saveReport(db, report.id, { reportDate: today, conclusion: "The samples passed.", customerName: company.name, testName: "Salt spray" }, exec);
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
    company = await createCompany(db, { name: "Demo Lab Test Works Pvt Ltd", addressLine1: "Plot 9, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: false });
  }, 240_000);
  afterAll(() => pool.end());

  it("the head of another department cannot issue the report, and nothing changes; the head of its own department can", async () => {
    const { issueReportAction } = await import("@/lib/actions/lab-report");
    const id = await authorisedReport("Issue by department");
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["PPF"] });
    const refused = await issueReportAction(id);
    expect(refused).toMatchObject({ ok: false });
    expect((refused as { message: string }).message).toMatch(/own departments/);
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
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["PPF"] });
    const refused = await queueReportEmailAction(id, mail);
    expect(refused).toMatchObject({ ok: false });
    expect((refused as { message: string }).message).toMatch(/own departments/);
    expect(await outboxOf(id)).toHaveLength(0);
    current = userAs("Level 4: HOD", { allDepartments: false, departments: ["ENV"] });
    expect(await queueReportEmailAction(id, mail)).toMatchObject({ ok: true });
    expect(await outboxOf(id)).toHaveLength(1);
    current = null;
  });

  it("a role that is not limited to its own departments (Admin) still issues and sends for every department", async () => {
    const { issueReportAction, queueReportEmailAction } = await import("@/lib/actions/lab-report");
    const id = await authorisedReport("Admin issues");
    current = userAs("Admin", { allDepartments: true, departments: [] });
    expect(await issueReportAction(id)).toMatchObject({ ok: true });
    expect(await queueReportEmailAction(id, { toEmail: "asha@lab-test.example", subject: "Report", body: "Attached." })).toMatchObject({ ok: true });
    current = null;
  });
});
