/** Incubation (Module 10): incubatees on Admin's tenants, the deposit, a longer stay (row 20), their own rent bills, service requests, and the module switch. Made-up data only. */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agreementsWithoutBill } from "@/db/admin-bill-notices";
import { saveBillSettings } from "@/db/admin-bill-settings";
import { makeRentDrafts } from "@/db/admin-rent-bill-writer";
import { setupElectricity } from "@/db/admin-rate-writer";
import { addAgreement, saveSpace, saveTenant } from "@/db/admin-tenant-writer";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { incubationEvery15Minutes } from "@/db/incubation-jobs";
import { ensureFoundation, HR_ADMIN_HEAD_POSITION } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admAgreementPeriods, admAgreements, admElectricityTerms, admRentBills, admTenants } from "@/db/schema-admin";
import { hrNotifications } from "@/db/schema-attendance";
import { incCategories, incDeposits, incExtensions, incProfiles, incRequests } from "@/db/schema-incubation";
import { monthOf } from "@/lib/admin/rent-bill";
import type { CurrentUser } from "@/lib/auth/current-user";
import { monthsLater } from "@/lib/incubation/rules";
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
const MONTH = monthOf(today);
const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
const id = { admin: "", head: "", helper: "", envHead: "", accounts: "", hrHead: "", md: "", worker: "" };
const as = async (who: string) => { current = await userFor(db, who); };
const setOff = (off: string[]) => db.update(s.settings).set({ disabledModules: off }).where(eq(s.settings.id, 1));
type R = { ok: boolean; message?: string; data?: unknown };
const ok = <T,>(r: R): T => { expect(r.ok ? "ok" : r.message).toBe("ok"); return r.data as T; };
const no = (r: R) => (r.ok ? "it was allowed" : r.message!);
const base = { name: "Demo Volt Start", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "1 Demo Road", founders: "Demo Founder", sector: "", stage: "Idea", startupNo: "", about: "", seats: "", joinedOn: addDays(today, -30) };

describe.skipIf(!!process.env.SKIP_DB_TESTS)("Incubation (database)", () => {
  let act: typeof import("@/lib/actions/incubation");
  let data: typeof import("@/lib/incubation-data");
  let inc = "", agreement = "", plain = "", ends = "";
  const space = async (name: string) => (await saveSpace(db, id.admin, { name, areaSqFt: "", location: "", notes: "", isActive: true })).id;
  const agr = async (tenantId: string, name: string, more = {}) => ({ tenantId, spaceId: await space(name), agreementNo: "", startsOn: addDays(today, -40), endsOn: addDays(today, 200), areaSqFt: "", monthlyRent: "10,000", fileId: null, notes: "", deposit: "", ...more });
  const notes = async (who: string, like: RegExp) => (await db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, who), eq(hrNotifications.kind, "incubation")))).filter((n) => like.test(n.title));
  const row = async () => (await db.select().from(admAgreements).where(eq(admAgreements.id, agreement)))[0];
  const deposit = async () => (await db.select().from(incDeposits).where(eq(incDeposits.agreementId, agreement)))[0];
  const flowOf = async () => (await db.select().from(incExtensions).where(and(eq(incExtensions.agreementId, agreement), eq(incExtensions.status, "WAITING"))))[0].flowRequestId!;

  beforeAll(async () => {
    await db.transaction(async (tx) => { await wipe(tx); await loadDemoData(tx, { quiet: true }); });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await setOff([]);
    act = await import("@/lib/actions/incubation");
    data = await import("@/lib/incubation-data");
    for (const k of Object.keys(id) as (keyof typeof id)[]) id[k] = await person(db, `Demo Inc ${k}`);
    await giveRole(db, id.admin, "Admin");
    await giveLevel(db, id.head, 4); await inDepartment(db, id.head, "INC");
    await giveLevel(db, id.helper, 5); await inDepartment(db, id.helper, "INC");
    await giveLevel(db, id.envHead, 4); await inDepartment(db, id.envHead, "ENV");
    await giveLevel(db, id.accounts, 11);
    await giveLevel(db, id.worker, 6);
    for (const [deptCode, userId] of [["INC", id.head], ["ENV", id.envHead]]) {
      await db.delete(s.deptPeople).where(and(eq(s.deptPeople.deptCode, deptCode), eq(s.deptPeople.position, "HEAD")));
      await db.insert(s.deptPeople).values({ deptCode, userId, position: "HEAD" }).onConflictDoNothing();
    }
    for (const [position, userId] of [[HR_ADMIN_HEAD_POSITION, id.hrHead], ["MD", id.md]]) {
      await db.delete(s.orgLeaders).where(eq(s.orgLeaders.position, position));
      await db.insert(s.orgLeaders).values({ position, userId });
    }
    if (!(await db.select().from(incCategories)).length) await db.insert(incCategories).values([{ name: "Testing", deptCode: "ENV" }, { name: "Mentoring", deptCode: "INC" }]);
    await saveBillSettings(db, { deptCode: "ACC", placeOfSupplyCode: "27", rentHsnSac: "997212", rentGstPct: 18, electricityHsnSac: "", electricityGstPct: 0, creditDays: null });
  }, 240_000);
  afterAll(async () => { current = null; await setOff([]); await pool.end(); });

  it("opens for Incubation and those who see every department; another head gets only the requests page, a worker nothing", async () => {
    for (const k of ["head", "helper", "accounts", "admin"] as const) { await as(id[k]); expect((await data.getIncubatees()).manage, k).toBe(k !== "accounts"); }
    await as(id.envHead);
    await expect(data.getIncubatees()).rejects.toMatchObject({ digest: expect.stringMatching(/NEXT_REDIRECT.*\/incubation\/requests/) });
    await expect(data.getIncubationBills()).rejects.toMatchObject(FORBIDDEN);
    expect(no(await act.saveIncubateeAction(null, base))).toMatch(/Only the Incubation department/);
    await as(id.worker);
    await expect(data.getIncubatees()).rejects.toMatchObject(FORBIDDEN);
    await expect(data.getServiceRequests()).rejects.toMatchObject(FORBIDDEN);
  });

  it("refuses everything while the module is switched off", async () => {
    await setOff(["incubation"]);
    await as(id.admin);
    expect(no(await act.saveIncubateeAction(null, base))).toMatch(/don't have permission|switched off/);
    await expect(data.getIncubatees()).rejects.toMatchObject(FORBIDDEN);
    await setOff([]);
  });

  it("an incubatee is one of Admin's tenants with a profile; a wrong stage, day or name is refused and leaves nothing behind", async () => {
    await as(id.head);
    expect(no(await act.saveIncubateeAction(null, { ...base, stage: "Rocket" }))).toMatch(/stage from the list/);
    expect(no(await act.saveIncubateeAction(null, { ...base, joinedOn: "2026-02-30" }))).toMatch(/day they joined/);
    expect(await db.select().from(admTenants).where(eq(admTenants.name, base.name))).toHaveLength(0);
    inc = ok<{ id: string }>(await act.saveIncubateeAction(null, base)).id;
    expect(no(await act.saveIncubateeAction(null, base))).toMatch(/already a tenant with this name/);
    ok(await act.saveIncubateeAction(inc, { ...base, seats: "4", phone: "90001 00001" }));
    expect((await db.select().from(admTenants).where(eq(admTenants.id, inc)))[0].phone).toBe("90001 00001");
    const v = await data.getIncubatee(inc);
    expect(v.profile.seats).toBe("4");
    expect(v.history.map((h) => h.detail).join()).toMatch(/seats/i);
    plain = (await saveTenant(db, id.admin, { name: "Demo Plain Shop", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "" })).id;
    await expect(data.getIncubatee(plain)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("gives one agreement and one deposit together, only to an incubatee; the space stays Admin's", async () => {
    const plainAgr = await agr(plain, "Demo Shop 9");
    expect(no(await act.addIncubateeAgreementAction(plainAgr))).toMatch(/incubatee could not be found/);
    const a = await agr(inc, "Demo Bay 1", { deposit: "0x10" });
    expect(no(await act.addIncubateeAgreementAction(a))).toMatch(/security deposit as a number/);
    expect(await db.select().from(admAgreements).where(eq(admAgreements.tenantId, inc))).toHaveLength(0);
    agreement = ok<{ id: string }>(await act.addIncubateeAgreementAction({ ...a, deposit: "25,000" })).id;
    expect((await deposit()).amountPaise).toBe(2_500_000);
    ok(await act.setDepositAction(agreement, "30000"));
    expect(await db.select().from(incDeposits).where(eq(incDeposits.agreementId, agreement))).toHaveLength(1);
    // Another tenant cannot take the same space.
    await expect(addAgreement(db, id.admin, { ...plainAgr, spaceId: a.spaceId })).rejects.toThrow(/already let to Demo Volt Start/);
    await addAgreement(db, id.admin, plainAgr);
    await setupElectricity(db, id.admin, { agreementId: agreement, mode: "FIXED", monthlyAmount: "500", unitRate: "", from: a.startsOn });
    ends = a.endsOn;
  });

  it("Accounts, not Incubation, record the deposit; its amount is then fixed, and it goes back only when the stay is over", async () => {
    const got = { on: today, mode: "Bank transfer", reference: "DEMO-1" };
    expect(no(await act.receiveDepositAction(agreement, got))).toMatch(/don't have permission/);
    await as(id.accounts);
    expect(no(await act.receiveDepositAction(agreement, { ...got, on: addDays(today, 1) }))).toMatch(/future/);
    ok(await act.receiveDepositAction(agreement, got));
    expect(no(await act.receiveDepositAction(agreement, got))).toMatch(/already received/);
    ok(await act.undoDepositReceiptAction(agreement, "Demo typed on the wrong line"));
    ok(await act.receiveDepositAction(agreement, got));
    expect(no(await act.refundDepositAction(agreement, { on: today, keep: "", keepReason: "", mode: "Cheque", reference: "" }))).toMatch(/still running/);
    await as(id.head);
    expect(no(await act.setDepositAction(agreement, "1"))).toMatch(/amount is fixed/);
  });

  it("a longer stay in whole months goes through row 20; the end date, rent and electricity move only on the MD's yes", async () => {
    expect(no(await act.askExtensionAction(agreement, 0, "Demo growing well"))).toMatch(/whole months/);
    expect(no(await act.askExtensionAction(agreement, 1.5, "Demo growing well"))).toMatch(/whole months/);
    ok(await act.askExtensionAction(agreement, 3, "Demo growing well"));
    expect(no(await act.askExtensionAction(agreement, 3, "Demo growing well"))).toMatch(/already waiting/);
    expect(no(await act.endIncubateeAgreementAction(agreement, today, "Demo leaving"))).toMatch(/waiting for approval/);
    ok(await act.takeBackExtensionAction((await db.select().from(incExtensions).where(eq(incExtensions.agreementId, agreement)))[0].id, "Demo asked too early"));
    ok(await act.askExtensionAction(agreement, 3, "Demo growing well"));
    let flow = await flowOf();
    await decideFlow(db, flow, id.hrHead, "APPROVE", "Fine with us");
    expect((await row()).endsOn).toBe(ends);
    await decideFlow(db, flow, id.md, "REJECT", "Demo not now");
    expect((await row()).endsOn).toBe(ends);
    ok(await act.askExtensionAction(agreement, 3, "Demo growing well"));
    flow = await flowOf();
    await expect(decideFlow(db, flow, id.head, "APPROVE", "My own")).rejects.toThrow();
    await decideFlow(db, flow, id.hrHead, "APPROVE", "Fine with us");
    await decideFlow(db, flow, id.md, "APPROVE", "Fine with us");
    const to = monthsLater(ends, 3);
    expect((await row()).endsOn).toBe(to);
    expect((await db.select().from(admAgreementPeriods).where(eq(admAgreementPeriods.agreementId, agreement))).map((p) => p.toDate)).toEqual([to]);
    expect((await db.select().from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, agreement))).map((p) => p.toDate)).toEqual([to]);
  });

  it("a longer stay is refused when the space is let to someone else by then, at asking and again at the final approval", async () => {
    const a = await row();
    ok(await act.askExtensionAction(agreement, 2, "Demo growing well"));
    const flow = await flowOf();
    await decideFlow(db, flow, id.hrHead, "APPROVE", "Fine with us");
    await addAgreement(db, id.admin, { ...(await agr(plain, "Demo unused")), spaceId: a.spaceId, startsOn: addDays(a.endsOn, 1), endsOn: addDays(a.endsOn, 60) });
    await expect(decideFlow(db, flow, id.md, "APPROVE", "Fine with us")).rejects.toThrow(/let to Demo Plain Shop/);
    expect((await row()).endsOn).toBe(a.endsOn);
    await decideFlow(db, flow, id.md, "REJECT", "Demo space is taken");
    expect(no(await act.askExtensionAction(agreement, 2, "Demo growing well"))).toMatch(/let to Demo Plain Shop/);
  });

  it("bills incubatees under Incubation and Admin's tenants under Admin's department, never each other's, and never the deposit", async () => {
    expect((await agreementsWithoutBill(db, MONTH, "INCUBATEE")).map((x) => x.id)).toEqual([agreement]);
    expect((await agreementsWithoutBill(db, MONTH)).map((x) => x.id)).not.toContain(agreement);
    const mine = ok<{ made: { agreementId: string; docId: string }[] }>(await act.makeIncubateeDraftsAction({ month: MONTH }));
    expect(mine.made.map((m) => m.agreementId)).toEqual([agreement]);
    const [doc] = await db.select().from(s.invoiceDocs).where(eq(s.invoiceDocs.id, mine.made[0].docId));
    expect(doc).toMatchObject({ deptCode: "INC", status: "DRAFT", grandTotal: "12300.00" });
    expect(ok<{ made: unknown[]; skipped: { reason: string }[] }>(await act.makeIncubateeDraftsAction({ month: MONTH }))).toMatchObject({ made: [], skipped: [{ reason: expect.stringMatching(/already made/) }] });
    const admins = await makeRentDrafts(db, id.admin, { month: MONTH });
    expect(admins.made.length).toBeGreaterThan(0);
    expect(admins.made.map((m) => m.agreementId)).not.toContain(agreement);
    const { data: page } = await data.getIncubationBills();
    expect(page.rows.map((r) => r.agreementId)).toEqual([agreement]);
    expect((await data.getIncubatee(inc)).bills).toHaveLength(1);
  });

  it("makes no draft when another body bills the incubatees", async () => {
    await as(id.admin);
    const v = { entityName: "Demo Foundation", billedHere: false, billDeptCode: "INC", stages: "Idea\nPrototype", seatsTotal: "", stayMonths: "18", fee: "", feeGstPct: "", feeHsnSac: "", juryCriteria: "Idea\nTeam", feedbackQuestions: "Space\nSupport" };
    expect(no(await act.saveIncubationSettingsAction({ ...v, entityName: " " }))).toMatch(/who bills the incubatees/);
    ok(await act.saveIncubationSettingsAction(v));
    await as(id.head);
    expect(no(await act.makeIncubateeDraftsAction({ month: MONTH }))).toMatch(/Demo Foundation bills the incubatees/);
    expect(no(await act.saveIncubationSettingsAction(v))).toMatch(/don't have permission/);
    await as(id.admin);
    ok(await act.saveIncubationSettingsAction({ ...v, entityName: "", billedHere: true }));
    expect((await data.getIncubationSettings()).history).toHaveLength(2);
  });

  it("sends a service request to the head of the department its kind belongs to, who sees and closes only their own", async () => {
    const cats = await db.select().from(incCategories);
    const env = cats.find((c) => c.deptCode === "ENV")!, own = cats.find((c) => c.deptCode === "INC")!;
    await as(id.head);
    const r1 = ok<{ id: string }>(await act.addServiceRequestAction({ tenantId: inc, categoryId: env.id, details: "Demo salt spray test" })).id;
    const r2 = ok<{ id: string }>(await act.addServiceRequestAction({ tenantId: inc, categoryId: own.id, details: "Demo mentor hour" })).id;
    expect(await notes(id.envHead, /Demo Volt Start asks for/)).toHaveLength(1);
    expect(await notes(id.head, /asks for/)).toHaveLength(1);
    await as(id.envHead);
    expect((await data.getServiceRequests()).rows.map((r) => r.id)).toEqual([r1]);
    expect(no(await act.moveServiceRequestAction(r2, "DONE", "Not mine"))).toMatch(/could not be found/);
    expect(no(await act.moveServiceRequestAction(r1, "CANCELLED", "Demo not needed"))).toMatch(/Only the Incubation department/);
    ok(await act.moveServiceRequestAction(r1, "IN_PROGRESS", ""));
    expect(no(await act.moveServiceRequestAction(r1, "DONE", " "))).toMatch(/what was done/);
    ok(await act.moveServiceRequestAction(r1, "DONE", "Demo test finished"));
    expect(no(await act.moveServiceRequestAction(r1, "DONE", "Again"))).toMatch(/already closed/);
    expect(await notes(id.head, /is done/)).toHaveLength(1);
    await as(id.head);
    ok(await act.resendServiceRequestAction(r2, env.id));
    expect((await db.select().from(incRequests).where(eq(incRequests.id, r2)))[0]).toMatchObject({ deptCode: "ENV", status: "OPEN" });
    expect(await notes(id.envHead, /asks for/)).toHaveLength(2);
    ok(await act.moveServiceRequestAction(r2, "CANCELLED", "Demo not needed"));
  });

  it("numbers two requests made at the same moment differently", async () => {
    const [c] = await db.select().from(incCategories).where(eq(incCategories.deptCode, "ENV"));
    const both = await Promise.all([1, 2].map((n) => act.addServiceRequestAction({ tenantId: inc, categoryId: c.id, details: `Demo at once ${n}` })));
    both.forEach((r) => ok(r));
    const numbers = (await db.select({ n: incRequests.number }).from(incRequests)).map((r) => r.n);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it("reminds Incubation once of a stay about to end and of missing drafts, from 09:00", async () => {
    const at = (h: string) => new Date(`${today}T${h}:00+05:30`);
    await db.update(admAgreements).set({ endsOn: addDays(today, 20) }).where(eq(admAgreements.id, agreement));
    await db.delete(admRentBills).where(eq(admRentBills.agreementId, agreement));
    expect(await incubationEvery15Minutes(db, at("08:30"))).toEqual({ ending: 0, rentDrafts: 0 });
    await incubationEvery15Minutes(db, at("09:15"));
    await incubationEvery15Minutes(db, at("09:30"));
    expect(await notes(id.head, /the stay in Demo Bay 1 ends/)).toHaveLength(1);
    expect(await notes(id.head, /Make the incubatees' rent bill drafts/)).toHaveLength(1);
  });

  it("lets them leave only after the agreement is ended and the deposit settled, says the last month is not billed, and can bring them back", async () => {
    await as(id.head);
    const leave = () => act.closeIncubateeAction(inc, "GRADUATED", today, "Demo own factory");
    expect(no(await leave())).toMatch(/End the agreement first/);
    ok(await act.endIncubateeAgreementAction(agreement, today, "Demo own factory"));
    expect(no(await leave())).toMatch(/deposit is still held/);
    expect((await data.getIncubatee(inc)).unbilled).toHaveLength(1);
    await as(id.accounts);
    const refund = { on: today, keep: "30001", keepReason: "Demo broken door", mode: "Cheque", reference: "" };
    expect(no(await act.refundDepositAction(agreement, refund))).toMatch(/cannot be more than the deposit/);
    expect(no(await act.refundDepositAction(agreement, { ...refund, keep: "1,000", keepReason: "" }))).not.toBe("it was allowed");
    ok(await act.refundDepositAction(agreement, { ...refund, keep: "1,000" }));
    expect(await deposit()).toMatchObject({ refundPaise: 2_900_000, deductPaise: 100_000 });
    await as(id.head);
    ok(await leave());
    expect((await db.select().from(incProfiles).where(eq(incProfiles.tenantId, inc)))[0].status).toBe("GRADUATED");
    expect((await db.select().from(admTenants).where(eq(admTenants.id, inc)))[0].status).toBe("ENDED");
    expect(no(await act.addServiceRequestAction({ tenantId: inc, categoryId: 1, details: "Demo late" }))).toMatch(/not with us any more/);
    ok(await act.bringBackIncubateeAction(inc, "Demo second start"));
    expect((await db.select().from(admTenants).where(eq(admTenants.id, inc)))[0].status).toBe("ACTIVE");
  });
});
