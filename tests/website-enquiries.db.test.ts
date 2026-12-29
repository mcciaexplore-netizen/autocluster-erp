/**
 * Phase 3: website enquiries → CRM. The signed endpoint, routing, HOD limits, visitor and team
 * emails (with a fake sender: nothing leaves the computer), and the "no update" reminder.
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { moveLead, stagesInOrder } from "@/db/lead-writer";
import { ensureDefaultRoles, setUserRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { buildGrants } from "@/lib/auth/can";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { setEmailSender, undeliverable, type OutgoingEmail } from "@/lib/email";
import { leadScopeOf } from "@/lib/crm/lead-scope";
import { afterStageChange, sendWebsiteNudges } from "@/lib/crm/website-notify";
import { receiveWebsiteEnquiry, websiteEnquirySchema } from "@/lib/crm/website-enquiry";
import { ensureWebsiteRoutes, routeFor } from "@/lib/crm/website-routing";
import { handlePublicRequest, ok } from "@/lib/public-api/server";
import { signedHeaders } from "@/lib/public-api/signing";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} })); // the cron routes read the module switches

const sent: OutgoingEmail[] = [];
setEmailSender(async (e) => {
  sent.push(e);
  return { status: "SENT", id: `fake-${sent.length}` };
});
afterAll(async () => {
  setEmailSender(null);
  await pool.end();
});

const KEY = { keyId: "website-test", secret: "x".repeat(48) };
const NOW = new Date("2026-12-02T06:00:00Z");
let ipN = 0;
const nextIp = () => `10.9.${Math.floor(++ipN / 200)}.${ipN % 200}`;

const FORM = {
  serviceId: "rubber-polymer-testing",
  kind: "testing",
  name: "Ravi Kumar",
  company: "Sample Seals Pvt Ltd",
  companyAddress: "Plot 7, Chakan MIDC, Pune",
  gstin: "",
  companyType: "MSME",
  email: "ravi@sampleseals.in",
  phone: "+91 98220 12345",
  subject: "",
  message: "Ozone resistance test for 12 O-rings.",
  consent: true,
  fields: { sampleDescription: "NBR O-rings", sampleCount: "12", nablScope: true },
  source: "https://autocluster.example/services/rubber",
};

function signed(body: unknown, idem: string, at = NOW) {
  const raw = JSON.stringify(body);
  const path = "/api/public/v1/enquiries";
  const headers = signedHeaders(KEY.keyId, KEY.secret, { method: "POST", path, timestamp: Math.floor(at.getTime() / 1000), visitorIp: nextIp(), idempotencyKey: idem, body: raw });
  return new Request(`http://erp.test${path}`, { method: "POST", headers, body: raw });
}

/** The same handler the route uses (without after(): emails are sent before answering here). */
const post = (req: Request, at = NOW) =>
  handlePublicRequest(db, { endpoint: "POST /enquiries", limit: "enquiry", create: true, schema: websiteEnquirySchema }, async ({ db, body, now }) => ok({ reference: (await receiveWebsiteEnquiry(db, body, now)).reference }, 201), req, {}, at, KEY);

/** A signed-in person with these roles and departments, for the HOD checks. */
async function personWithRole(name: string, role: string, depts: string[] | "all") {
  const [tm] = await db.insert(s.teamMembers).values({ name, email: `${name.split(" ")[0].toLowerCase()}@lab.in`, sortOrder: 50 }).returning();
  const [au] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: name, email: `${name.split(" ")[0].toLowerCase()}@lab.in`, canSignIn: true, allDepartments: depts === "all" }).returning();
  const roles = await ensureDefaultRoles(db);
  await setUserRoles(db, au.id, [roles[role]]);
  if (depts !== "all") await db.insert(s.userDepartments).values(depts.map((deptCode) => ({ userId: au.id, deptCode })));
  return tm;
}

describe.skipIf(skip)("website enquiries → CRM (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
    await db.delete(s.apiRequests);
    await db.delete(s.apiRateHits);
    sent.length = 0;
  });

  it("the routing map starts as the website's: departments (EV for batteries), and people by role for the rest", async () => {
    const venue = await personWithRole("Pooja Bhide", "Venue manager", "all");
    const marketing = await personWithRole("Kavita Rao", "Marketing", "all");
    const hr = await personWithRole("Anjali Pawar", "HR", "all");
    await ensureWebsiteRoutes(db);
    const routes = await db.select().from(s.websiteRoutes);
    expect(routes).toHaveLength(13);
    const by = Object.fromEntries(routes.map((r) => [r.serviceId, r]));
    expect([by["prototype-production"].deptCode, by["rapid-prototyping"].deptCode, by["environmental-testing"].deptCode, by["rubber-polymer-testing"].deptCode, by["metrology-cmm"].deptCode, by["ev-battery-testing"].deptCode]).toEqual(["PPF", "RPT", "ENV", "RPL", "MET", "EV"]);
    expect(by["venue-hire"]).toMatchObject({ deptCode: null, assigneeId: venue.id });
    expect([by.tenders.assigneeId, by["incubation-centre"].assigneeId, by["design-centre"].assigneeId, by.general.assigneeId]).toEqual([marketing.id, marketing.id, marketing.id, marketing.id]);
    expect(by.careers.assigneeId).toBe(hr.id); // careers applications go to HR
    expect(by["incubation-centre"]).toMatchObject({ label: "Incubation Centre", deptCode: null });
    expect(by.training.assigneeId).toBeNull(); // nobody holds Training coordinator yet
    // A saved change is kept; an unknown topic goes where "general" goes.
    await db.update(s.websiteRoutes).set({ deptCode: "MET" }).where(eq(s.websiteRoutes.serviceId, "tenders"));
    await ensureWebsiteRoutes(db);
    expect((await routeFor(db, "tenders")).deptCode).toBe("MET");
    expect((await routeFor(db, "no-such-topic")).serviceId).toBe("general");
  });

  it("the department's head gets a bell notice about a website enquiry", async () => {
    const member = await personWithRole("Demo Bell Head", "HOD", ["RPL"]);
    const [head] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.teamMemberId, member.id));
    await ensureWebsiteRoutes(db);
    await db.delete(s.deptPeople).where(eq(s.deptPeople.deptCode, "RPL"));
    await db.insert(s.deptPeople).values({ deptCode: "RPL", userId: head.id, position: "HEAD" });
    const made = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse(FORM), NOW);
    const notices = await db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, `crm:new-enquiry:${made.leadId}`));
    expect(notices.map((x) => [x.userId, x.title])).toEqual([[head.id, `New enquiry ${made.reference}`]]);
  });

  it("a signed enquiry becomes a CRM enquiry: Website source, routed department and person, details, history; the visitor and the team get emails", async () => {
    const hod = await personWithRole("Suresh Nair", "HOD", ["RPL", "ENV"]);
    await ensureWebsiteRoutes(db);
    await db.update(s.websiteRoutes).set({ assigneeId: hod.id, notifyEmail: "polymer@lab.in" }).where(eq(s.websiteRoutes.serviceId, "rubber-polymer-testing"));

    const res = await post(signed(FORM, "form-000001"));
    expect(res.status).toBe(201);
    const { reference } = await res.json();
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.leadNo, reference));
    expect(lead).toMatchObject({ companyName: "Sample Seals Pvt Ltd", contactName: "Ravi Kumar", phone: "9822012345", email: "ravi@sampleseals.in", category: "MSME", assignedTo: hod.id, websiteTopic: "rubber-polymer-testing", websiteRef: null });
    expect(lead.websiteDetails).toMatchObject({ "Sample description": "NBR O-rings", "Sample count": "12", "NABL scope required": true, "Type of company": "MSME" });
    expect(lead.consentAt).toEqual(NOW);
    const [src] = await db.select().from(s.crmSources).where(eq(s.crmSources.id, lead.sourceId));
    expect(src.name).toBe("Website");
    expect((await db.select().from(s.leadDepartments).where(eq(s.leadDepartments.leadId, lead.id))).map((d) => d.deptCode)).toEqual(["RPL"]);
    const [ev] = await db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, lead.id));
    expect(ev).toMatchObject({ type: "CREATED", createdBy: "Website", message: "Created via website (Rubber & polymer testing)" });
    const [act] = await db.select().from(s.activityLog).where(and(eq(s.activityLog.entityId, lead.id), eq(s.activityLog.action, "created via website")));
    expect(act.userId).toBeNull();

    // Acknowledgement with the ERP number; notice to the team inbox and the assigned person.
    expect(sent.map((e) => e.to).sort()).toEqual(["polymer@lab.in", "ravi@sampleseals.in", "suresh@lab.in"]);
    const ack = sent.find((e) => e.to === "ravi@sampleseals.in")!;
    expect(ack.subject).toBe(`We have received your enquiry (${reference})`);
    expect(ack.text).toContain("Dear Ravi Kumar");
    expect(ack.text).toContain("Rubber & polymer testing");
    const log = await db.select().from(s.emailLog).where(eq(s.emailLog.leadId, lead.id));
    expect(log.map((l) => `${l.kind}:${l.status}`).sort()).toEqual(["website-ack:SENT", "website-team:SENT", "website-team:SENT"]);

    // The same form sent twice (same request key): one enquiry, one set of emails.
    const again = await post(signed(FORM, "form-000001", new Date(NOW.getTime() + 30_000)), new Date(NOW.getTime() + 30_000));
    expect(again.status).toBe(201);
    expect((await again.json()).reference).toBe(reference);
    expect(await db.select().from(s.leads).where(eq(s.leads.websiteTopic, "rubber-polymer-testing"))).toHaveLength(1);
    expect(sent).toHaveLength(3);
  });

  it("checks the form again: plain messages for a bad mobile, a bad GSTIN, no consent, an unknown topic", async () => {
    const res = await post(signed({ ...FORM, phone: "12345", gstin: "27ABC", consent: false, serviceId: "rockets" }, "form-bad001"));
    expect(res.status).toBe(422);
    const { errors } = await res.json();
    expect(errors).toMatchObject({
      phone: "The mobile number should have 10 digits, starting with 6, 7, 8 or 9.",
      gstin: "This GSTIN doesn't look right. It has 15 characters, e.g. 27AAACA1234A1Z5.",
      consent: "Please agree to be contacted about your enquiry.",
      serviceId: "Please choose what your enquiry is about.",
    });
    expect(await db.select().from(s.leads).where(sql`${s.leads.websiteTopic} is not null`)).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("a GSTIN links the ERP customer and adds the registered details; a missing attachment stops the form", async () => {
    const [c] = await db.select().from(s.customers).limit(1);
    await db.update(s.customers).set({ gstin: "27AABCS1234K1Z5" }).where(eq(s.customers.id, c.id));
    const r = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse({ ...FORM, gstin: "27aabcs1234k1z5" }), NOW, { notify: false });
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.id, r.leadId));
    expect(lead.customerId).toBe(c.id);
    expect(lead.websiteDetails?.["Registered name (GST)"]).toBeTruthy();
    await expect(receiveWebsiteEnquiry(db, websiteEnquirySchema.parse({ ...FORM, cadFileToken: "no-such-token" }), NOW, { notify: false })).rejects.toThrow(/didn't finish uploading/);
  });

  it("an Incubation Centre registration is its own topic: long answers kept with their labels; a missing pitch deck stops the form", async () => {
    const marketing = await personWithRole("Kavita Rao", "Marketing", "all");
    const long = "Battery packs for two-wheelers overheat in Pune summers. ".repeat(30).trim(); // about 1,700 characters
    const REG = {
      ...FORM,
      serviceId: "incubation-centre",
      kind: "incubation",
      company: "CoolCell Labs",
      companyType: "",
      subject: "CoolCell Labs",
      message: "We would like to join the incubation programme.",
      fields: { startupCategory: "Product", sector: "Automobile", stage: "Proof of Concept", registrationStatus: "NA", problemStatement: long, solution: "Phase-change cooling sleeves.", companyDetail: "" },
    };
    const res = await post(signed(REG, "form-incub01"));
    expect(res.status).toBe(201);
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.leadNo, (await res.json()).reference));
    expect(lead).toMatchObject({ websiteTopic: "incubation-centre", assignedTo: marketing.id, companyName: "CoolCell Labs" });
    expect(lead.websiteDetails).toMatchObject({ "Startup category": "Product", Sector: "Automobile", "Stage of startup": "Proof of Concept", "Registration date (or NA)": "NA", "Problem the startup addresses": long, "Solution the startup provides": "Phase-change cooling sleeves." });
    expect(lead.websiteDetails).not.toHaveProperty("Startup / company detail");
    const [ev] = await db.select().from(s.leadEvents).where(eq(s.leadEvents.leadId, lead.id));
    expect(ev.message).toBe("Created via website (Incubation Centre)");
    await expect(receiveWebsiteEnquiry(db, websiteEnquirySchema.parse({ ...REG, pptFileToken: "no-such-token" }), NOW, { notify: false })).rejects.toThrow(/didn't finish uploading/);
  });

  it("a Design Centre enquiry is its own topic, with the form's answers under their labels", async () => {
    const marketing = await personWithRole("Kavita Rao", "Marketing", "all");
    const res = await post(
      signed(
        {
          ...FORM,
          serviceId: "design-centre",
          kind: "design",
          subject: "Bracket redesign",
          fields: { serviceRequirements: "Reverse Engineering, 3D Modeling", fileInputs: "Photos", output2DFormat: "DWG", output3DFormat: "STEP", needsAssemblyOutputs: true, budgetRange: "₹50,000–1,00,000", msmeType: "Small", ndaRequired: "Yes" },
        },
        "form-design01",
      ),
    );
    expect(res.status).toBe(201);
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.leadNo, (await res.json()).reference));
    expect(lead).toMatchObject({ websiteTopic: "design-centre", assignedTo: marketing.id });
    expect(lead.websiteDetails).toMatchObject({ "Service requirements": "Reverse Engineering, 3D Modeling", "2D output format": "DWG", "3D output format": "STEP", "Exploded view / BOM / assembly drawings": true, "NDA / confidentiality required": "Yes" });
  });

  it("an HOD sees and works only their departments' enquiries, and ones assigned to them", async () => {
    const hod = await personWithRole("Suresh Nair", "HOD", ["RPL", "ENV"]);
    await ensureWebsiteRoutes(db);
    const rpl = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse(FORM), NOW, { notify: false });
    const met = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse({ ...FORM, serviceId: "metrology-cmm" }), NOW, { notify: false });
    const general = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse({ ...FORM, serviceId: "general" }), NOW, { notify: false });
    await db.update(s.leads).set({ assignedTo: hod.id }).where(eq(s.leads.id, general.leadId));

    const role = DEFAULT_ROLES.find((r) => r.name === "HOD")!;
    const grants = buildGrants([{ scopeOwnDepartments: true, permissions: role.permissions }], { allDepartments: false, departments: ["RPL", "ENV"] });
    const scope = leadScopeOf({ grants, teamMemberId: hod.id });
    expect(scope).toEqual({ depts: ["RPL", "ENV"], memberId: hod.id });
    const { leadScopeWhere } = await import("@/lib/crm/lead-scope");
    const seen = (await db.select({ id: s.leads.id }).from(s.leads).where(leadScopeWhere(scope))).map((r) => r.id).sort();
    expect(seen).toEqual([rpl.leadId, general.leadId].sort());
    expect(seen).not.toContain(met.leadId);
    // Everyone else: no limit.
    const sales = buildGrants([{ scopeOwnDepartments: false, permissions: ["crm.view", "crm.edit"] }], { allDepartments: false, departments: ["RPL"] });
    expect(leadScopeOf({ grants: sales, teamMemberId: hod.id })).toBeNull();
    const { assertLeadsInScope } = await import("@/lib/crm/lead-scope");
    await expect(assertLeadsInScope(scope, [rpl.leadId, general.leadId])).resolves.toBeUndefined();
    await expect(assertLeadsInScope(scope, [rpl.leadId, met.leadId])).rejects.toThrow(/only work on enquiries of your own departments/);
  });

  it("the stage email (off by default) goes once per move when switched on; Won reads as confirmed", async () => {
    const r = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse(FORM), NOW, { notify: false });
    const stages = await stagesInOrder(db);
    const second = stages.filter((x) => x.type === "OPEN")[1];
    await moveLead(db, r.leadId, second.id);
    await afterStageChange(db, [r.leadId]);
    expect(sent).toHaveLength(0);
    await db.update(s.settings).set({ websiteStageEmailsEnabled: true });
    await afterStageChange(db, [r.leadId]);
    await afterStageChange(db, [r.leadId]);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain(`is now: ${second.name.toLowerCase()}`);
    await moveLead(db, r.leadId, stages.find((x) => x.type === "WON")!.id);
    await afterStageChange(db, [r.leadId]);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("is now: confirmed");
  });

  it("the no-update reminder goes once, after 48 hours in the first stage, to the person and the team inbox", async () => {
    const hod = await personWithRole("Suresh Nair", "HOD", ["RPL", "ENV"]);
    await ensureWebsiteRoutes(db);
    await db.update(s.websiteRoutes).set({ assigneeId: hod.id, notifyEmail: "polymer@lab.in" }).where(eq(s.websiteRoutes.serviceId, "rubber-polymer-testing"));
    const created = new Date(NOW.getTime() - 49 * 3600_000);
    const waiting = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse(FORM), created, { notify: false });
    const moved = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse(FORM), created, { notify: false });
    const fresh = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse(FORM), new Date(NOW.getTime() - 3600_000), { notify: false });
    await moveLead(db, moved.leadId, (await stagesInOrder(db)).filter((x) => x.type === "OPEN")[1].id);

    expect(await sendWebsiteNudges(db, NOW)).toEqual({ reminded: 1 });
    expect(sent.map((e) => e.to).sort()).toEqual(["polymer@lab.in", "suresh@lab.in"]);
    expect(sent[0].subject).toMatch(/has had no update for 48 hours/);
    const [w] = await db.select().from(s.leads).where(eq(s.leads.id, waiting.leadId));
    expect(w.websiteNudgedAt).toEqual(NOW);
    // The next run (and two at once) send nothing more.
    expect(await Promise.all([sendWebsiteNudges(db, NOW), sendWebsiteNudges(db, NOW)])).toEqual([{ reminded: 0 }, { reminded: 0 }]);
    expect(sent).toHaveLength(2);
    const [f] = await db.select().from(s.leads).where(eq(s.leads.id, fresh.leadId));
    expect(f.websiteNudgedAt).toBeNull();
    // Switched off in Settings: nothing.
    await db.update(s.settings).set({ websiteNudgeEnabled: false });
    expect(await sendWebsiteNudges(db, new Date(NOW.getTime() + 48 * 3600_000))).toEqual({ reminded: 0 });
  });

  it("with no email service set up, nothing fails: the enquiry is saved and its history says each email wasn't sent", async () => {
    const hod = await personWithRole("Suresh Nair", "HOD", ["RPL", "ENV"]);
    await ensureWebsiteRoutes(db);
    await db.update(s.websiteRoutes).set({ assigneeId: hod.id, notifyEmail: "polymer@lab.in" }).where(eq(s.websiteRoutes.serviceId, "rubber-polymer-testing"));
    const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    setEmailSender(null); // the real sender, which finds no settings
    try {
      const res = await post(signed(FORM, "form-noemail"));
      expect(res.status).toBe(201);
      const { reference } = await res.json();
      const [lead] = await db.select().from(s.leads).where(eq(s.leads.leadNo, reference));
      const log = await db.select().from(s.emailLog).where(eq(s.emailLog.leadId, lead.id));
      expect(log.map((l) => l.status)).toEqual(["SKIPPED", "SKIPPED", "SKIPPED"]);
      const history = (await db.select().from(s.leadEvents).where(and(eq(s.leadEvents.leadId, lead.id), eq(s.leadEvents.type, "EMAIL")))).map((e) => e.message).sort();
      expect(history).toEqual([
        "Acknowledgement to the visitor not sent: email not set up (ravi@sampleseals.in)",
        "New-enquiry email to the team not sent: email not set up (polymer@lab.in)",
        "New-enquiry email to the team not sent: email not set up (suresh@lab.in)",
      ]);
      expect(sent).toHaveLength(0);
      // A test address, too, reads "email not set up" while there's no email service.
      const t = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse({ ...FORM, email: "website.check@example.com" }), NOW);
      const [line] = await db.select().from(s.leadEvents).where(and(eq(s.leadEvents.leadId, t.leadId), eq(s.leadEvents.type, "EMAIL"), sql`${s.leadEvents.message} like 'Acknowledgement%'`));
      expect(line.message).toBe("Acknowledgement to the visitor not sent: email not set up (website.check@example.com)");
    } finally {
      if (saved.key !== undefined) process.env.RESEND_API_KEY = saved.key;
      if (saved.from !== undefined) process.env.EMAIL_FROM = saved.from;
      setEmailSender(async (e) => {
        sent.push(e);
        return { status: "SENT", id: `fake-${sent.length}` };
      });
    }
    const r = await receiveWebsiteEnquiry(db, websiteEnquirySchema.parse(FORM), NOW);
    expect(await db.select().from(s.leadEvents).where(and(eq(s.leadEvents.leadId, r.leadId), eq(s.leadEvents.type, "EMAIL")))).toHaveLength(0);
    expect(sent.length).toBeGreaterThan(0);
  });

  it("demo and test addresses never get real email", () => {
    expect(undeliverable("vikram.shah@demo.erpone.example")).toBe(true);
    expect(undeliverable("someone@example.com")).toBe(true);
    expect(undeliverable("ravi@sampleseals.in")).toBe(false);
  });

  it("the 15-minute job refuses anyone but Vercel Cron", async () => {
    const { GET } = await import("@/app/api/cron/every-15-minutes/route");
    const prev = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "c".repeat(32);
    try {
      expect((await GET(new Request("http://erp.test/api/cron/every-15-minutes"))).status).toBe(401);
      const okRes = await GET(new Request("http://erp.test/api/cron/every-15-minutes", { headers: { authorization: `Bearer ${"c".repeat(32)}` } }));
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toMatchObject({ ok: true, websiteReminders: 0, venues: { paymentsTimedOut: 0 } });
    } finally {
      process.env.CRON_SECRET = prev;
    }
  });
});
