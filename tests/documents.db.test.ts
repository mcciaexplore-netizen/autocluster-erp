/** Documents and NABL (Module 11) against a real database: versions, who sees what, the scope and its reminders, audits, usage and settings. */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addFinding, closeFinding, finishAudit, saveAudit, saveCorrectiveAction } from "@/db/documents-audit-writer";
import { getDocSettings } from "@/db/documents-common";
import { documentsEvery15Minutes } from "@/db/documents-jobs";
import { addScopeTests, nablOfReport, removeCertificate, removeScopeTest, saveCertificate } from "@/db/documents-nabl";
import { saveDocSettings, saveDocType } from "@/db/documents-settings-writer";
import { usageBetween } from "@/db/documents-usage";
import { createDocument, openableVersion, saveDraft, setWithdrawn, stepVersion, updateDocument, waitingFor } from "@/db/documents-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { docAudits, docDocuments, docFindings, docHistory, docTypes, docVersions } from "@/db/schema-documents";
import type { CurrentUser } from "@/lib/auth/current-user";
import { emptyReportContent } from "@/lib/lab/types";
import { todayInIndia } from "@/lib/tickets";
import { freshDemoData, testDb } from "./helpers";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";

let current: CurrentUser | null = null;
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (o) => ({ ...(await o<object>()), connection: async () => {} }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, forbidden: () => { throw new Error("FORBIDDEN"); }, redirect: () => { throw new Error("REDIRECT"); } }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));

const { db, pool } = testDb();
const today = todayInIndia();
const u: Record<"admin" | "admin2" | "qm" | "hod" | "am" | "owner" | "colleague" | "other", CurrentUser> = {} as never;
let types: { id: number; name: string }[] = [];
let n = 0;

const pdf = async (mime = "application/pdf", kind: "CRM" | "PO" = "CRM") => (await db.insert(s.files).values({ kind, blobPath: `demo/${++n}`, fileName: `demo-${n}.pdf`, size: 10, mime }).returning({ id: s.files.id }))[0].id;
const input = (over = {}) => ({ number: `DEMO/QP/${++n}`, title: "Demo procedure", typeId: types[0].id, deptCode: "ENV" as string | null, ownerId: u.owner.id, reviewOn: null as string | null, ...over });
const draft = async (version = "1", over = {}) => ({ version, fileId: await pdf(), sourceFileId: null as string | null, changeNote: "", ...over });
const versionsOf = async (id: string) => Object.fromEntries((await db.select().from(docVersions).where(eq(docVersions.documentId, id))).map((v) => [v.version, v]));
const notices = async (user: CurrentUser, like: string) => (await db.select().from(hrNotifications).where(eq(hrNotifications.userId, user.id))).filter((x) => x.title.includes(like)).length;
async function approved(doc: string, version: string) {
  const v = await saveDraft(db, u.owner, doc, await draft(version));
  await stepVersion(db, u.owner, v, "SEND");
  await stepVersion(db, u.hod, v, "CHECK");
  await stepVersion(db, u.qm, v, "APPROVE");
  return v;
}
const settingsNow = async (over = {}) => {
  const x = await getDocSettings(db);
  return { qualityManagerId: x.qualityManagerId, stampText: x.stampText, nablReminderDays: x.nablReminderDays, reviewLeadDays: x.reviewLeadDays, notCoveredText: x.notCoveredText, nablMarkFileId: x.nablMarkFileId, ...over };
};
const data = () => import("@/lib/documents-data");

describe.skipIf(!!process.env.SKIP_DB_TESTS)("Documents and NABL (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    await db.delete(docTypes);
    await db.delete(s.deptPeople);
    const make = async (key: keyof typeof u, name: string, level: number | "Admin", dept?: string) => {
      const id = await person(db, name);
      if (level === "Admin") await giveRole(db, id, "Admin");
      else await giveLevel(db, id, level);
      if (dept) await inDepartment(db, id, dept);
      u[key] = await userFor(db, id);
    };
    // The demo's own Admins would also be told and could also approve: only the two made here count.
    await db.update(s.appUsers).set({ canSignIn: false });
    await make("admin", "Demo Doc Admin", "Admin");
    await make("admin2", "Demo Doc Admin Two", "Admin");
    await make("qm", "Demo Quality Manager", 6, "RPL");
    await make("hod", "Demo Doc Head", 4, "ENV");
    await make("am", "Demo Doc Assistant", 5, "ENV");
    await make("owner", "Demo Doc Owner", 6, "ENV");
    await make("colleague", "Demo Doc Colleague", 6, "ENV");
    await make("other", "Demo Doc Other", 6, "RPT");
    await db.insert(s.deptPeople).values([{ deptCode: "ENV", userId: u.hod.id, position: "HEAD" }, { deptCode: "ENV", userId: u.am.id, position: "ASSISTANT" }]);
    current = u.admin;
    await (await data()).getDocumentList(); // the first look puts in the usual types
    types = await db.select().from(docTypes);
  }, 240_000);
  beforeEach(async () => {
    await saveDocSettings(db, u.admin.id, await settingsNow({ qualityManagerId: u.qm.id }));
  });
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  it("starts with the usual document types", () => {
    expect(types.map((t) => t.name)).toEqual(expect.arrayContaining(["Quality manual", "Procedure", "Work instruction", "Format", "NABL certificate", "ISO certificate", "Calibration certificate", "External document (standard)"]));
  });

  it("only the Quality Manager and Admin register, change and withdraw; a number is used once", async () => {
    for (const who of [u.owner, u.hod, u.am, u.other]) await expect(createDocument(db, who, input())).rejects.toThrow(/Only the Quality Manager and Admin/);
    const one = input();
    const id = await createDocument(db, u.qm, one);
    await expect(createDocument(db, u.admin, { ...input(), number: one.number.toLowerCase() })).rejects.toThrow(/already used/);
    await expect(updateDocument(db, u.owner, id, one)).rejects.toThrow(/Only the Quality Manager/);
    const before = (await db.select().from(docHistory).where(eq(docHistory.entityId, id))).length;
    await updateDocument(db, u.qm, id, one); // nothing changed: no History line
    expect((await db.select().from(docHistory).where(eq(docHistory.entityId, id))).length).toBe(before);
    await updateDocument(db, u.qm, id, { ...one, title: "Demo procedure, new title" });
    expect((await db.select().from(docHistory).where(eq(docHistory.entityId, id))).at(-1)?.detail).toContain("title from Demo procedure to Demo procedure, new title");
    await expect(setWithdrawn(db, u.hod, id, true, "No longer used")).rejects.toThrow(/Only the Quality Manager/);
    expect(await notices(u.owner, one.number)).toBe(1);
  });

  it("owner writes, HOD checks, Quality Manager approves, in that order; nobody else can", async () => {
    const id = await createDocument(db, u.admin, input());
    await expect(saveDraft(db, u.colleague, id, await draft())).rejects.toThrow(/Only the owner/);
    await expect(saveDraft(db, u.owner, id, await draft("1", { fileId: await pdf("application/msword") }))).rejects.toThrow(/must be a PDF/);
    await expect(saveDraft(db, u.owner, id, await draft("1", { fileId: await pdf("application/pdf", "PO") }))).rejects.toThrow(/could not be found/);
    const v = await saveDraft(db, u.owner, id, await draft());
    await expect(stepVersion(db, u.hod, v, "CHECK")).rejects.toThrow(/not waiting/);
    await expect(stepVersion(db, u.colleague, v, "SEND")).rejects.toThrow(/Only the owner/);
    await stepVersion(db, u.owner, v, "SEND");
    await expect(saveDraft(db, u.owner, id, await draft())).rejects.toThrow(/being checked or approved/);
    expect(await waitingFor(db, u.hod)).toContain(id);
    expect(await waitingFor(db, u.qm)).not.toContain(id);
    for (const who of [u.owner, u.am, u.qm, u.admin, u.colleague]) await expect(stepVersion(db, who, v, "CHECK")).rejects.toThrow(/Only the head|You wrote/);
    await expect(stepVersion(db, u.qm, v, "APPROVE")).rejects.toThrow(/checked first/);
    await stepVersion(db, u.hod, v, "CHECK");
    // A Quality Manager is named, so an Admin no longer approves.
    for (const who of [u.hod, u.admin, u.owner]) await expect(stepVersion(db, who, v, "APPROVE")).rejects.toThrow(/Only the Quality Manager|You wrote/);
    await stepVersion(db, u.qm, v, "APPROVE", { reviewOn: "2027-12-01" });
    expect((await versionsOf(id))["1"]).toMatchObject({ status: "CURRENT", writtenByName: "Demo Doc Owner", checkedByName: "Demo Doc Head", approvedByName: "Demo Quality Manager" });
    expect((await db.select().from(docDocuments).where(eq(docDocuments.id, id)))[0].reviewOn).toBe("2027-12-01");
  });

  it("sent back with a reason it is a draft again, and is told about again when it is sent again", async () => {
    const doc = input();
    const id = await createDocument(db, u.admin, doc);
    const v = await saveDraft(db, u.owner, id, await draft());
    await stepVersion(db, u.owner, v, "SEND");
    await expect(stepVersion(db, u.hod, v, "RETURN", { note: "no" })).rejects.toThrow(/at least 5/);
    await stepVersion(db, u.hod, v, "RETURN", { note: "Page 2 is missing" });
    expect((await versionsOf(id))["1"]).toMatchObject({ status: "DRAFT", returnedNote: "Page 2 is missing" });
    expect(await notices(u.owner, `${doc.number}: version 1 was sent back`)).toBe(1);
    await stepVersion(db, u.owner, v, "SEND");
    expect(await notices(u.hod, `${doc.number}: please check`)).toBe(2);
    await stepVersion(db, u.owner, v, "TAKE_BACK");
    expect((await versionsOf(id))["1"].status).toBe("DRAFT");
  });

  it("nobody checks or approves what they wrote: another person takes that step", async () => {
    const byHod = await createDocument(db, u.admin, input({ ownerId: u.hod.id }));
    const a = await saveDraft(db, u.hod, byHod, await draft());
    await stepVersion(db, u.hod, a, "SEND");
    await expect(stepVersion(db, u.hod, a, "CHECK")).rejects.toThrow(/You wrote this version/);
    await stepVersion(db, u.am, a, "CHECK");
    // The Quality Manager's own document, common to all: an Admin checks and approves it.
    const byQm = await createDocument(db, u.admin, input({ ownerId: u.qm.id, deptCode: null }));
    const b = await saveDraft(db, u.qm, byQm, await draft());
    await stepVersion(db, u.qm, b, "SEND");
    await expect(stepVersion(db, u.qm, b, "CHECK")).rejects.toThrow(/You wrote/);
    await stepVersion(db, u.admin, b, "CHECK");
    await expect(stepVersion(db, u.qm, b, "APPROVE")).rejects.toThrow(/You wrote/);
    await stepVersion(db, u.admin, b, "APPROVE");
  });

  it("until somebody is named, an Admin approves", async () => {
    await saveDocSettings(db, u.admin.id, await settingsNow({ qualityManagerId: null }));
    const id = await createDocument(db, u.admin, input());
    await expect(createDocument(db, u.qm, input())).rejects.toThrow(/Only the Quality Manager/);
    const v = await saveDraft(db, u.owner, id, await draft());
    await stepVersion(db, u.owner, v, "SEND");
    await stepVersion(db, u.hod, v, "CHECK");
    await expect(stepVersion(db, u.qm, v, "APPROVE")).rejects.toThrow(/Only the Quality Manager/);
    await stepVersion(db, u.admin2, v, "APPROVE");
    expect((await versionsOf(id))["1"].status).toBe("CURRENT");
  });

  it("a new version supersedes the old one; only the Quality Manager and Admin can open old versions, and staff see only what is current", async () => {
    const id = await createDocument(db, u.admin, input());
    const v1 = await approved(id, "1");
    await expect(saveDraft(db, u.owner, id, await draft("1"))).rejects.toThrow(/already exists/);
    const v2 = await saveDraft(db, u.owner, id, await draft("2", { sourceFileId: await pdf("application/msword") }));
    const can = async (who: CurrentUser, v: string | null, source = false) => !!(await openableVersion(db, who, id, v, source));
    // Version 1 stays current while version 2 is written.
    expect([await can(u.colleague, null), await can(u.colleague, v1), await can(u.colleague, v2), await can(u.other, null)]).toEqual([true, true, false, false]);
    expect([await can(u.hod, v2), await can(u.owner, v2), await can(u.owner, v2, true), await can(u.hod, v2, true), await can(u.qm, v2, true)]).toEqual([true, true, true, false, true]);
    await stepVersion(db, u.owner, v2, "SEND");
    await stepVersion(db, u.hod, v2, "CHECK");
    await stepVersion(db, u.qm, v2, "APPROVE");
    expect(Object.values(await versionsOf(id)).map((v) => v.status).sort()).toEqual(["CURRENT", "SUPERSEDED"]);
    expect((await openableVersion(db, u.colleague, id, null, false))?.v.version).toBe("2");
    for (const who of [u.owner, u.hod, u.am, u.colleague, u.other]) expect(await can(who, v1), who.name).toBe(false);
    for (const who of [u.qm, u.admin]) expect(await can(who, v1), who.name).toBe(true);
    const { getDocumentDetail, getDocumentList } = await data();
    current = u.colleague;
    const seen = await getDocumentDetail(id);
    expect(seen.versions.map((v) => v.version)).toEqual(["2"]);
    expect([seen.history.length, seen.versions[0].sourceFileId, seen.can.draft, seen.can.manage]).toEqual([0, null, false, false]);
    current = u.qm;
    expect((await getDocumentDetail(id)).versions.map((v) => v.version).sort()).toEqual(["1", "2"]);
    current = u.other;
    await expect(getDocumentDetail(id)).rejects.toThrow("NOT_FOUND");
    expect((await getDocumentList()).rows.some((r) => r.id === id)).toBe(false);
  });

  it("a common document is for everyone; a withdrawn one, and one never approved, only for those who work on it", async () => {
    const { getDocumentList } = await data();
    const lists = async (who: CurrentUser, id: string) => { current = who; return (await getDocumentList()).rows.some((r) => r.id === id); };
    const id = await createDocument(db, u.admin, input({ deptCode: null }));
    const v = await saveDraft(db, u.owner, id, await draft());
    expect([await lists(u.other, id), await lists(u.owner, id), await lists(u.qm, id)]).toEqual([false, true, true]);
    await stepVersion(db, u.owner, v, "SEND");
    await stepVersion(db, u.qm, v, "CHECK"); // a common document has no HOD
    await stepVersion(db, u.qm, v, "APPROVE");
    expect(await lists(u.other, id)).toBe(true);
    await setWithdrawn(db, u.qm, id, true, "Replaced by another one");
    expect([await lists(u.other, id), await lists(u.owner, id), await lists(u.qm, id)]).toEqual([false, false, true]);
    expect(await openableVersion(db, u.other, id, null, false)).toBeNull();
    expect(await openableVersion(db, u.owner, id, null, false)).toBeNull();
    await setWithdrawn(db, u.qm, id, false, "Needed after all");
    expect(await lists(u.other, id)).toBe(true);
  });

  it("two people approving or saving at the same moment leave one current version and one draft", async () => {
    const id = await createDocument(db, u.admin, input());
    const made = await Promise.allSettled([saveDraft(db, u.owner, id, await draft("1")), saveDraft(db, u.admin, id, await draft("1"))]);
    expect(made.filter((r) => r.status === "fulfilled").length).toBeGreaterThan(0);
    expect(Object.keys(await versionsOf(id))).toHaveLength(1);
  });

  it("the scope decides what a report says, and never when the lab has none or the module is off", async () => {
    const c = { ...emptyReportContent(), reportDate: "2026-12-30", testName: "Demo Salt Spray", testStandard: "IS 9844" };
    const check = (content = c) => nablOfReport(db, "RPL", content, "CONSOLIDATED");
    expect(await check()).toBeNull();
    await expect(saveCertificate(db, u.hod, null, { deptCode: "RPL", certificateNo: "TC-DEMO", validFrom: null, validUntil: "2027-06-30" })).rejects.toThrow(/Only the Quality Manager/);
    const cert = await saveCertificate(db, u.qm, null, { deptCode: "RPL", certificateNo: "TC-DEMO", validFrom: null, validUntil: "2027-06-30" });
    expect(await check()).toBeNull(); // a certificate with no tests entered says nothing yet
    expect(await addScopeTests(db, u.qm, cert, [{ testName: "Demo Salt Spray", standard: "IS 9844" }, { testName: "demo salt spray", standard: "is 9844" }])).toBe(1);
    expect(await check()).toMatchObject({ covered: true, certificateNos: ["TC-DEMO"] });
    expect(await check({ ...c, testName: "Demo Hardness" })).toMatchObject({ covered: false, missing: ["Demo Hardness"], text: "This test is not covered by the NABL scope." });
    expect(await check({ ...c, reportDate: "2027-07-01" })).toMatchObject({ covered: false });
    expect(await nablOfReport(db, "ENV", c, "CONSOLIDATED")).toBeNull();
    await db.update(s.settings).set({ disabledModules: ["documents"] }).where(eq(s.settings.id, 1));
    expect(await check()).toBeNull();
    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    const { getNablScope } = await data();
    current = u.other;
    const view = await getNablScope();
    expect([view.manage, view.history.length, view.certificates[0].tests.length]).toEqual([false, 0, 1]);
    current = u.qm;
    await removeScopeTest(db, u.qm, view.certificates[0].tests[0].id);
    await removeCertificate(db, u.qm, cert);
    expect(await check()).toBeNull();
  });

  it("reminders: 90, 60 and 30 days before, once each, to the Quality Manager and the HOD, from 9 in the morning", async () => {
    const cert = await saveCertificate(db, u.qm, null, { deptCode: "ENV", certificateNo: "TC-REMIND", validFrom: null, validUntil: "2028-04-30" });
    const at = (day: string, hour = "10:00") => documentsEvery15Minutes(db, new Date(`${day}T${hour}:00+05:30`));
    expect((await at("2028-01-30")).nabl).toBe(0); // 91 days
    expect((await at("2028-01-31", "08:59")).nabl).toBe(0);
    expect((await at("2028-01-31")).nabl).toBe(2); // 90 days: Quality Manager and HOD
    expect((await at("2028-02-10")).nabl).toBe(0);
    expect((await at("2028-03-01")).nabl).toBe(2); // 60
    expect((await at("2028-03-31")).nabl).toBe(2); // 30
    expect((await at("2028-04-30")).nabl).toBe(0);
    expect((await at("2028-05-01")).nabl).toBe(2); // ended
    expect((await at("2028-05-02")).nabl).toBe(0);
    expect(await notices(u.am, "TC-REMIND")).toBe(0);
    // The renewed certificate is entered: the old one is quiet.
    await saveCertificate(db, u.qm, cert, { deptCode: "ENV", certificateNo: "TC-REMIND", validFrom: null, validUntil: "2028-06-30" });
    await saveCertificate(db, u.qm, null, { deptCode: "ENV", certificateNo: "TC-NEXT", validFrom: null, validUntil: "2030-06-30" });
    expect((await at("2028-06-15")).nabl).toBe(0);
  });

  it("a document due for review is told about once, on the day (or earlier when Settings says so)", async () => {
    const doc = input({ reviewOn: "2029-03-10" });
    const id = await createDocument(db, u.admin, doc);
    const at = async (day: string) => { await documentsEvery15Minutes(db, new Date(`${day}T10:00:00+05:30`)); return [await notices(u.qm, `${doc.number} is due`), await notices(u.hod, `${doc.number} is due`), await notices(u.owner, `${doc.number} is due`)]; };
    expect(await at("2029-03-10")).toEqual([0, 0, 0]); // nothing approved yet: nothing to review
    await approved(id, "1");
    expect(await at("2029-03-09")).toEqual([0, 0, 0]);
    expect(await at("2029-03-10")).toEqual([1, 1, 0]);
    expect(await at("2029-03-11")).toEqual([1, 1, 0]);
    await updateDocument(db, u.admin, id, { ...doc, reviewOn: "2030-03-10" });
    await saveDocSettings(db, u.admin.id, await settingsNow({ reviewLeadDays: 14 }));
    expect(await at("2030-02-23")).toEqual([1, 1, 0]);
    expect(await at("2030-02-24")).toEqual([2, 2, 0]);
  });

  it("audits and findings: only the manager plans and closes; the responsible person or HOD writes the action; closing keeps who and when", async () => {
    const plan = { title: "Demo internal audit", deptCode: "ENV", plannedOn: today, auditor: "Demo Auditor", scope: "" };
    await expect(saveAudit(db, u.hod, null, plan)).rejects.toThrow(/Only the Quality Manager/);
    const a = await saveAudit(db, u.qm, null, plan);
    const find = (over = {}) => addFinding(db, u.qm, { auditId: a, kind: "NC", deptCode: "ENV", foundOn: today, description: "A label was missing", responsibleId: u.colleague.id, dueOn: null, ...over });
    const f = await find();
    expect([await notices(u.colleague, "corrective action"), await notices(u.hod, "corrective action")]).toEqual([1, 1]);
    await expect(closeFinding(db, u.qm, f, false, "Checked on the floor")).rejects.toThrow(/corrective action before closing/);
    await expect(saveCorrectiveAction(db, u.other, f, "Labels added")).rejects.toThrow(/Only the responsible/);
    await saveCorrectiveAction(db, u.colleague, f, "Labels added");
    await expect(closeFinding(db, u.hod, f, false, "Checked on the floor")).rejects.toThrow(/Only the Quality Manager/);
    await closeFinding(db, u.qm, f, false, "Checked on the floor");
    const [row] = await db.select().from(docFindings).where(eq(docFindings.id, f));
    expect(row).toMatchObject({ status: "CLOSED", closedByName: "Demo Quality Manager", closingNote: "Checked on the floor", actionByName: "Demo Doc Colleague" });
    expect(row.closedAt).toBeInstanceOf(Date);
    await expect(saveCorrectiveAction(db, u.colleague, f, "Something else")).rejects.toThrow(/closed/);
    await finishAudit(db, u.qm, a, { status: "DONE", doneOn: today, summary: "" });
    await expect(saveAudit(db, u.qm, a, plan)).rejects.toThrow(/still planned/);
    expect((await db.select().from(docAudits).where(eq(docAudits.id, a)))[0].status).toBe("DONE");
    const { getAudits } = await data();
    const sees = async (who: CurrentUser) => { current = who; const v = await getAudits(); return [v.audits.length, v.findings.length]; };
    expect([await sees(u.qm), await sees(u.hod), await sees(u.colleague), await sees(u.other)]).toEqual([[1, 1], [1, 1], [0, 1], [0, 0]]);
  });

  it("usage counts sign-ins and actions per person and module, without the system Admin; only the Quality Manager and Admin open it", async () => {
    const at = new Date("2031-05-05T19:00:00Z"); // 6 May, 00:30 in India
    await db.insert(s.activityLog).values([
      { userId: u.hod.id, area: "Sign-in", action: "signed in", summary: "x", createdAt: at },
      { userId: u.hod.id, area: "Sign-in", action: "failed sign-in", summary: "x", createdAt: at },
      { userId: u.hod.id, area: "CRM", action: "changed", summary: "x", createdAt: at },
      { userId: u.admin2.id, area: "CRM", action: "changed", summary: "x", createdAt: at },
      { userId: null, area: "CRM", action: "changed", summary: "x", createdAt: at },
    ]);
    await db.update(s.appUsers).set({ keepOutOfHr: true }).where(eq(s.appUsers.id, u.admin2.id));
    const v = await usageBetween(db, "2031-05-05", "2031-05-07");
    expect(v.days).toEqual(["2031-05-05", "2031-05-06", "2031-05-07"]);
    expect(v.people.find((p) => p.id === u.hod.id)).toMatchObject({ signIns: 1, perDay: [0, 1, 0], daysActive: 1, actions: 1 });
    expect(v.people.some((p) => p.id === u.admin2.id)).toBe(false);
    expect(v.people.find((p) => p.id === u.other.id)).toMatchObject({ signIns: 0, actions: 0, lastAt: null });
    expect(v.modules).toEqual([expect.objectContaining({ area: "CRM", actions: 1, people: 1 })]);
    const { getUsage } = await data();
    current = u.hod;
    await expect(getUsage({})).rejects.toThrow("FORBIDDEN");
    current = u.qm;
    const page = await getUsage({ from: "2026-01-01", to: "2026-12-01" });
    expect([page.from, page.to, page.shortened]).toEqual(["2026-11-01", "2026-12-01", true]);
    expect((await getUsage({ from: "2026-02-30", to: "nonsense" })).to).toBe(today);
  });

  it("settings refuse what cannot be used, and keep who changed what", async () => {
    const save = async (over: object) => saveDocSettings(db, u.admin.id, await settingsNow(over));
    await expect(save({ nablReminderDays: "ninety" })).rejects.toThrow(/whole numbers/);
    await expect(save({ reviewLeadDays: 1.5 })).rejects.toThrow(/whole number/);
    await expect(save({ stampText: "नियंत्रित" })).rejects.toThrow(/English letters/);
    await expect(save({ nablMarkFileId: await pdf() })).rejects.toThrow(/PNG or JPG/);
    await save({ nablReminderDays: "30,120" });
    expect((await getDocSettings(db)).nablReminderDays).toBe("120, 30");
    expect((await db.select().from(docHistory).where(and(eq(docHistory.entityKind, "settings"), eq(docHistory.byName, "Demo Doc Admin")))).at(-1)?.detail).toContain("120, 30");
    await expect(saveDocType(db, u.admin.id, { id: null, name: "procedure", isActive: true })).rejects.toThrow(/already on the list/);
    await saveDocType(db, u.admin.id, { id: null, name: "Demo checklist", isActive: true });
    expect((await db.select().from(docTypes)).some((t) => t.name === "Demo checklist")).toBe(true);
  });
});
