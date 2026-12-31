/** Incubation (Module 10): from the enquiry through the jury to joining, the registration fee, mentors, requirements, sessions through Skill Development, services used, alumni and feedback. Made-up data only. */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { saveBillSettings } from "@/db/admin-bill-settings";
import "@/db/flow-hooks";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import { incProfiles } from "@/db/schema-incubation";
import { incApplicants, incFees, incMentorLinks, incPeople, incSessionAsks, incUsages } from "@/db/schema-incubation-more";
import { trnProgrammes } from "@/db/schema-training";
import type { CurrentUser } from "@/lib/auth/current-user";
import { lastDayOfStay } from "@/lib/incubation/rules";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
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
const id = { admin: "", head: "", skill: "", accounts: "", worker: "" };
const as = async (who: string) => { current = await userFor(db, who); };
const setOff = (off: string[]) => db.update(s.settings).set({ disabledModules: off }).where(eq(s.settings.id, 1));
type R = { ok: boolean; message?: string; data?: unknown };
const ok = <T,>(r: R): T => { expect(r.ok ? "ok" : r.message).toBe("ok"); return r.data as T; };
const no = (r: R) => (r.ok ? "it was allowed" : r.message!);
const asks = (name: string) => ({ name, contactName: "", phone: "90001 00300", email: "", founders: "Demo Founder", sector: "", stage: "", about: "", askedOn: addDays(today, -10) });
const joins = (name: string) => ({ name, contactName: "", phone: "", email: "", pan: "", gstin: "", address: "1 Demo Road", founders: "", sector: "", stage: "", startupNo: "", about: "", seats: "3", joinedOn: today });
const settings = { entityName: "", billedHere: true, billDeptCode: "INC", stages: "Idea", seatsTotal: "5", stayMonths: "18", fee: "5000", feeGstPct: "", feeHsnSac: "", juryCriteria: "Idea\nTeam", feedbackQuestions: "Space\nSupport" };

describe("the last day of a stay", () => {
  it("is the day before the same day some months later", () => {
    expect(lastDayOfStay("2027-01-01", 18)).toBe("2028-06-30");
    expect(lastDayOfStay("2027-01-15", 1)).toBe("2027-02-14");
    expect(lastDayOfStay("2027-01-31", 1)).toBe("2027-02-28");
  });
});

describe.skipIf(!!process.env.SKIP_DB_TESTS)("Incubation, from the enquiry on (database)", () => {
  let act: typeof import("@/lib/actions/incubation-more"), base: typeof import("@/lib/actions/incubation"), data: typeof import("@/lib/incubation-data"), more: typeof import("@/lib/incubation-more-data");
  let a = "", b = "", inc = "", jury = 0, mentor = 0, round = "";
  const status = async (x: string) => (await db.select().from(incApplicants).where(eq(incApplicants.id, x)))[0].status;
  const notes = async (who: string, like: RegExp) => (await db.select().from(hrNotifications).where(eq(hrNotifications.userId, who))).filter((n) => like.test(n.title));
  const yes = { result: "SELECTED" as const, marks: [4, 5], remarks: "Demo clear plan" };

  beforeAll(async () => {
    await db.transaction(async (tx) => { await wipe(tx); await loadDemoData(tx, { quiet: true }); });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await setOff([]);
    [act, base, data, more] = await Promise.all([import("@/lib/actions/incubation-more"), import("@/lib/actions/incubation"), import("@/lib/incubation-data"), import("@/lib/incubation-more-data")]);
    for (const k of Object.keys(id) as (keyof typeof id)[]) id[k] = await person(db, `Demo More ${k}`);
    await giveRole(db, id.admin, "Admin");
    await giveLevel(db, id.head, 4); await inDepartment(db, id.head, "INC");
    await giveLevel(db, id.skill, 4); await inDepartment(db, id.skill, "SKILL");
    await giveLevel(db, id.accounts, 11);
    await giveLevel(db, id.worker, 6);
    for (const [deptCode, userId] of [["INC", id.head], ["SKILL", id.skill]]) {
      await db.delete(s.deptPeople).where(and(eq(s.deptPeople.deptCode, deptCode), eq(s.deptPeople.position, "HEAD")));
      await db.insert(s.deptPeople).values({ deptCode, userId, position: "HEAD" }).onConflictDoNothing();
    }
    await saveBillSettings(db, { deptCode: "ACC", placeOfSupplyCode: "27", rentHsnSac: "997212", rentGstPct: 18, electricityHsnSac: "", electricityGstPct: 0, creditDays: null });
    await as(id.admin);
    ok(await base.saveIncubationSettingsAction(settings));
  }, 240_000);
  afterAll(async () => { current = null; await setOff([]); await pool.end(); });

  it("takes an enquiry that can be answered, and shows nothing to a worker", async () => {
    await as(id.worker);
    await expect(more.getApplicants()).rejects.toThrow();
    expect(no(await act.saveApplicantAction(null, asks("Demo A")))).toMatch(/don't have permission/);
    await as(id.head);
    expect(no(await act.saveApplicantAction(null, { ...asks("Demo A"), phone: "" }))).toMatch(/phone number or an email/);
    a = ok<{ id: string }>(await act.saveApplicantAction(null, asks("Demo A"))).id;
    b = ok<{ id: string }>(await act.saveApplicantAction(null, asks("Demo B"))).id;
    expect(no(await act.joinApplicantAction(a, joins("Demo A"), ""))).toMatch(/Only a start-up the jury selected/);
  });

  it("a start-up is on one planned round at a time, and the jury decides only once it has met", async () => {
    for (const [kind, name] of [["JURY", "Demo Jury"], ["MENTOR", "Demo Mentor"]] as const) ok(await act.saveIncPersonAction(null, { kind, name, organisation: "", expertise: "", phone: "", email: "", isActive: true }));
    expect(no(await act.saveIncPersonAction(null, { kind: "JURY", name: "demo jury", organisation: "", expertise: "", phone: "", email: "", isActive: true }))).toMatch(/already in the list/);
    const people = await db.select().from(incPeople);
    jury = people.find((p) => p.name === "Demo Jury")!.id; mentor = people.find((p) => p.name === "Demo Mentor")!.id;
    const v = { onDay: addDays(today, 3), atTime: "11:00", venue: "Demo room", notes: "", juryIds: [jury], applicantIds: [a, b] };
    expect(no(await act.saveRoundAction(null, { ...v, juryIds: [mentor] }))).toMatch(/jury from the list/);
    round = ok<{ id: string }>(await act.saveRoundAction(null, v)).id;
    expect(no(await act.saveRoundAction(null, { ...v, applicantIds: [a] }))).toMatch(/already on the round/);
    expect(no(await act.withdrawApplicantAction(a, false, "Demo changed plans"))).toMatch(/Take them off that round/);
    expect(no(await act.decideApplicantAction(round, a, yes))).toMatch(/has not met yet/);
    ok(await act.saveRoundAction(round, { ...v, onDay: today }));
    expect(no(await act.decideApplicantAction(round, a, { ...yes, marks: [4] }))).toMatch(/every point a mark/);
    ok(await act.decideApplicantAction(round, a, yes));
    expect((await more.getRounds()).rounds[0].status).toBe("PLANNED");
    ok(await act.decideApplicantAction(round, b, { result: "REJECTED", marks: [], remarks: "Demo too early" }));
    expect((await more.getRounds()).rounds[0].status).toBe("HELD");
    expect([await status(a), await status(b)]).toEqual(["SELECTED", "REJECTED"]);
    expect(no(await act.cancelRoundAction(round, "Demo mistake"))).toMatch(/is over/);
  });

  it("a selected start-up joins once, with its fee due and Accounts told; more seats than the centre has are refused", async () => {
    expect(no(await act.joinApplicantAction(a, { ...joins("Demo A"), seats: "9" }, "5000"))).toMatch(/seat/i);
    expect(await status(a)).toBe("SELECTED");
    const both = await Promise.all([1, 2].map(() => act.joinApplicantAction(a, joins("Demo A"), "5,000")));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    inc = ok<{ id: string }>(both.find((r) => r.ok)!).id;
    expect((await db.select().from(incFees).where(eq(incFees.tenantId, inc)))[0].amountPaise).toBe(500_000);
    expect(await notes(id.accounts, /Registration fee due: Demo A/)).toHaveLength(1);
    expect(no(await act.decideApplicantAction(round, a, { ...yes, result: "REJECTED" }))).toMatch(/already joined/);
    const home = await data.getIncubatees();
    expect(home.figures).toMatchObject({ seatsUsed: 3, seatsTotal: 5, feesDue: 1, selected: 0 });
  });

  it("the fee is billed only once its tax is filled in, and then not recorded a second time by hand", async () => {
    expect(no(await act.billFeeAction(inc))).toMatch(/GST rate and the HSN\/SAC/);
    await as(id.admin);
    ok(await base.saveIncubationSettingsAction({ ...settings, feeGstPct: "18", feeHsnSac: "998599" }));
    await as(id.head);
    const doc = ok<{ id: string }>(await act.billFeeAction(inc));
    expect((await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, doc.id)))[0]).toMatchObject({ status: "DRAFT", deptCode: "INC", grandTotal: "5900.00" });
    expect(no(await act.billFeeAction(inc))).toMatch(/already on an invoice/);
    expect(no(await act.setFeeAction(inc, "1"))).toMatch(/already billed/);
    expect(no(await act.receiveFeeAction(inc, { on: today, mode: "Cheque", reference: "D1" }))).toMatch(/don't have permission/);
    await as(id.accounts);
    expect(no(await act.receiveFeeAction(inc, { on: today, mode: "Cheque", reference: "D1" }))).toMatch(/on an invoice/);
    expect((await data.getIncubatee(inc)).more.fee?.status).toBe("BILLED");
    await db.update(incFees).set({ invoiceDocId: null }).where(eq(incFees.tenantId, inc));
    ok(await act.receiveFeeAction(inc, { on: today, mode: "Cheque", reference: "D1" }));
    ok(await act.refundFeeAction(inc, today, "Demo paid twice"));
    expect((await data.getIncubatee(inc)).more.fee?.status).toBe("REFUNDED");
    expect(no(await act.receiveFeeAction(inc, { on: today, mode: "Cheque", reference: "D1" }))).toMatch(/refunded/);
  });

  it("keeps mentors and requirements; a closed requirement takes no comment until it is opened again", async () => {
    await as(id.head);
    expect(no(await act.linkMentorAction(inc, jury, today, ""))).toMatch(/mentor from the list/);
    ok(await act.linkMentorAction(inc, mentor, today, ""));
    expect(no(await act.linkMentorAction(inc, mentor, today, ""))).toMatch(/already their mentor/);
    const n = ok<{ id: string }>(await act.addNeedAction(inc, { title: "Demo first customer", details: "", askedOn: today })).id;
    ok(await act.commentNeedAction(n, "Demo asked two companies", null));
    ok(await act.closeNeedAction(n, false, "Demo found one"));
    expect(no(await act.commentNeedAction(n, "Late", null))).toMatch(/is closed/);
    ok(await act.closeNeedAction(n, true, "Demo they left again"));
    expect((await data.getIncubatee(inc)).more.needs[0].notes).toHaveLength(3);
    expect((await data.getIncubatees()).figures.openNeeds).toBe(1);
  });

  it("an awareness session is asked of Skill Development, which makes the programme or declines, once", async () => {
    for (const topic of ["Demo patents", "Demo loans"]) ok(await act.askSessionAction({ topic, details: "", wantedOn: "" }));
    expect(await notes(id.skill, /Incubation asks for an awareness session/)).toHaveLength(2);
    const [x, y] = await db.select().from(incSessionAsks).orderBy(incSessionAsks.topic); // loans, patents
    const p = { kind: "AWARENESS", title: "Demo patents", description: "", startsOn: addDays(today, 5), endsOn: addDays(today, 5), timing: "", venue: "Demo hall", seats: 20, payMethod: "PERSON", fee: "", receiptOnly: false, gstApplies: true, facultyIds: [] as string[] };
    expect(no(await act.programmeForSessionAction(y.id, p))).toMatch(/don't have permission|Only the Skill/);
    await as(id.skill);
    const training = await import("@/lib/training-data");
    expect((await training.getProgrammeList()).asked.map((q) => q.topic).sort()).toEqual(["Demo loans", "Demo patents"]);
    expect(no(await act.programmeForSessionAction(y.id, { ...p, kind: "TRAINING" }))).toMatch(/awareness session/);
    const made = await act.programmeForSessionAction(y.id, p);
    const pid = ok<{ id: string }>(made).id;
    expect((await db.select().from(trnProgrammes).where(eq(trnProgrammes.id, pid)))[0].status).toBe("DRAFT");
    const count = (await db.select().from(trnProgrammes)).length;
    expect(no(await act.programmeForSessionAction(y.id, p))).toMatch(/already answered/);
    expect(await db.select().from(trnProgrammes)).toHaveLength(count);
    ok(await act.declineSessionAction(x.id, "Demo no trainer"));
    expect(await notes(id.head, /Awareness session: Demo/)).toHaveLength(2);
    await as(id.head);
    const seen = await more.getSessions();
    expect(seen.sessions.map((q) => q.title)).toContain("Demo patents");
    expect(seen.asks.map((q) => q.status)).toEqual(["DECLINED"]);
    expect(JSON.stringify(seen)).not.toMatch(/paise/i);
    await setOff(["training"]);
    expect(no(await act.askSessionAction({ topic: "Demo x", details: "", wantedOn: "" }))).toMatch(/switched off/);
    await setOff([]);
  });

  it("a service used takes the facility's discount as it is that day; only Admin sets discounts", async () => {
    const [f] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Demo Inc Chamber" }).returning({ id: s.quoteFacilities.id });
    expect(no(await act.saveDiscountAction(f.id, "10"))).toMatch(/don't have permission/);
    await as(id.admin);
    expect(no(await act.saveDiscountAction(f.id, "101"))).toMatch(/up to 100/);
    ok(await act.saveDiscountAction(f.id, "12.5"));
    await as(id.head);
    ok(await act.addUsageAction(inc, { usedOn: today, facilityId: f.id, service: "", qty: "1.5", rate: "999.99", note: "" }));
    // 1.5 x 999.99 = 1,499.985, less 12.5% = 1,312.486875
    expect((await db.select().from(incUsages))[0]).toMatchObject({ service: "Demo Inc Chamber", discountPct: "12.50", amountPaise: 131_249 });
    await as(id.admin);
    ok(await act.saveDiscountAction(f.id, ""));
    await as(id.head);
    const { usages } = (await data.getIncubatee(inc)).more;
    expect(usages[0].discountPct).toBe(12.5);
    ok(await act.removeUsageAction(usages[0].id, "Demo wrong line"));
    expect((await data.getIncubatee(inc)).more.usages).toHaveLength(0);
  });

  it("takes feedback any time and alumni details only after they graduate; their mentor is free again", async () => {
    expect(no(await act.addIncFeedbackAction(inc, { onDay: today, scores: [5], comment: "" }))).toMatch(/every question/);
    ok(await act.addIncFeedbackAction(inc, { onDay: today, scores: [5, 4], comment: "" }));
    const alumni = { isRunning: true, revenue: "", employees: "12", story: "", asOf: today };
    expect(no(await act.saveAlumniAction(inc, alumni))).toMatch(/graduated/);
    ok(await base.closeIncubateeAction(inc, "GRADUATED", today, "Demo own factory"));
    expect((await db.select().from(incMentorLinks))[0].toDay).toBe(today);
    ok(await act.saveAlumniAction(inc, alumni));
    ok(await act.saveAlumniAction(inc, { ...alumni, employees: "14" }));
    const v = (await data.getIncubatee(inc)).more;
    expect([v.alumni?.employees, v.feedbackAverages.map((x) => x.average)]).toEqual([14, [5, 4]]);
    expect((await db.select().from(incProfiles).where(eq(incProfiles.tenantId, inc)))[0].status).toBe("GRADUATED");
  });
});
