/**
 * Job applications from the website's careers form: they never become CRM enquiries. They go to job_applications with
 * their CV; only HR and Admin (careers.applications) may see them or open the CV; HR is told (Admin until someone holds
 * HR). Also the one-off move of careers enquiries already in the CRM (db/once/2026-12-careers-move-from-crm.sql).
 */
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { receiveJobApplication, setApplicationStatus } from "@/db/job-application-writer";
import { UserFacingError } from "@/db/quote-writer";
import { ensureDefaultRoles, setUserRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { applicationRecipients, notifyNewJobApplication } from "@/lib/careers/notify";
import { receiveWebsiteEnquiry, type WebsiteEnquiryBody } from "@/lib/crm/website-enquiry";
import { listWebsiteRoutes } from "@/lib/crm/website-routing";
import { setEmailSender, type OutgoingEmail } from "@/lib/email";
import { mayOpenFile } from "@/lib/file-access";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));

const sent: OutgoingEmail[] = [];
setEmailSender(async (e) => {
  sent.push(e);
  return { status: "SENT", id: `fake-${sent.length}` };
});
afterAll(async () => {
  setEmailSender(null);
  await pool.end();
});

const NOW = new Date("2026-12-16T06:00:00Z");
const exists = async () => ({ size: 1000 });

/** An uploaded CV waiting to be attached, as the website's upload endpoint leaves it. */
async function uploadedCv(name = "cv.pdf") {
  const [file] = await db.insert(s.files).values({ kind: "WEBSITE", blobPath: `test/website/${crypto.randomUUID()}/${name}`, fileName: name, size: 1000, mime: "application/pdf", uploadedAt: NOW }).returning();
  const token = crypto.randomUUID().replaceAll("-", "");
  await db.insert(s.websiteFiles).values({ token, fileId: file.id, createdAt: NOW });
  return { token, fileId: file.id };
}

const careersForm = (token?: string): WebsiteEnquiryBody =>
  ({
    serviceId: "careers",
    kind: "careers",
    name: "Asha Deshmukh",
    company: "COEP Technological University",
    email: "asha@coep.ac.in",
    phone: "+91 98220 55555",
    subject: "",
    message: "I would like to apply.",
    consent: true,
    fields: { applicantType: "graduate", position: "quotation and ERP executive", education: "B.E. Mechanical" },
    resumeFileToken: token,
    source: "https://autocluster.example/careers",
  }) as unknown as WebsiteEnquiryBody;

/** A CRM enquiry from the website's contact form (the demo data has none). */
async function enquiry(name: string) {
  const body = { serviceId: "rubber-polymer-testing", kind: "testing", name, company: "Sample Seals Pvt Ltd", email: "ravi@sampleseals.in", phone: "+91 98220 12345", subject: "", message: "Ozone test.", consent: true, fields: {} };
  const r = await receiveWebsiteEnquiry(db, body as unknown as WebsiteEnquiryBody, NOW, { notify: false });
  const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, r.leadId));
  return lead;
}

async function person(name: string, role: string) {
  const email = `${name.split(" ")[0].toLowerCase()}@lab.in`;
  const [tm] = await db.insert(s.teamMembers).values({ name, email, sortOrder: 60 }).returning();
  const [au] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: name, email, canSignIn: true, allDepartments: true }).returning();
  const roles = await ensureDefaultRoles(db);
  await setUserRoles(db, au.id, [roles[role]]);
  return { tm, au, email };
}

const grantsOf = (role: string, depts: string[] = []) => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  return { grants: buildGrants([{ scopeOwnDepartments: !!r.scopeOwnDepartments, permissions: r.permissions }], { allDepartments: !depts.length, departments: depts }), teamMemberId: "00000000-0000-0000-0000-000000000000", id: "00000000-0000-0000-0000-000000000000" };
};

describe.skipIf(skip)("job applications (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
    await db.delete(s.jobApplications);
    await db.delete(s.jobApplicationCounters);
    sent.length = 0;
  });

  it("a careers form becomes a job application with its CV, matched to the opening, and never a CRM enquiry", async () => {
    const [opening] = await db.insert(s.jobOpenings).values({ title: "Quotation and ERP Executive", summary: "Quotes and ERP entries.", status: "PUBLISHED", updatedBy: "Test" }).returning();
    const leadsBefore = (await db.select({ id: s.leads.id }).from(s.leads)).length;
    const cv = await uploadedCv();

    const r = await receiveJobApplication(db, careersForm(cv.token), NOW, { fileExists: exists });
    expect(r.reference).toMatch(/^(.+\/)?JA\/2026-27\/0001$/);
    const [a] = await db.select().from(s.jobApplications).where(eq(s.jobApplications.id, r.applicationId));
    expect(a).toMatchObject({ name: "Asha Deshmukh", email: "asha@coep.ac.in", collegeOrCompany: "COEP Technological University", applicantType: "Fresh graduate", qualification: "B.E. Mechanical", cvFileId: cv.fileId, status: "NEW" });
    const [matched] = await db.select().from(s.jobOpenings).where(eq(s.jobOpenings.id, a.openingId!));
    expect(matched.title.replace(/^BDCO: /, "").replace("&", "and").toLowerCase()).toBe(opening.title.toLowerCase());
    expect((await db.select({ id: s.leads.id }).from(s.leads)).length).toBe(leadsBefore);

    // The activity log names the application, never the applicant.
    const [log] = await db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, "job_application"), eq(s.activityLog.entityId, a.id)));
    expect(log.summary).not.toContain("Asha");

    // The next one takes the next number; the CRM path refuses careers outright.
    expect((await receiveJobApplication(db, careersForm(), NOW)).reference).toMatch(/\/JA\/2026-27\/0002$/);
    await expect(receiveWebsiteEnquiry(db, careersForm(), NOW)).rejects.toThrow();
    expect((await listWebsiteRoutes(db)).map((x) => x.serviceId)).not.toContain("careers");
  });

  it("\"Apply for this role\" sends the opening's id: it files there even after the title changes; a bad id falls back to the title", async () => {
    const [vmc] = await db.insert(s.jobOpenings).values({ title: "VMC Setter (night shift)", summary: "Sets up the VMC.", status: "PUBLISHED", updatedBy: "Test" }).returning();
    await db.update(s.jobOpenings).set({ title: "VMC Setter" }).where(eq(s.jobOpenings.id, vmc.id));
    const form = (fields: Record<string, string>) => ({ ...careersForm(), fields: { applicantType: "graduate", ...fields } }) as unknown as WebsiteEnquiryBody;
    const one = async (fields: Record<string, string>) => {
      const r = await receiveJobApplication(db, form(fields), NOW);
      return (await db.select().from(s.jobApplications).where(eq(s.jobApplications.id, r.applicationId)))[0];
    };
    expect(await one({ position: "VMC Setter (night shift)", openingId: vmc.id })).toMatchObject({ openingId: vmc.id, position: "VMC Setter (night shift)" });
    expect(await one({ position: "", openingId: vmc.id.toUpperCase() })).toMatchObject({ openingId: vmc.id, position: "VMC Setter" });
    expect((await one({ position: "VMC Setter", openingId: "not-an-id" })).openingId).toBe(vmc.id);
    expect((await one({ position: "Graduate trainee", openingId: "00000000-0000-4000-8000-000000000000" })).openingId).toBeNull();
  });

  it("only HR and Admin may open a CV; other website files stay with the CRM enquiry they belong to", async () => {
    const cv = await uploadedCv();
    await receiveJobApplication(db, careersForm(cv.token), NOW, { fileExists: exists });
    const f = { id: cv.fileId, kind: "WEBSITE" as const };
    expect(await mayOpenFile(db, grantsOf("Admin"), f)).toBe(true);
    expect(await mayOpenFile(db, grantsOf("HR"), f)).toBe(true);
    for (const role of ["Sales", "Manager", "Viewer", "Marketing", "HOD"]) {
      if (DEFAULT_ROLES.some((x) => x.name === role)) expect(await mayOpenFile(db, grantsOf(role, role === "HOD" ? ["RPL"] : []), f), role).toBe(false);
    }
    // An upload attached to nothing: nobody, not even with crm.view.
    const loose = await uploadedCv("drawing.pdf");
    expect(await mayOpenFile(db, grantsOf("Admin"), { id: loose.fileId, kind: "WEBSITE" })).toBe(false);
    // Attached to an enquiry: whoever sees CRM enquiries.
    const lead = await enquiry("Ravi Kumar");
    await db.insert(s.leadFiles).values({ leadId: lead.id, fileId: loose.fileId, label: "Drawing / CAD file" });
    expect(await mayOpenFile(db, grantsOf("Admin"), { id: loose.fileId, kind: "WEBSITE" })).toBe(true);
  });

  it("tells whoever holds HR, or the Admins until someone does, with no personal details; the applicant gets an acknowledgement", async () => {
    const admin = await person("Meera Joshi", "Admin");
    const r1 = await receiveJobApplication(db, careersForm(), NOW);
    const before = await applicationRecipients(db);
    expect(before.role).toBe("Admin");
    expect(before.emails).toContain(admin.email);

    const hr = await person("Anjali Pawar", "HR");
    expect(await applicationRecipients(db)).toEqual({ role: "HR", emails: [hr.email] });
    await notifyNewJobApplication(db, r1.applicationId);
    await notifyNewJobApplication(db, r1.applicationId); // sent once only
    expect(sent.map((e) => e.to).sort()).toEqual(["anjali@lab.in", "asha@coep.ac.in"]);
    const notice = sent.find((e) => e.to === hr.email)!;
    expect(notice.text).toContain("/hr/recruitment"); // HR > Recruitment, Issue #92
    expect(`${notice.subject}\n${notice.text}`).not.toMatch(/Asha|Deshmukh|asha@coep|98220|COEP/);
    expect(sent.find((e) => e.to === "asha@coep.ac.in")!.text).toContain(r1.reference);
  });

  it("status (Recruitment's stage): Applied, Interview, Offered, Hired or Rejected, with who changed it", async () => {
    const r = await receiveJobApplication(db, careersForm(), NOW);
    await setApplicationStatus(db, r.applicationId, "SHORTLISTED", "Anjali Pawar", NOW);
    const [a] = await db.select().from(s.jobApplications).where(eq(s.jobApplications.id, r.applicationId));
    expect(a).toMatchObject({ status: "SHORTLISTED", statusChangedBy: "Anjali Pawar" });
    await expect(setApplicationStatus(db, r.applicationId, "MAYBE" as never, "x", NOW)).rejects.toBeInstanceOf(UserFacingError);
  });

  it("the one-off move takes careers enquiries out of the CRM, CV and all, and is safe to run twice", async () => {
    await db.insert(s.jobOpenings).values({ title: "Quotation and ERP Executive", summary: "Quotes and ERP entries.", status: "PUBLISHED", updatedBy: "Test" });
    const lead = await enquiry("Nikhil Test");
    const other = await enquiry("Ravi Kumar");
    await db
      .update(s.leads)
      .set({ websiteTopic: "careers", contactName: "Nikhil Test", companyName: "Nikhil Test", email: "nikhil@mail.in", phone: "9822000000", notes: "Please consider me.", websiteDetails: { "Applying for": "Quotation and ERP Executive", "Applicant type": "Fresh graduate", "Education / qualification": "B.Com" } })
      .where(eq(s.leads.id, lead.id));
    const cv = await uploadedCv("Nikhil CV.pdf");
    await db.insert(s.leadFiles).values({ leadId: lead.id, fileId: cv.fileId, label: "Résumé" });
    await db.insert(s.activityLog).values({ userId: null, area: "CRM", action: "created via website", entityType: "lead", entityId: lead.id, summary: "Created via website: Nikhil Test" });
    await db.insert(s.emailLog).values({ kind: "website-ack", toAddress: "nikhil@mail.in", subject: "x", status: "SENT", leadId: lead.id });

    const move = readFileSync("db/once/2026-12-careers-move-from-crm.sql", "utf8");
    await pool.query(move);
    await pool.query(move);

    const apps = await db.select().from(s.jobApplications);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ name: "Nikhil Test", collegeOrCompany: "", email: "nikhil@mail.in", position: "Quotation and ERP Executive", applicantType: "Fresh graduate", qualification: "B.Com", message: "Please consider me.", cvFileId: cv.fileId, movedFrom: lead.leadNo, status: "NEW" });
    expect(apps[0].openingId).not.toBeNull();
    expect(apps[0].createdAt).toEqual(lead.createdAt);
    expect(await db.select().from(s.leads).where(eq(s.leads.id, lead.id))).toHaveLength(0);
    expect(await db.select().from(s.leads).where(eq(s.leads.websiteTopic, "careers"))).toHaveLength(0);
    expect(await db.select().from(s.emailLog).where(eq(s.emailLog.toAddress, "nikhil@mail.in"))).toHaveLength(0);
    expect(await db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, "lead"), eq(s.activityLog.entityId, lead.id)))).toHaveLength(0);
    expect(await db.select().from(s.leads).where(eq(s.leads.id, other.id))).toHaveLength(1);
    expect(apps[0].applicationNo).toMatch(new RegExp(`JA/${lead.fy}/0001$`));
    // A later application in the same year continues the numbering.
    if (lead.fy === "2026-27") expect((await receiveJobApplication(db, careersForm(), NOW)).reference).toMatch(/\/JA\/2026-27\/0002$/);
    // The CV now goes by the application: HR may open it, a sales role may not.
    expect(await mayOpenFile(db, grantsOf("HR"), { id: cv.fileId, kind: "WEBSITE" })).toBe(true);
  });
});
