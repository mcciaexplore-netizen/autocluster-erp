/** Skill Development (Module 10): who may do what, approval (row 18), registration, attendance, feedback, certificates, billing and the module switch. Made-up people only. */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { applyInvoiceCancel, discardInvoiceDraft, raiseInvoiceDoc, saveInvoiceDraft, startReplacementDraft, docForm } from "@/db/invoicing-doc-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { admAgreements, admSpaces, admTenants } from "@/db/schema-admin";
import { incProfiles } from "@/db/schema-incubation";
import { trnHistory, trnProgrammes, trnRegistrations } from "@/db/schema-training";
import { approveBooking, declineBooking } from "@/db/venue-booking-writer";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { recordReceipt, removeReceipt } from "@/db/invoicing-pay-writer";
import { trainingEvery15Minutes } from "@/db/training-jobs";
import { askLateEntry, decideLateEntry } from "@/db/training-late";
import { register, saveAttendance } from "@/db/training-writer";
import { saveNumberRule } from "@/db/invoicing-settings-writer";
import { HR_ADMIN_HEAD_POSITION } from "@/db/org-writer";
import { testDb } from "./helpers";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";

const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
const id = { admin: "", head: "", helper: "", otherHead: "", accounts: "", hrHead: "", worker: "", office: "", agm: "", company: "" };
const as = async (who: string) => { current = await userFor(db, who); };
const setOff = (off: string[]) => db.update(s.settings).set({ disabledModules: off }).where(eq(s.settings.id, 1));
type R = { ok: boolean; message?: string; data?: unknown };
const ok = <T,>(r: R): T => { expect(r.ok ? "ok" : r.message).toBe("ok"); return r.data as T; };
const no = (r: R) => (r.ok ? "it was allowed" : r.message!);

const base = { kind: "TRAINING", title: "Demo CAD basics", description: "", startsOn: addDays(today, -1), endsOn: today, timing: "", venue: "Demo training room", seats: 3, payMethod: "PERSON", fee: "1,000", receiptOnly: false, gstApplies: true, facultyIds: [] as string[] };
const who = (name: string, n: number, more = {}) => ({ name, phone: `90001 0${String(n).padStart(4, "0")}`, email: "", organisation: "", designation: "", fee: null, feeReason: "", ...more });

describe.skipIf(!!process.env.SKIP_DB_TESTS)("Skill Development (database)", () => {
  let act: typeof import("@/lib/actions/training");
  let data: typeof import("@/lib/training-data");
  /** A programme that went through its approval. */
  const openProgramme = async (more = {}) => {
    await as(id.head);
    const p = ok<{ id: string }>(await act.createProgrammeAction({ ...base, ...more })).id;
    ok(await act.sendProgrammeAction(p, "Yearly plan"));
    const [row] = await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, p));
    const [first, last] = row.kind === "VISIT" ? [id.office, id.agm] : [id.accounts, id.hrHead];
    await decideFlow(db, row.flowRequestId!, first, "APPROVE", "Fine with us");
    await decideFlow(db, row.flowRequestId!, last, "APPROVE", "Fine with us");
    return p;
  };
  const reg = async (id: string) => (await db.select().from(trnRegistrations).where(eq(trnRegistrations.id, id)))[0];
  const add = async (p: string, name: string, n: number, more = {}) => ok<{ id: string }>(await act.registerPersonAction(p, who(name, n, more))).id;

  beforeAll(async () => {
    await db.transaction(async (tx) => { await wipe(tx); await loadDemoData(tx, { quiet: true }); });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await setOff([]);
    await saveNumberRule(db, "TAX_INVOICE", { prefix: "", pattern: "{dept}/{fy4}{seq5}", scope: "DEPARTMENT", reset: "YEAR", startNo: 1 });
    act = await import("@/lib/actions/training");
    data = await import("@/lib/training-data");
    for (const k of ["admin", "head", "helper", "otherHead", "accounts", "hrHead", "worker", "office", "agm"] as const) id[k] = await person(db, `Demo Trn ${k}`);
    await giveRole(db, id.admin, "Admin");
    await giveLevel(db, id.head, 4); await inDepartment(db, id.head, "SKILL");
    await giveLevel(db, id.helper, 5); await inDepartment(db, id.helper, "SKILL");
    await giveLevel(db, id.otherHead, 4); await inDepartment(db, id.otherHead, "RPL");
    await giveLevel(db, id.accounts, 11);
    await giveLevel(db, id.worker, 6);
    await db.insert(s.deptPeople).values({ deptCode: "ADMIN", userId: id.office, position: "HEAD" });
    await giveLevel(db, id.agm, 12); await giveLevel(db, id.office, 10); await inDepartment(db, id.office, "ADMIN");
    await db.insert(s.deptPeople).values({ deptCode: "RPL", userId: id.otherHead, position: "HEAD" }).onConflictDoNothing();
    await db.delete(s.orgLeaders);
    await db.insert(s.orgLeaders).values({ position: "AGM", userId: id.agm });
    await db.delete(s.deptPeople).where(eq(s.deptPeople.deptCode, "SKILL"));
    await db.insert(s.deptPeople).values({ deptCode: "SKILL", userId: id.head, position: "HEAD" });
    await db.delete(s.orgLeaders).where(eq(s.orgLeaders.position, HR_ADMIN_HEAD_POSITION));
    await db.insert(s.orgLeaders).values({ position: HR_ADMIN_HEAD_POSITION, userId: id.hrHead });
    const [c] = await db.insert(s.crmCompanies).values({ name: "Demo Training Buyer", stateCode: "27", addressLine1: "1 Demo Road", city: "Pune", pincode: "411019", gstRegistered: false }).returning();
    id.company = c.id;
  });
  afterAll(async () => { current = null; await setOff([]); await pool.end(); });

  it("opens for Skill Development and for those who see every department, not for another department's head", async () => {
    for (const k of ["head", "helper", "accounts", "admin"] as const) { await as(id[k]); expect((await data.getProgrammeList()).manage, k).toBe(k !== "accounts"); }
    for (const k of ["otherHead", "worker"] as const) { await as(id[k]); await expect(data.getProgrammeList(), k).rejects.toMatchObject(FORBIDDEN); }
    await as(id.otherHead);
    expect(no(await act.createProgrammeAction(base))).toMatch(/Only the Skill Development department/);
  });

  it("refuses everything while the module is switched off", async () => {
    await setOff(["training"]);
    await as(id.admin);
    expect(no(await act.createProgrammeAction(base))).toMatch(/don't have permission|switched off/);
    await expect(data.getProgrammeList()).rejects.toMatchObject(FORBIDDEN);
    await setOff([]);
  });

  it("lets the head, not a helper, register faculty; a switched-off member is not offered to a new programme", async () => {
    const f = { name: "Demo Faculty", organisation: "", qualification: "", topics: "", phone: "", email: "", isActive: true };
    await as(id.helper);
    expect(no(await act.saveFacultyAction(null, f))).toMatch(/head of Skill Development/);
    await as(id.head);
    ok(await act.saveFacultyAction(null, f));
    const { faculty } = await data.getTrainingPeople();
    const fid = faculty.find((x) => x.name === f.name)!.id;
    ok(await act.saveFacultyAction(fid, { ...f, isActive: false }));
    expect(no(await act.createProgrammeAction({ ...base, facultyIds: [fid] }))).toMatch(/faculty from the list/);
    ok(await act.saveCommitteeMemberAction(null, { name: "Demo Member", role: "Chairperson", isActive: true }));
    expect((await data.getTrainingPeople()).committee.map((c) => c.role)).toContain("Chairperson");
  });

  it("goes through Accounts and then the HR and Admin head before anyone can register", async () => {
    await as(id.head);
    const p = ok<{ id: string }>(await act.createProgrammeAction(base)).id;
    expect(no(await act.registerPersonAction(p, who("Demo One", 1)))).toMatch(/once the programme is approved/);
    ok(await act.sendProgrammeAction(p, "Yearly plan"));
    expect(no(await act.updateProgrammeAction(p, base, ""))).toMatch(/waiting for approval/);
    ok(await act.takeBackProgrammeAction(p, "Wrong venue"));
    expect((await data.getProgramme(p)).p.status).toBe("DRAFT");
    ok(await act.sendProgrammeAction(p, "Venue corrected"));
    const flow = async () => (await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, p)))[0].flowRequestId!;
    await expect(decideFlow(db, await flow(), id.hrHead, "APPROVE", "Too early")).rejects.toThrow();
    await decideFlow(db, await flow(), id.accounts, "APPROVE", "Fine with us");
    expect((await data.getProgramme(p)).p.status).toBe("WAITING");
    await decideFlow(db, await flow(), id.hrHead, "APPROVE", "Fine with us");
    expect((await data.getProgramme(p)).p.status).toBe("OPEN");
    // The fee was approved: it stays. Another venue needs a reason.
    expect(no(await act.updateProgrammeAction(p, { ...base, fee: "2000" }, "Costs went up"))).toMatch(/were approved/);
    expect(no(await act.updateProgrammeAction(p, { ...base, venue: "Demo hall" }, ""))).toMatch(/write why/);
    ok(await act.updateProgrammeAction(p, { ...base, venue: "Demo hall" }, "Room is taken"));
    expect((await db.select().from(trnHistory).where(eq(trnHistory.entityId, p))).map((h) => h.detail).join(" ")).toMatch(/Venue: Demo training room to Demo hall.*Room is taken/);
  });

  it("refuses wrong dates, seats and fees in plain words", async () => {
    await as(id.head);
    expect(no(await act.createProgrammeAction({ ...base, endsOn: addDays(today, -5) }))).toMatch(/before the first day/);
    expect(no(await act.createProgrammeAction({ ...base, startsOn: "2027-02-30", endsOn: "2027-03-01" }))).toMatch(/does not exist/);
    expect(no(await act.createProgrammeAction({ ...base, seats: 0 }))).toMatch(/seats/);
    expect(no(await act.createProgrammeAction({ ...base, seats: Number.NaN }))).toMatch(/seats/);
    for (const fee of ["1,5", "0x10", "-5"]) expect(no(await act.createProgrammeAction({ ...base, fee })), fee).toMatch(/fee/);
  });

  it("stops at the last seat, also when two people register at once, and never takes the same person twice", async () => {
    const p = await openProgramme({ seats: 2 });
    await add(p, "Demo One", 1);
    expect(no(await act.registerPersonAction(p, who("demo one", 1)))).toMatch(/already registered/);
    const two = await Promise.all([act.registerPersonAction(p, who("Demo Two", 2)), act.registerPersonAction(p, who("Demo Three", 3))]);
    expect(two.filter((r) => r.ok)).toHaveLength(1);
    expect(no(two.find((r) => !r.ok)!)).toMatch(/All 2 seats/);
    expect(no(await act.updateProgrammeAction(p, { ...base, seats: 1 }, "Smaller room"))).toMatch(/already registered/);
  });

  it("marks attendance, takes feedback from those who came, and gives them numbered certificates once", async () => {
    const p = await openProgramme({ fee: "" });
    const a = await add(p, "Demo Came", 11);
    const b = await add(p, "Demo Absent", 12);
    expect(no(await act.saveFeedbackAction(a, [5, 5, 5, 5], ""))).toMatch(/attended/);
    expect(no(await act.saveAttendanceAction(p, addDays(today, 1), [a]))).toMatch(/not one of this programme's days/);
    ok(await act.saveAttendanceAction(p, today, [a]));
    expect(no(await act.saveFeedbackAction(a, [5, 5, 5], ""))).toMatch(/1 to 5/);
    expect(no(await act.saveFeedbackAction(a, [5, 5, 5, 6], ""))).toMatch(/1 to 5/);
    ok(await act.saveFeedbackAction(a, [5, 4, 3, 2], "Demo comment"));
    expect((await data.getProgramme(p)).averages.map((x) => x.average)).toEqual([5, 4, 3, 2]);
    expect(ok<{ given: number }>(await act.giveCertificatesAction(p)).given).toBe(1);
    expect((await reg(a)).certificateNo).toMatch(/^ACDRI\/SKILL\/C\/\d{4}-\d{2}\/\d{4}$/);
    expect((await reg(b)).certificateNo).toBeNull();
    expect(no(await act.giveCertificatesAction(p))).toMatch(/Nobody is waiting/);
    expect(no(await act.saveAttendanceAction(p, today, []))).toMatch(/already has a certificate/);
    expect(no(await act.cancelRegistrationAction(a, "Asked to leave"))).toMatch(/certificate/);
    expect(await data.getTrainingPaper(a, "certificate")).toMatchObject({ text: expect.stringContaining("Demo Came attended the programme Demo CAD basics") });
    expect(await data.getTrainingPaper(b, "certificate")).toBeNull();
  });

  it("follows the smallest attendance in Settings, and waits for the last day", async () => {
    await as(id.admin);
    const st = { questions: "Content\nTrainer", trainerQuestions: "Interest\nOverall", lateDays: 7, sacCode: "999293", gstPct: 18, minAttendancePct: 100, certificateTitle: "Certificate", certificateText: "{name} came.", signatoryName: "", signatoryTitle: "" };
    expect(no(await act.saveTrainingSettingsAction({ ...st, certificateText: "Well done" }))).toMatch(/\{name\}/);
    ok(await act.saveTrainingSettingsAction(st));
    const p = await openProgramme();
    const a = await add(p, "Demo Half", 21);
    ok(await act.saveAttendanceAction(p, today, [a]));
    expect(no(await act.giveCertificatesAction(p))).toMatch(/Nobody is waiting/);
    ok(await act.saveAttendanceAction(p, addDays(today, -1), [a]));
    ok(await act.giveCertificatesAction(p));
    const later = await openProgramme({ endsOn: addDays(today, 2) });
    expect(no(await act.giveCertificatesAction(later))).toMatch(/on or after the last day/);
    await as(id.head);
    expect(no(await act.saveTrainingSettingsAction(st))).toMatch(/permission/);
    await as(id.admin);
    ok(await act.saveTrainingSettingsAction({ ...st, minAttendancePct: 0 }));
  });

  it("bills a company for two people with one draft GST invoice, which Accounts raises like any other", async () => {
    const p = await openProgramme();
    const a = await add(p, "Demo Bill One", 31);
    const b = await add(p, "Demo Bill Two", 32, { fee: "800", feeReason: "Early booking" });
    await setOff(["invoicing"]);
    await as(id.head);
    expect(no(await act.billTrainingAction(p, [a, b], { companyId: id.company }))).toMatch(/Invoicing is switched off/);
    await setOff([]);
    await as(id.head);
    const doc = ok<{ id: string }>(await act.billTrainingAction(p, [a, b], { companyId: id.company })).id;
    const [d] = await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc));
    expect(d).toMatchObject({ kind: "TAX", status: "DRAFT", salesOrderId: null, quotationId: null, deptCode: "SKILL", taxMode: "CGST_SGST", taxableTotal: "1800.00", grandTotal: "2124.00" });
    expect((await db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, doc))).every((l) => l.hsnSac === "999293" && l.gstPct === "18.00")).toBe(true);
    expect((await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, id.accounts), eq(hrNotifications.link, `/invoicing/invoices/${doc}`))))).toHaveLength(1);
    expect(no(await act.billTrainingAction(p, [a], { companyId: id.company }))).toMatch(/already on an invoice/);
    expect(no(await act.cancelRegistrationAction(a, "Cannot come"))).toMatch(/on an invoice/);
    expect(no(await act.cancelProgrammeAction(p, "Not enough people"))).toMatch(/have invoices/);
    expect(no(await act.updateRegistrationAction(a, who("Demo Bill One", 31, { fee: "5", feeReason: "Lower fee" })))).toMatch(/already been billed/);
    // Accounts can save it as it is, open it, and raise it.
    const lines = await db.select().from(s.invoiceDocLines).where(eq(s.invoiceDocLines.docId, doc));
    await saveInvoiceDraft(db, doc, docForm(d, lines), id.accounts);
    await as(id.accounts);
    const page = await (await import("@/lib/invoicing-docs-data")).getInvoicePage(doc);
    expect(page!.d.salesOrder ?? null).toBeNull();
    const model = await (await import("@/lib/invoicing-pdf-data")).getInvoicePdfModel(doc, null);
    expect((await (await import("@/lib/pdf/invoice-render")).renderInvoicePdf(model!)).length).toBeGreaterThan(5000);
    await raiseInvoiceDoc(db, doc, id.accounts);
    const [raised] = await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc));
    expect(raised).toMatchObject({ status: "RAISED", grandTotal: "2124.00" });
    expect(raised.number).toBeTruthy();
    await as(id.head);
    expect((await data.getProgramme(p)).people[0].invoice).toMatchObject({ label: raised.number, raised: true });
    // Cancelled: billable again; replaced: on the new one.
    await db.transaction((tx) => applyInvoiceCancel(tx, doc, "Wrong company", id.accounts));
    expect((await data.getProgramme(p)).people[0].invoice).toBeNull();
    const repl = await startReplacementDraft(db, doc, id.accounts);
    expect((await data.getProgramme(p)).people[0].invoice).toMatchObject({ raised: false });
    await discardInvoiceDraft(db, repl.id, id.accounts);
    expect((await data.getProgramme(p)).people[0].invoice).toBeNull();
    ok(await act.cancelRegistrationAction(a, "Cannot come"));
  });

  it("bills a programme without GST at 0%, and the switch is fixed once the programme is approved", async () => {
    const p = await openProgramme({ gstApplies: false });
    expect(no(await act.updateProgrammeAction(p, base, "GST after all"))).toMatch(/were approved/);
    const doc = ok<{ id: string }>(await act.billTrainingAction(p, [await add(p, "Demo No Gst", 71)], { companyId: id.company })).id;
    expect((await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc)))[0]).toMatchObject({ taxableTotal: "1000.00", grandTotal: "1000.00" });
    await raiseInvoiceDoc(db, doc, id.accounts);
    expect((await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc)))[0]).toMatchObject({ status: "RAISED", grandTotal: "1000.00" });
  });

  it("tells Admin when a programme is approved, moved or cancelled, and not before", async () => {
    const told = async () => (await db.select().from(hrNotifications).where(eq(hrNotifications.userId, id.office))).filter((n) => n.title.endsWith("Demo told")).map((n) => n.title.split(":")[0]).sort();
    await as(id.head);
    const draft = ok<{ id: string }>(await act.createProgrammeAction({ ...base, title: "Demo told" })).id;
    ok(await act.cancelProgrammeAction(draft, "Not needed"));
    expect(await told()).toEqual([]);
    const p = await openProgramme({ title: "Demo told" });
    expect(await told()).toEqual(["Training programme approved"]);
    ok(await act.updateProgrammeAction(p, { ...base, title: "Demo told", description: "Bring a laptop" }, "More detail"));
    expect(await told()).toHaveLength(1);
    ok(await act.updateProgrammeAction(p, { ...base, title: "Demo told", venue: "Demo hall" }, "Room is taken"));
    ok(await act.cancelProgrammeAction(p, "Trainer is ill"));
    expect(await told()).toEqual(["Training programme approved", "Training programme cancelled", "Training programme changed"]);
  });

  it("sends an industrial visit to Admin and the AGM, and tells every head of department once it is approved", async () => {
    const seen = async (who: string) => (await db.select().from(hrNotifications).where(eq(hrNotifications.userId, who))).filter((n) => n.title.includes("Demo factory visit")).map((n) => n.title);
    await as(id.head);
    const p = ok<{ id: string }>(await act.createProgrammeAction({ ...base, kind: "VISIT", title: "Demo factory visit" })).id;
    ok(await act.sendProgrammeAction(p, "Yearly plan"));
    const flow = (await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, p)))[0].flowRequestId!;
    await expect(decideFlow(db, flow, id.accounts, "APPROVE", "Not mine")).rejects.toThrow();
    await decideFlow(db, flow, id.office, "APPROVE", "Fine with us");
    expect(await seen(id.otherHead)).toEqual([]);
    await decideFlow(db, flow, id.agm, "APPROVE", "Fine with us");
    expect((await data.getProgramme(p)).p).toMatchObject({ kind: "VISIT", status: "OPEN" });
    expect(await seen(id.otherHead)).toEqual(["Industrial visit approved: Demo factory visit"]);
    expect(no(await act.updateProgrammeAction(p, { ...base, title: "Demo factory visit" }, "Only a training"))).toMatch(/were approved/);
  });

  it("holds a hall without charge, which Admin confirms, and frees it when the programme is cancelled", async () => {
    const days = { startsOn: addDays(today, 40), endsOn: addDays(today, 41), title: "Demo in a hall" };
    const halls = await db.select().from(s.venueHalls).where(eq(s.venueHalls.isActive, true));
    const day = halls.find((h) => h.pricingMode !== "hourly" && h.hallType !== "exhibition")!;
    const bookingOf = async (p: string) => { const [x] = await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, p)); return (await db.select().from(s.venueBookings).where(eq(s.venueBookings.id, x.venueBookingId!)))[0]; };
    const p = await openProgramme(days);
    const other = await openProgramme({ ...days, title: "Demo same days" });
    const mails = (await db.select().from(s.emailLog)).length;
    const hold = { hallId: day.id, startTime: null, endTime: null };
    await setOff(["venues"]);
    await as(id.head);
    expect(no(await act.holdHallAction(p, hold))).toMatch(/Venues is switched off/);
    await setOff([]);
    await as(id.head);
    ok(await act.holdHallAction(p, hold));
    expect(await bookingOf(p)).toMatchObject({ internal: true, status: "REQUESTED", totalPaise: 0, securityDepositPaise: 0, pencilExpiresAt: null });
    expect((await data.getProgramme(p)).hall).toMatchObject({ name: day.name, state: "WAITING" });
    expect((await db.select().from(hrNotifications).where(eq(hrNotifications.userId, id.office))).some((n) => n.title.startsWith("Hall asked for a programme"))).toBe(true);
    // The hall is taken for everybody else, the days cannot move under it, and one programme holds one hall.
    expect(no(await act.holdHallAction(other, hold))).toMatch(/aren't free/);
    expect(no(await act.holdHallAction(p, hold))).toMatch(/already held/);
    expect(no(await act.updateProgrammeAction(p, { ...base, ...days, endsOn: addDays(today, 42) }, "One day more"))).toMatch(/Release the hall first/);
    await approveBooking(db, (await bookingOf(p)).id, { name: "Demo Office", userId: id.office }, new Date());
    expect(await bookingOf(p)).toMatchObject({ status: "CONFIRMED", payByAt: null });
    expect((await data.getProgramme(p)).hall).toMatchObject({ state: "CONFIRMED" });
    expect((await db.select().from(hrNotifications).where(eq(hrNotifications.userId, id.head))).map((n) => n.title)).toContain("Hall confirmed: Demo in a hall");
    expect((await db.select().from(s.emailLog)).length).toBe(mails); // nobody is emailed
    ok(await act.cancelProgrammeAction(p, "Trainer is ill"));
    expect((await bookingOf(p)).status).toBe("CANCELLED");
    // Free again: declined by Admin with the reason shown, then asked for again and released.
    ok(await act.holdHallAction(other, hold));
    await declineBooking(db, (await bookingOf(other)).id, "Painting work", { name: "Demo Office", userId: id.office }, new Date());
    expect((await data.getProgramme(other)).hall).toMatchObject({ state: "GONE", why: "Painting work" });
    ok(await act.holdHallAction(other, hold));
    expect(no(await act.releaseHallAction(other, ""))).toMatch(/write why/);
    ok(await act.releaseHallAction(other, "Held online instead"));
    expect(no(await act.releaseHallAction(other, "Held online instead"))).toMatch(/No hall is held/);
  });

  it("holds an hourly hall only for its time", async () => {
    const hourly = (await db.select().from(s.venueHalls).where(eq(s.venueHalls.isActive, true))).find((h) => h.pricingMode === "hourly")!;
    const p = await openProgramme({ startsOn: addDays(today, 50), endsOn: addDays(today, 50), title: "Demo by the hour" });
    expect(no(await act.holdHallAction(p, { hallId: hourly.id, startTime: null, endTime: null }))).toMatch(/start time/);
    ok(await act.holdHallAction(p, { hallId: hourly.id, startTime: "10:00", endTime: "12:00" }));
    expect((await data.getProgramme(p)).hall!.time).toMatch(/10.*12/);
  });

  it("keeps a flyer that only Skill Development and those who see it can open, and a tenant's agreement for Admin and an incubatee's for Incubation", async () => {
    const file = async (kind: "CRM" | "PO") => (await db.insert(s.files).values({ kind, blobPath: `demo/flyer-${kind}-${Math.random()}`, fileName: "demo-flyer.pdf", size: 10, mime: "application/pdf" }).returning())[0];
    const p = await openProgramme({ title: "Demo papers" });
    const f = await file("CRM");
    expect(no(await act.addProgrammeFilesAction(p, [(await file("PO")).id]))).toMatch(/could not be found/);
    ok(await act.addProgrammeFilesAction(p, [f.id]));
    const opens = async (who: string, x = f) => mayOpenFile(db, (await userFor(db, who)) as never, x);
    expect([await opens(id.head), await opens(id.helper), await opens(id.agm), await opens(id.otherHead), await opens(id.worker)]).toEqual([true, true, true, false, false]);
    const paper = (await data.getProgramme(p)).papers[0];
    expect(paper.name).toBe("demo-flyer.pdf");
    ok(await act.removeProgrammeFileAction(paper.id));
    expect((await data.getProgramme(p)).papers).toEqual([]);
    expect(await opens(id.head)).toBe(false);
    // The agreement of a tenant.
    const g = await file("CRM");
    const [t] = await db.insert(admTenants).values({ name: "Demo Agreement Tenant" }).returning();
    const [sp] = await db.insert(admSpaces).values({ name: "Demo agreement room" }).returning();
    await db.insert(admAgreements).values({ tenantId: t.id, spaceId: sp.id, startsOn: today, endsOn: addDays(today, 100), fileId: g.id });
    expect([await opens(id.office, g), await opens(id.head, g), await opens(id.worker, g)]).toEqual([true, false, false]);
    const incHead = await person(db, "Demo Trn incubation head");
    await giveLevel(db, incHead, 4); await inDepartment(db, incHead, "INC");
    expect(await opens(incHead, g)).toBe(false);
    await db.insert(incProfiles).values({ tenantId: t.id, joinedOn: today });
    expect(await opens(incHead, g)).toBe(true);
  });

  it("bills the participant themselves, kept once in the CRM, with IGST for another state", async () => {
    const p = await openProgramme();
    const a = await add(p, "Demo Self Payer", 41);
    expect(no(await act.billTrainingAction(p, [a], { person: { address: "2 Demo Street", city: "", stateCode: "", pincode: "" } }))).toMatch(/choose the state/);
    const to = { person: { address: "2 Demo Street", city: "Demo City", stateCode: "29", pincode: "" } };
    const doc = ok<{ id: string }>(await act.billTrainingAction(p, [a], to)).id;
    const [d] = await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc));
    expect(d).toMatchObject({ taxMode: "IGST", grandTotal: "1180.00", billTo: { name: "Demo Self Payer", gstRegistered: false } });
    await discardInvoiceDraft(db, doc, id.accounts);
    ok(await act.billTrainingAction(p, [a], to));
    expect(await db.select().from(s.crmCompanies).where(eq(s.crmCompanies.name, "Demo Self Payer (90001 00041)"))).toHaveLength(1);
  });

  it("prints a certificate and a receipt", async () => {
    const { renderToBuffer } = await import("@react-pdf/renderer");
    const { TrainingPdf } = await import("@/lib/pdf/training-pdf");
    const p = await openProgramme({ receiptOnly: true, fee: "10" });
    const a = await add(p, "Demo Paper", 61);
    ok(await act.recordTrainingReceiptAction(a, { amount: "10", receivedOn: today, mode: "Cash", reference: "" }));
    ok(await act.saveAttendanceAction(p, today, [a]));
    ok(await act.giveCertificatesAction(p));
    for (const k of ["certificate", "receipt"] as const) {
      const pdf = await renderToBuffer(TrainingPdf({ d: (await data.getTrainingPaper(a, k))! }));
      expect(pdf.subarray(0, 4).toString(), k).toBe("%PDF");
      expect(pdf.toString("latin1").match(/\/Type \/Page\b/g), k).toHaveLength(1);
    }
  });

  it("gives a receipt and no invoice for a receipt-only programme, once, for the exact fee", async () => {
    const p = await openProgramme({ receiptOnly: true, fee: "500" });
    const a = await add(p, "Demo Receipt", 51);
    const pay = { amount: "500", receivedOn: today, mode: "UPI", reference: "DEMO1" };
    expect(no(await act.billTrainingAction(p, [a], { companyId: id.company }))).toMatch(/receipt only/);
    expect(no(await act.recordTrainingReceiptAction(a, { ...pay, amount: "400" }))).toMatch(/500/);
    expect(no(await act.recordTrainingReceiptAction(a, { ...pay, receivedOn: addDays(today, 1) }))).toMatch(/future/);
    expect(await data.getTrainingPaper(a, "receipt")).toBeNull();
    expect(ok<{ receiptNo: string }>(await act.recordTrainingReceiptAction(a, pay)).receiptNo).toMatch(/^ACDRI\/SKILL\/R\//);
    expect(no(await act.recordTrainingReceiptAction(a, pay))).toMatch(/already given/);
    expect(await data.getTrainingPaper(a, "receipt")).toMatchObject({ amount: "500.00", mode: "UPI" });
  });

  const titles = async (who: string, part: string) => (await db.select().from(hrNotifications).where(eq(hrNotifications.userId, who))).map((n) => n.title).filter((x) => x.includes(part));

  it("bills one sum for the whole programme once, to a company, and never a person on it", async () => {
    const p = await openProgramme({ payMethod: "LUMP", fee: "50,000", title: "Demo lump" });
    const a = await add(p, "Demo Lump One", 81, { fee: "900", feeReason: "Ignored" });
    expect((await reg(a)).fee).toBe("0.00");
    expect(no(await act.updateProgrammeAction(p, { ...base, title: "Demo lump", fee: "50000" }, "Per person"))).toMatch(/were approved/);
    expect(no(await act.billTrainingAction(p, [a], { companyId: id.company }))).toMatch(/billed as a whole/);
    const both = await Promise.all([act.billProgrammeAction(p, id.company), act.billProgrammeAction(p, id.company)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(no(both.find((r) => !r.ok)!)).toMatch(/already on an invoice/);
    const doc = (both.find((r) => r.ok) as { data: { id: string } }).data.id;
    expect((await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc)))[0]).toMatchObject({ status: "DRAFT", deptCode: "SKILL", taxableTotal: "50000.00", grandTotal: "59000.00" });
    expect((await data.getProgramme(p)).invoice).toMatchObject({ state: "Draft invoice" });
    expect(no(await act.cancelProgrammeAction(p, "Trainer is ill"))).toMatch(/have invoices/);
    await discardInvoiceDraft(db, doc, id.accounts);
    expect((await data.getProgramme(p)).invoice).toBeNull();
    ok(await act.cancelProgrammeAction(p, "Trainer is ill"));
    const each = await openProgramme();
    expect(no(await act.billProgrammeAction(each, id.company))).toMatch(/for each person/);
  });

  it("gives one receipt for a receipt-only programme with one sum", async () => {
    const p = await openProgramme({ payMethod: "LUMP", fee: "700", receiptOnly: true });
    const pay = { from: "Demo College", amount: "700", receivedOn: today, mode: "UPI", reference: "" };
    expect(no(await act.recordProgrammeReceiptAction(p, { ...pay, amount: "70" }))).toMatch(/700/);
    expect(no(await act.recordProgrammeReceiptAction(p, { ...pay, from: "" }))).toMatch(/who paid/);
    ok(await act.recordProgrammeReceiptAction(p, pay));
    expect(no(await act.recordProgrammeReceiptAction(p, pay))).toMatch(/already given/);
    expect(await data.getTrainingPaper(p, "receipt")).toMatchObject({ name: "Demo College", amount: "700.00" });
    expect((await data.getProgramme(p)).money.fees).toEqual({ billedPaise: 70000, receivedPaise: 70000, owedPaise: 0 });
  });

  it("reads what was paid from Invoicing, tax deducted included, and tells Skill Development", async () => {
    const p = await openProgramme({ title: "Demo dues" });
    const a = await add(p, "Demo Dues", 82);
    const doc = ok<{ id: string }>(await act.billTrainingAction(p, [a], { companyId: id.company })).id;
    const state = async () => { await as(id.head); const v = await data.getProgramme(p); return [v.people[0].invoice!.state, v.money.fees.billedPaise, v.money.fees.receivedPaise, v.money.fees.owedPaise]; };
    expect(await state()).toEqual(["Draft invoice", 0, 0, 0]);
    await raiseInvoiceDoc(db, doc, id.accounts);
    expect(await state()).toEqual(["Not paid yet", 118000, 0, 118000]);
    const pay = { paidOn: today, mode: "BANK", reference: "DEMO2", notes: "" };
    await recordReceipt(db, doc, { ...pay, amount: "680", tds: "100", tdsSection: "194J" }, id.accounts);
    expect(await state()).toEqual(["Part paid", 118000, 78000, 40000]);
    expect(await titles(id.head, "Demo dues")).toContainEqual(expect.stringMatching(/^Payment on /));
    await recordReceipt(db, doc, { ...pay, amount: "400", tds: "" }, id.accounts);
    expect(await state()).toEqual(["Paid", 118000, 118000, 0]);
    const [inv] = await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc));
    const last = (await db.select().from(s.payments).where(eq(s.payments.invoiceId, inv.invoiceId!))).find((x) => x.amount === "400.00")!;
    await removeReceipt(db, last.id, "Bounced", id.accounts);
    expect(await state()).toEqual(["Part paid", 118000, 78000, 40000]);
  });

  it("keeps a budget of income and expenses, with the fees counted from the receipts", async () => {
    const p = await openProgramme({ receiptOnly: true, fee: "500" });
    ok(await act.recordTrainingReceiptAction(await add(p, "Demo Budget", 83), { amount: "500", receivedOn: today, mode: "Cash", reference: "" }));
    const line = { side: "EXPENSE", label: "Trainer's fee", planned: "300", actual: "", note: "" };
    expect(no(await act.saveMoneyLineAction(p, null, { ...line, planned: "" }))).toMatch(/budget, the actual/);
    expect(no(await act.saveMoneyLineAction(p, null, { ...line, planned: "1,5" }))).toMatch(/number/);
    ok(await act.saveMoneyLineAction(p, null, line));
    ok(await act.saveMoneyLineAction(p, null, { ...line, side: "INCOME", label: "Sponsor", planned: "100", actual: "50" }));
    const cost = (await data.getProgramme(p)).money.lines.find((l) => l.side === "EXPENSE")!;
    ok(await act.saveMoneyLineAction(p, cost.id, { ...line, actual: "320.50" }));
    expect((await data.getProgramme(p)).money.totals).toEqual({ plannedIn: 10000, plannedOut: 30000, actualIn: 55000, actualOut: 32050 });
    ok(await act.removeMoneyLineAction(cost.id));
    expect(no(await act.removeMoneyLineAction(cost.id))).toMatch(/already removed/);
    expect((await data.getProgramme(p)).money.totals.actualOut).toBe(0);
    expect((await db.select().from(trnHistory).where(and(eq(trnHistory.entityId, p), eq(trnHistory.action, "budget"))))).toHaveLength(4);
  });

  it("records the trainer's feedback and an evaluation of the trainer, only for a trainer of the programme", async () => {
    await as(id.head);
    for (const name of ["Demo Trainer A", "Demo Trainer B"]) ok(await act.saveFacultyAction(null, { name, organisation: "", qualification: "", topics: "", phone: "", email: "", isActive: true }));
    const all = (await data.getTrainingPeople()).faculty;
    const [a, b] = ["Demo Trainer A", "Demo Trainer B"].map((n) => all.find((f) => f.name === n)!.id);
    const p = await openProgramme({ facultyIds: [a] });
    expect(no(await act.saveFacultyFeedbackAction(p, b, [4, 4], ""))).toMatch(/not on the faculty/);
    const questions = (await data.getProgramme(p)).trainerQuestions;
    expect(no(await act.saveFacultyFeedbackAction(p, a, questions.map(() => 6), ""))).toMatch(/1 to 5/);
    ok(await act.saveFacultyFeedbackAction(p, a, questions.map(() => 4), "Good group"));
    expect(no(await act.saveFacultyEvaluationAction(p, a, 0, ""))).toMatch(/1 to 5/);
    ok(await act.saveFacultyEvaluationAction(p, a, 5, "Clear"));
    expect((await data.getProgramme(p)).trainers[0]).toMatchObject({ feedback: { comment: "Good group" }, evaluation: { score: 5 } });
    expect((await data.getTrainingPeople()).faculty.find((f) => f.id === a)!.evaluation).toMatchObject({ average: 5, n: 1 });
    const soon = await openProgramme({ facultyIds: [a], startsOn: addDays(today, 3), endsOn: addDays(today, 3) });
    expect(no(await act.saveFacultyEvaluationAction(soon, a, 5, ""))).toMatch(/not started/);
  });

  it("tells the AGM and the MD of the feedback once, after the last day and from 9 in the morning", async () => {
    const p = await openProgramme({ title: "Demo feedback told" });
    const a = await add(p, "Demo Says", 84);
    ok(await act.saveAttendanceAction(p, today, [a]));
    ok(await act.saveFeedbackAction(a, [4, 4], ""));
    const at = (day: string, utc: string) => new Date(`${day}T${utc}:00Z`);
    const told = () => titles(id.agm, "Feedback received: Demo feedback told");
    await trainingEvery15Minutes(db, at(today, "05:00"));
    expect(await told()).toHaveLength(0); // the last day itself
    await trainingEvery15Minutes(db, at(addDays(today, 1), "03:00")); // 8:30 in India
    expect(await told()).toHaveLength(0);
    await trainingEvery15Minutes(db, at(addDays(today, 1), "04:00"));
    await trainingEvery15Minutes(db, at(addDays(today, 1), "04:15"));
    expect(await told()).toHaveLength(1);
  });

  it("closes a programme for entries after the days in Settings; the AGM or the MD opens it with a reason", async () => {
    const p = await openProgramme({ title: "Demo late" });
    const a = await add(p, "Demo Late", 85);
    const me = await userFor(db, id.head);
    const agm = await userFor(db, id.agm);
    const last = addDays(today, 7);
    const after = addDays(today, 8);
    await saveAttendance(db, me, p, today, [a], last);
    await expect(askLateEntry(db, me, p, "Sheet came late", last)).rejects.toThrow(/still open/);
    await expect(saveAttendance(db, me, p, today, [], after)).rejects.toThrow(/closed for entries/);
    await expect(register(db, me, p, who("Demo Later", 86), after)).rejects.toThrow(/closed for entries/);
    await expect(askLateEntry(db, me, p, "", after)).rejects.toThrow(/write why/);
    await askLateEntry(db, me, p, "Sheet came late", after);
    await expect(askLateEntry(db, me, p, "Sheet came late", after)).rejects.toThrow(/already been asked/);
    expect(await titles(id.agm, "Late entries asked for: Demo late")).toHaveLength(1);
    const { trnLateRequests } = await import("@/db/schema-training");
    const [q] = await db.select().from(trnLateRequests).where(eq(trnLateRequests.programmeId, p));
    await expect(decideLateEntry(db, me, q.id, true, "Fine by me", after)).rejects.toThrow(/AGM or the MD/);
    await decideLateEntry(db, agm, q.id, true, "Fine this once", after);
    await expect(decideLateEntry(db, agm, q.id, false, "Again", after)).rejects.toThrow(/already answered/);
    expect(await titles(id.head, "Late entries allowed: Demo late")).toHaveLength(1);
    await register(db, me, p, who("Demo Later", 86), addDays(after, 7));
    await expect(register(db, me, p, who("Demo Much Later", 87), addDays(after, 8))).rejects.toThrow(/closed for entries/);
  });
});
