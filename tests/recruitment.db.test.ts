/**
 * Issue #92: HR > Recruitment is the one list of job openings, and the website's applications are its pipeline.
 *
 * What it proves, against the real database: an opening added in Recruitment with "Show on website" on is in the website's feed, and switching
 * it off, closing and reopening follow at once (the feed's shape is unchanged: no department or location leaks out); a website application
 * lands under Applied, linked to its opening, with its CV and message; the stages run Applied, Interview, Offered, Hired, Rejected; HR can add
 * an applicant by hand in the same number series; only HR and Admin (careers.applications) may see or change any of it; the openings and
 * applications already there simply show up (nothing is copied); db/manual/2026-12-recruitment-one-list.sql only adds columns and is safe
 * to run twice.
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { receiveJobApplication } from "@/db/job-application-writer";
import { publishedOpenings } from "@/db/openings-writer";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { APPLICATION_STATUS, APPLICATION_STATUSES } from "@/lib/careers/applications";
import type { WebsiteEnquiryBody } from "@/lib/crm/website-enquiry";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
let current: CurrentUser | null = null;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {}, after: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
afterAll(() => pool.end());

const NOW = new Date("2026-12-23T05:00:00Z");
let userId = "";
const as = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
  return { id: userId, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants };
};
const A = () => import("@/lib/actions/recruitment");
const data = async () => (await import("@/lib/recruitment-data")).getRecruitment();
const opening = { title: "Wire EDM Operator", department: "Machine Shop", location: "Pune (Bhosari)", employmentType: "Full-time" as const, qualification: "ITI", experience: "2 years", summary: "Runs the wire EDM machine and keeps its log.", vacancies: 1 };

async function uploadedCv(name = "cv.pdf") {
  const [file] = await db.insert(s.files).values({ kind: "WEBSITE", blobPath: `test/website/${crypto.randomUUID()}/${name}`, fileName: name, size: 1000, mime: "application/pdf", uploadedAt: NOW }).returning();
  const token = crypto.randomUUID().replaceAll("-", "");
  await db.insert(s.websiteFiles).values({ token, fileId: file.id, createdAt: NOW });
  return { token, fileId: file.id };
}
const careersForm = (openingId: string, token?: string): WebsiteEnquiryBody =>
  ({
    serviceId: "careers",
    kind: "careers",
    name: "Asha Deshmukh",
    company: "COEP Technological University",
    email: "asha@coep.ac.in",
    phone: "+91 98220 55555",
    subject: "",
    message: "I would like to apply for the EDM post.",
    consent: true,
    fields: { applicantType: "graduate", position: "Wire EDM Operator", education: "Diploma (Mechanical)", openingId },
    resumeFileToken: token,
    source: "https://autocluster.example/careers",
  }) as unknown as WebsiteEnquiryBody;

describe.skipIf(skip)("HR > Recruitment, the one list of openings (Issue #92)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
    await db.delete(s.jobApplications);
    await db.delete(s.jobApplicationCounters);
    const [tm] = await db.insert(s.teamMembers).values({ name: "Test HR", email: `hr-${crypto.randomUUID()}@lab.in`, sortOrder: 60 }).returning();
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: "Test HR", email: tm.email!, canSignIn: true, allDepartments: true }).returning();
    userId = u.id;
    current = as("HR");
  });

  it("Show on website: on puts a new opening on the website's feed; off, Close and Reopen follow at once; the feed's shape is unchanged", async () => {
    const { saveOpeningAction, setOpeningStatusAction } = await A();
    const r = await saveOpeningAction({ id: null, ...opening, publish: true });
    expect(r.ok).toBe(true);
    const id = (r as { id: string }).id;
    const onSite = async () => (await publishedOpenings(db)).some((o) => o.id === id);
    expect(await onSite()).toBe(true);
    expect(Object.keys((await publishedOpenings(db)).find((o) => o.id === id)!).sort()).toEqual(["experience", "id", "publishedAt", "qualification", "summary", "title", "vacancies"]);
    const [row] = await db.select().from(s.jobOpenings).where(eq(s.jobOpenings.id, id));
    expect([row.department, row.location, row.employmentType, row.status]).toEqual(["Machine Shop", "Pune (Bhosari)", "Full-time", "PUBLISHED"]);

    expect((await setOpeningStatusAction(id, "DRAFT")).ok).toBe(true); // Show on website: off
    expect(await onSite()).toBe(false);
    expect((await saveOpeningAction({ id, ...opening, vacancies: 2, publish: true })).ok).toBe(true); // the sheet's tick puts it back
    expect(await onSite()).toBe(true);
    expect((await saveOpeningAction({ id, ...opening, publish: false })).ok).toBe(true); // and unticking takes it off
    expect(await onSite()).toBe(false);
    await setOpeningStatusAction(id, "PUBLISHED");
    expect((await setOpeningStatusAction(id, "RETIRED")).ok).toBe(true); // Close
    expect(await onSite()).toBe(false);
    expect((await setOpeningStatusAction(id, "DRAFT")).ok).toBe(true); // Reopen: open again, still off the website
    expect(await onSite()).toBe(false);
    const view = await data();
    expect(view.openings.find((o) => o.id === id)).toMatchObject({ status: "DRAFT", department: "Machine Shop", vacancies: 1 });
    expect((await db.select().from(s.jobOpenings).where(eq(s.jobOpenings.id, id))).length).toBe(1); // nothing deleted
  });

  it("a website application lands under Applied, linked to its opening, with its CV and message", async () => {
    const { saveOpeningAction } = await A();
    const id = ((await saveOpeningAction({ id: null, ...opening, publish: true })) as { id: string }).id;
    const cv = await uploadedCv("asha-cv.pdf");
    const r = await receiveJobApplication(db, careersForm(id, cv.token), NOW, { fileExists: async () => ({ size: 1000 }) });
    const view = await data();
    const a = view.applications.find((x) => x.id === r.applicationId)!;
    expect(a).toMatchObject({ stage: "NEW", openingId: id, position: "Wire EDM Operator", name: "Asha Deshmukh", message: "I would like to apply for the EDM post.", fromWebsite: true });
    expect(a.cv).toEqual({ href: `/api/files/${cv.fileId}`, name: "asha-cv.pdf" });
    expect(APPLICATION_STATUS[a.stage].label).toBe("Applied");
    expect(view.openings.find((o) => o.id === id)!.applicants).toEqual({ total: 1, applied: 1 });
  });

  it("stages run Applied, Interview, Offered, Hired, Rejected; the activity log names the application, never the applicant", async () => {
    expect(APPLICATION_STATUSES.map((x) => APPLICATION_STATUS[x].label)).toEqual(["Applied", "Interview", "Offered", "Hired", "Rejected"]);
    const { saveOpeningAction, setApplicationStageAction } = await A();
    const id = ((await saveOpeningAction({ id: null, ...opening, publish: true })) as { id: string }).id;
    const r = await receiveJobApplication(db, careersForm(id), NOW);
    for (const stage of ["SHORTLISTED", "OFFERED", "HIRED", "REJECTED"] as const) {
      expect((await setApplicationStageAction(r.applicationId, stage)).ok).toBe(true);
      expect((await data()).applications.find((x) => x.id === r.applicationId)).toMatchObject({ stage, statusChangedBy: "Test HR" });
    }
    const bad = await setApplicationStageAction(r.applicationId, "MAYBE" as never);
    expect(bad).toEqual({ ok: false, message: "Choose Applied, Interview, Offered, Hired or Rejected." });
    const log = await db.select().from(s.activityLog).where(eq(s.activityLog.entityId, r.applicationId));
    expect(log.map((l) => l.summary).join("\n")).toContain("to Offered");
    expect(log.map((l) => l.summary).join("\n")).not.toMatch(/Asha|Deshmukh|coep/i);
  });

  it("Add an applicant: numbered in the website's series, under Applied, for an open opening only", async () => {
    const { saveOpeningAction, addApplicantAction, setOpeningStatusAction } = await A();
    const id = ((await saveOpeningAction({ id: null, ...opening, publish: false })) as { id: string }).id;
    const web = await receiveJobApplication(db, careersForm(id), NOW);
    const r = await addApplicantAction({ openingId: id, name: "Ravi Kulkarni", email: "ravi@example.in", phone: "98220 11111", message: "Walk-in, CV in the HR file." });
    expect(r.ok).toBe(true);
    const no = (r as { applicationNo: string }).applicationNo;
    expect(no.slice(0, -4)).toBe(web.reference.slice(0, -4)); // same series
    expect(Number(no.slice(-4))).toBe(Number(web.reference.slice(-4)) + 1);
    const a = (await data()).applications.find((x) => x.applicationNo === no)!;
    expect(a).toMatchObject({ stage: "NEW", openingId: id, name: "Ravi Kulkarni", fromWebsite: false, cv: null, message: "Walk-in, CV in the HR file." });
    expect(a.cameFrom).toBe("Added in HR > Recruitment by Test HR");

    expect(await addApplicantAction({ openingId: id, name: "R", email: "", phone: "", message: "" })).toEqual({ ok: false, message: "Enter the applicant's name." });
    expect(await addApplicantAction({ openingId: id, name: "Ravi", email: "not-an-email", phone: "", message: "" })).toEqual({ ok: false, message: "That email address doesn't look right." });
    expect(await addApplicantAction({ openingId: "", name: "Ravi", email: "", phone: "", message: "" })).toEqual({ ok: false, message: "Choose the opening this applicant is for." });
    await setOpeningStatusAction(id, "RETIRED");
    expect(await addApplicantAction({ openingId: id, name: "Ravi", email: "", phone: "", message: "" })).toEqual({ ok: false, message: "That opening is closed. Reopen it first, or choose another." });
  });

  it("HR and Admin only: other roles (Manager and Marketing, who held Job openings) can neither see nor change Recruitment", async () => {
    expect(DEFAULT_ROLES.filter((r) => r.permissions.includes("careers.applications")).map((r) => r.name)).toEqual(["Admin", "HR"]);
    const { saveOpeningAction, setOpeningStatusAction, setApplicationStageAction, addApplicantAction } = await A();
    const id = ((await saveOpeningAction({ id: null, ...opening, publish: true })) as { id: string }).id;
    const r = await receiveJobApplication(db, careersForm(id), NOW);
    current = as("Admin");
    expect((await data()).applications).toHaveLength(1);
    for (const role of ["Manager", "Marketing", "Viewer"]) {
      current = as(role);
      await expect(data()).rejects.toThrow();
      expect((await saveOpeningAction({ id: null, ...opening, title: "Should not save", publish: true })).ok).toBe(false);
      expect((await setOpeningStatusAction(id, "RETIRED")).ok).toBe(false);
      expect((await setApplicationStageAction(r.applicationId, "HIRED")).ok).toBe(false);
      expect((await addApplicantAction({ openingId: id, name: "Nobody", email: "", phone: "", message: "" })).ok).toBe(false);
    }
    const [o] = await db.select().from(s.jobOpenings).where(eq(s.jobOpenings.id, id));
    expect(o.status).toBe("PUBLISHED");
    expect((await db.select().from(s.jobOpenings).where(eq(s.jobOpenings.title, "Should not save"))).length).toBe(0);
  });

  it("the openings and applications already there show up as they are: nothing is copied, nothing changes", async () => {
    const before = await db.select().from(s.jobOpenings);
    // An application from before Recruitment: status NEW, no department on its opening.
    const pub = before.find((o) => o.status === "PUBLISHED")!;
    await db.insert(s.jobApplications).values({ applicationNo: "ACDRI/JA/2026-27/0001", fy: "2026-27", seq: 1, openingId: pub.id, position: pub.title, name: "Earlier Applicant", message: "Sent in November.", consentAt: NOW });
    const view = await data();
    expect(view.openings.map((o) => o.id).sort()).toEqual(before.map((o) => o.id).sort());
    expect(view.openings.find((o) => o.id === pub.id)).toMatchObject({ department: "", location: "", employmentType: "", status: "PUBLISHED" });
    expect(view.applications).toHaveLength(1);
    expect(view.applications[0]).toMatchObject({ stage: "NEW", openingId: pub.id, name: "Earlier Applicant" });
    expect(await db.select().from(s.jobOpenings)).toEqual(before);
    expect((await db.select().from(s.jobApplications)).length).toBe(1);
  });
});

describe("db/manual/2026-12-recruitment-one-list.sql", () => {
  const sql = readFileSync("db/manual/2026-12-recruitment-one-list.sql", "utf8");
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

  it("is listed in ORDER.txt once, after the openings file; it only adds three columns, each IF NOT EXISTS", () => {
    expect(order.filter((f) => f === "2026-12-recruitment-one-list.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-recruitment-one-list.sql")).toBeGreaterThan(order.indexOf("2026-12-website-phase9-openings.sql"));
    for (const bad of [/\bDELETE\b/i, /\bUPDATE\b/i, /\bDROP\b/i, /\bTRUNCATE\b/i, /\bINSERT\b/i, /\bCREATE\b/i]) expect(code).not.toMatch(bad);
    expect(code.match(/ADD COLUMN IF NOT EXISTS/g)).toHaveLength(3);
  });

  it.skipIf(skip)("on a database from before it: adds the columns, keeps every row, and a second run changes nothing", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query(`alter table job_openings drop column department, drop column location, drop column employment_type`);
      const rows = (await c.query("select id, title, status from job_openings order by id")).rows;
      await c.query(sql);
      await c.query(sql);
      const cols = (await c.query(`select column_name, column_default, is_nullable from information_schema.columns where table_name = 'job_openings' and column_name in ('department','location','employment_type') order by column_name`)).rows;
      expect(cols).toEqual(["department", "employment_type", "location"].map((n) => ({ column_name: n, column_default: "''::text", is_nullable: "NO" })));
      expect((await c.query("select id, title, status from job_openings order by id")).rows).toEqual(rows);
      expect((await c.query("select count(*)::int as n from job_openings where department <> '' or location <> '' or employment_type <> ''")).rows[0].n).toBe(0);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
