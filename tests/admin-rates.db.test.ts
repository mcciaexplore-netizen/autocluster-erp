/**
 * Admin's rents and electricity (Module 10, part 1, stage A2): a rent or an electricity rate is only ever changed by a request that goes through the
 * approval table's row 21 (asked by Admin, first approved by the HR and Admin head, then by the MD); the first electricity arrangement; the meter readings.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminrates npx vitest run --project db tests/admin-rates.db.test.ts
 */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { saveAdmSettings } from "@/db/admin-common";
import { periodsOf, saveSpace, saveTenant, addAgreement } from "@/db/admin-tenant-writer";
import "@/db/flow-hooks";
import { decideFlow } from "@/db/flow-writer";
import { ensureFoundation, saveHrAdminHead, saveLeaders } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admAgreements, admElectricityTerms, admHistory, admMeterReadings, admRateRequests } from "@/db/schema-admin";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const NO_PERMISSION = /^You don't have permission/;

let adminRole = "";
let level10 = "";
let finance = "";
let md = "";
let agm = "";
let hrHead = "";
let adminHod = "";
let otherHod = "";
let execution = "";
let adminDept = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));
const ok = (r: { ok: boolean; message?: string }): { id: string } => {
  expect(r.ok ? "ok" : r.message).toBe("ok");
  return (r as unknown as { data: { id: string } }).data;
};
const sentence = (r: { ok: boolean; message?: string }) => (r.ok ? "" : (r.message ?? ""));
const history = async (id: string) => (await db.select().from(admHistory).where(and(eq(admHistory.entityKind, "agreement"), eq(admHistory.entityId, id))).orderBy(admHistory.id)).map((h) => h.detail);
const flowOf = async (rateId: string) => (await db.select().from(s.flowRequests).where(and(eq(s.flowRequests.subjectKind, "adm_rate_change"), eq(s.flowRequests.subjectId, rateId))))[0];
const rateRow = async (rateId: string) => (await db.select().from(admRateRequests).where(eq(admRateRequests.id, rateId)))[0];
const approveFirst = (rateFlowId: string) => decideFlow(db, rateFlowId, hrHead, "APPROVE", "Checked the figures, fine");
const approveFinal = (rateFlowId: string) => decideFlow(db, rateFlowId, md, "APPROVE", "Approved");

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin: rent and electricity changes, meter readings (database)", () => {
  let tenant = "";
  let agreementA = ""; // rent and electricity changes, readings
  let agreementB = ""; // no electricity at all
  let agreementC = ""; // ending it
  let actions: typeof import("@/lib/actions/admin-rates");

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminDept = d.code;
    adminRole = await person(db, "Admin Role Tester");
    level10 = await person(db, "Level Ten Tester");
    finance = await person(db, "Finance Tester");
    md = await person(db, "MD Tester");
    agm = await person(db, "AGM Tester");
    hrHead = await person(db, "HR Admin Head Tester");
    adminHod = await person(db, "Admin Head Tester");
    otherHod = await person(db, "Other Head Tester");
    execution = await person(db, "Execution Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, level10, 10);
    await giveLevel(db, finance, 11);
    await giveLevel(db, md, 13);
    await giveLevel(db, agm, 12);
    await giveLevel(db, adminHod, 4);
    await giveLevel(db, otherHod, 4);
    await giveLevel(db, execution, 6);
    await inDepartment(db, adminHod, adminDept);
    await inDepartment(db, otherHod, "ENV");
    await inDepartment(db, execution, adminDept);
    await saveLeaders(db, { AGM: [agm], MD: [md] });
    await saveHrAdminHead(db, hrHead);
    await setAdmin(true);
    actions = await import("@/lib/actions/admin-rates");
    // The fixtures are made with the writers (the first rent comes with an agreement): Demo names, nothing real.
    tenant = (await saveTenant(db, adminRole, { name: "Demo Rates Tenant", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "" })).id;
    const room = async (name: string) => (await saveSpace(db, adminRole, { name, areaSqFt: "", location: "", notes: "", isActive: true })).id;
    const mk = async (name: string, rent: string) => (await addAgreement(db, adminRole, { tenantId: tenant, spaceId: await room(name), agreementNo: name, startsOn: "2025-01-01", endsOn: "2027-12-31", areaSqFt: "", monthlyRent: rent, fileId: null, notes: "" })).id;
    agreementA = await mk("Rates Shop A", "20,000");
    agreementB = await mk("Rates Shop B", "10,000");
    agreementC = await mk("Rates Shop C", "15,000");
  }, 240_000);

  const rentAsk = (o: Record<string, unknown> = {}) => ({ agreementId: agreementA, effectiveFrom: "2026-04-01", newRent: "22,000", narration: "The yearly rise agreed with the tenant", ...o });

  describe("who may ask", () => {
    it("Admin and Level 10 ask; the head of the Admin department, Accounts, the AGM, the MD, another department's head and an executive cannot (they hold no admin.rates)", async () => {
      for (const who of [finance, agm, md, adminHod, otherHod, execution]) {
        await as(who);
        expect(sentence(await actions.askRentChangeAction(rentAsk())), who).toMatch(NO_PERMISSION);
        expect(sentence(await actions.askElectricityChangeAction({ agreementId: agreementA, mode: "FIXED", monthlyAmount: "2000", unitRate: "", effectiveFrom: "2026-07-01", narration: "Nope nope" })), who).toMatch(NO_PERMISSION);
        expect(sentence(await actions.withdrawRateChangeAction("00000000-0000-4000-8000-000000000000", "Nope nope")), who).toMatch(NO_PERMISSION);
      }
      expect(await db.select({ id: admRateRequests.id }).from(admRateRequests)).toHaveLength(0);
      expect(await db.select({ id: s.flowRequests.id }).from(s.flowRequests).where(eq(s.flowRequests.subjectKind, "adm_rate_change"))).toHaveLength(0);
    });
  });

  describe("a rent change", () => {
    it("is refused, in plain words and with nothing saved, when the rent, the day or the narration is wrong", async () => {
      await as(adminRole);
      const bad = async (o: Record<string, unknown>, re: RegExp) => expect(sentence(await actions.askRentChangeAction(rentAsk(o))), JSON.stringify(o)).toMatch(re);
      await bad({ newRent: "" }, /new monthly rent/);
      await bad({ newRent: "0" }, /new monthly rent/);
      await bad({ newRent: "abc" }, /new monthly rent/);
      await bad({ newRent: "99,99,99,999" }, /too large/);
      await bad({ newRent: "20,000" }, /same as the current rent/);
      await bad({ effectiveFrom: "" }, /day the change starts/);
      await bad({ effectiveFrom: "2026-02-30" }, /day the change starts/);
      await bad({ effectiveFrom: "2025-01-01" }, /must start after 1 Jan 2025/);
      await bad({ effectiveFrom: "2028-01-01" }, /on or before the agreement's last day/);
      await bad({ narration: "  " }, /write why/);
      await bad({ narration: "ok" }, /write why/);
      await bad({ agreementId: "00000000-0000-4000-8000-000000000000" }, /agreement could not be found/);
      expect(await db.select({ id: admRateRequests.id }).from(admRateRequests)).toHaveLength(0);
    });

    let rate1 = "";
    it("goes for approval and changes nothing yet: one request in the approval flow, the first approver told, History and Activity say so", async () => {
      await as(adminRole);
      rate1 = ok(await actions.askRentChangeAction(rentAsk())).id;
      const row = await rateRow(rate1);
      expect(row).toMatchObject({ kind: "RENT", status: "WAITING", newRentPaise: 2_200_000, effectiveFrom: "2026-04-01", narration: "The yearly rise agreed with the tenant" });
      const f = await flowOf(rate1);
      expect(f).toMatchObject({ ruleKey: "rent_electricity_rate", status: "WAITING", stage: "FIRST", requestedBy: adminRole, deptCode: adminDept, link: `/admin/tenants/${tenant}` });
      expect(f.subjectLabel).toBe("Rent: Demo Rates Tenant, Rates Shop A");
      expect(f.summary).toBe("Change the rent of Demo Rates Tenant for Rates Shop A from Rs 20,000.00 to Rs 22,000.00 a month, from 1 Apr 2026");
      expect(row.flowRequestId).toBe(f.id);
      // the rent is untouched
      expect(await periodsOf(db, agreementA)).toHaveLength(1);
      expect((await periodsOf(db, agreementA))[0].monthlyRentPaise).toBe(2_000_000);
      expect((await history(agreementA)).at(-1)).toBe("Asked to change the rent from Rs 20,000.00 to Rs 22,000.00 a month from 2026-04-01. Waiting for approval.");
      const bell = await db.select().from(hrNotifications).where(and(eq(hrNotifications.kind, "approval"), eq(hrNotifications.userId, hrHead)));
      expect(bell.some((n) => n.dedupeKey.includes(f.id))).toBe(true);
    });

    it("a second change of the same agreement's rent cannot be asked while one is waiting; the electricity is a separate matter", async () => {
      await as(level10);
      expect(sentence(await actions.askRentChangeAction(rentAsk({ newRent: "23,000" })))).toMatch(/already waiting for approval/);
      expect(await db.select({ id: admRateRequests.id }).from(admRateRequests)).toHaveLength(1);
    });

    it("only the people the table names decide: nobody approves their own request, the MD cannot give the first approval, the HR and Admin head cannot give the final one", async () => {
      const f = await flowOf(rate1);
      await expect(decideFlow(db, f.id, adminRole, "APPROVE", "Approving my own")).rejects.toThrow();
      await expect(decideFlow(db, f.id, md, "APPROVE", "Too early for me")).rejects.toThrow();
      await expect(decideFlow(db, f.id, level10, "APPROVE", "Not named in the table")).rejects.toThrow();
      expect((await rateRow(rate1)).status).toBe("WAITING");
      await approveFirst(f.id);
      expect((await flowOf(rate1)).stage).toBe("FINAL");
      expect(await periodsOf(db, agreementA)).toHaveLength(1); // still not changed after the first approval
      await expect(decideFlow(db, f.id, hrHead, "APPROVE", "Again from me")).rejects.toThrow();
    });

    it("the final approval starts the new rent on its day, ends the old one the day before, keeps both, and puts the narration and the approver in History", async () => {
      const f = await flowOf(rate1);
      await approveFinal(f.id);
      const periods = await periodsOf(db, agreementA);
      expect(periods.map((p) => [p.fromDate, p.toDate, p.monthlyRentPaise, p.reason])).toEqual([
        ["2025-01-01", "2026-03-31", 2_000_000, "First rent of the agreement"],
        ["2026-04-01", "2027-12-31", 2_200_000, "The yearly rise agreed with the tenant"],
      ]);
      expect(await rateRow(rate1)).toMatchObject({ status: "APPROVED" });
      const h = (await db.select().from(admHistory).where(and(eq(admHistory.entityId, agreementA), eq(admHistory.action, "rent changed"))))[0];
      expect(h.detail).toBe("The rent of Demo Rates Tenant for Rates Shop A changed from Rs 20,000.00 to Rs 22,000.00 a month, from 2026-04-01 (approved).");
      expect(h.reason).toBe("The yearly rise agreed with the tenant");
      expect(h.byUserId).toBe(md);
    });

    it("a rejected request changes nothing and says so; a withdrawn one too, and only the person who asked can withdraw it", async () => {
      await as(adminRole);
      const rejected = ok(await actions.askRentChangeAction(rentAsk({ effectiveFrom: "2026-10-01", newRent: "30,000", narration: "A big rise" }))).id;
      await decideFlow(db, (await flowOf(rejected)).id, hrHead, "REJECT", "Too much for one step");
      expect(await rateRow(rejected)).toMatchObject({ status: "REJECTED" });
      expect((await periodsOf(db, agreementA)).map((p) => p.monthlyRentPaise)).toEqual([2_000_000, 2_200_000]);
      const lastLine = (await history(agreementA)).at(-1)!;
      expect(lastLine).toBe("The request to change the rent from 2026-10-01 was rejected. Nothing was changed.");

      const withdrawn = ok(await actions.askRentChangeAction(rentAsk({ effectiveFrom: "2026-10-01", newRent: "25,000", narration: "Another try" }))).id;
      await as(level10); // holds admin.rates too, but did not ask
      expect(sentence(await actions.withdrawRateChangeAction(withdrawn, "Not mine to withdraw"))).toMatch(/Only the person who asked can withdraw/);
      expect((await rateRow(withdrawn)).status).toBe("WAITING");
      await as(adminRole);
      expect(sentence(await actions.withdrawRateChangeAction(withdrawn, " "))).toMatch(/write why/);
      ok(await actions.withdrawRateChangeAction(withdrawn, "Decided to wait a month"));
      expect(await rateRow(withdrawn)).toMatchObject({ status: "CANCELLED" });
      expect((await flowOf(withdrawn)).status).toBe("CANCELLED");
      expect(sentence(await actions.withdrawRateChangeAction(withdrawn, "Again"))).toMatch(/still waiting/);
      expect((await history(agreementA)).at(-1)).toBe("The request to change the rent from 2026-10-01 was withdrawn. Nothing was changed.");
      expect(await periodsOf(db, agreementA)).toHaveLength(2);
    });

    it("the day must still fit when the final approval is given: if the agreement changed meanwhile the approval is refused and nothing is saved", async () => {
      await as(adminRole);
      const rate = ok(await actions.askRentChangeAction(rentAsk({ effectiveFrom: "2026-10-01", newRent: "26,000", narration: "Rise from October" }))).id;
      const f = await flowOf(rate);
      await approveFirst(f.id);
      await db.update(admAgreements).set({ status: "ENDED", endedOn: "2026-09-15" }).where(eq(admAgreements.id, agreementA)); // as if it had been ended while the request waited
      await expect(approveFinal(f.id)).rejects.toThrow(/can no longer be made: This agreement has ended/);
      expect((await rateRow(rate)).status).toBe("WAITING");
      expect((await flowOf(rate)).status).toBe("WAITING");
      expect(await periodsOf(db, agreementA)).toHaveLength(2);
      await db.update(admAgreements).set({ status: "ACTIVE", endedOn: null }).where(eq(admAgreements.id, agreementA));
      await approveFinal(f.id);
      expect((await periodsOf(db, agreementA)).map((p) => [p.fromDate, p.toDate, p.monthlyRentPaise])).toEqual([
        ["2025-01-01", "2026-03-31", 2_000_000],
        ["2026-04-01", "2026-09-30", 2_200_000],
        ["2026-10-01", "2027-12-31", 2_600_000],
      ]);
      // a change must start after the latest period began: the old April day is no longer open
      expect(sentence(await actions.askRentChangeAction(rentAsk({ effectiveFrom: "2026-10-01", newRent: "27,000" })))).toMatch(/must start after 1 Oct 2026/);
    });
  });

  describe("electricity", () => {
    const setup = (o: Record<string, unknown> = {}) => ({ agreementId: agreementA, mode: "METER", monthlyAmount: "", unitRate: "9.5", from: "2025-01-01", ...o });

    it("is set up once by the Admin department, like the first rent: the price or amount is checked, the day must be inside the agreement", async () => {
      for (const who of [finance, agm, md, execution]) {
        await as(who);
        expect(sentence(await actions.setupElectricityAction(setup())), who).toMatch(NO_PERMISSION);
      }
      await as(otherHod); // holds admin.manage, but only for their own department
      expect(sentence(await actions.setupElectricityAction(setup()))).toMatch(/Only the Admin department/);
      await as(adminHod); // the head of the Admin department holds admin.manage
      const bad = async (o: Record<string, unknown>, re: RegExp) => expect(sentence(await actions.setupElectricityAction(setup(o))), JSON.stringify(o)).toMatch(re);
      await bad({ mode: "" }, /how electricity is charged/);
      await bad({ mode: "FIXED", monthlyAmount: "" }, /fixed amount a month/);
      await bad({ mode: "FIXED", monthlyAmount: "0" }, /fixed amount a month/);
      await bad({ unitRate: "" }, /price of one unit/);
      await bad({ unitRate: "9500" }, /too large/);
      await bad({ unitRate: "abc" }, /price of one unit/);
      await bad({ from: "2024-12-31" }, /within the agreement/);
      await bad({ from: "2028-01-01" }, /within the agreement/);
      await bad({ from: "" }, /day electricity starts/);
      expect(await db.select({ id: admElectricityTerms.id }).from(admElectricityTerms)).toHaveLength(0);
      ok(await actions.setupElectricityAction(setup()));
      const [t] = await db.select().from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, agreementA));
      expect(t).toMatchObject({ fromDate: "2025-01-01", toDate: "2027-12-31", mode: "METER", unitRatePaise: "950.00", fixedMonthlyPaise: null });
      expect((await history(agreementA)).at(-1)).toBe("Electricity for Demo Rates Tenant, Rates Shop A: ₹9.50 a unit, by the meter, from 2025-01-01.");
      expect(sentence(await actions.setupElectricityAction(setup({ mode: "FIXED", monthlyAmount: "2000" })))).toMatch(/already set up/);
    });

    it("a change cannot be asked before electricity is set up, nor to the same thing", async () => {
      await as(adminRole);
      const change = (o: Record<string, unknown>) => ({ agreementId: agreementB, mode: "FIXED", monthlyAmount: "2000", unitRate: "", effectiveFrom: "2026-07-01", narration: "Supply cost went up", ...o });
      expect(sentence(await actions.askElectricityChangeAction(change({})))).toMatch(/not set up for this agreement yet/);
      expect(sentence(await actions.askElectricityChangeAction(change({ agreementId: agreementA, mode: "METER", unitRate: "9.50", monthlyAmount: "" })))).toMatch(/same as the present arrangement/);
      expect(sentence(await actions.askElectricityChangeAction(change({ agreementId: agreementA, narration: "x" })))).toMatch(/write why/);
      expect(sentence(await actions.askElectricityChangeAction(change({ agreementId: agreementA, effectiveFrom: "2025-01-01" })))).toMatch(/must start after 1 Jan 2025/);
      expect(await db.select({ id: admRateRequests.id }).from(admRateRequests).where(eq(admRateRequests.kind, "ELECTRICITY"))).toHaveLength(0);
    });

    it("a change goes through the same approval; when approved the old arrangement ends the day before and both are kept", async () => {
      await as(level10);
      const rate = ok(await actions.askElectricityChangeAction({ agreementId: agreementA, mode: "FIXED", monthlyAmount: "2,000", unitRate: "", effectiveFrom: "2026-07-01", narration: "The tenant asked for a fixed amount" })).id;
      const f = await flowOf(rate);
      expect(f).toMatchObject({ ruleKey: "rent_electricity_rate", stage: "FIRST", requestedBy: level10 });
      expect(f.summary).toBe("Change the electricity of Demo Rates Tenant for Rates Shop A from ₹9.50 a unit, by the meter to ₹2,000.00 a month, fixed, from 1 Jul 2026");
      expect(sentence(await actions.askElectricityChangeAction({ agreementId: agreementA, mode: "METER", monthlyAmount: "", unitRate: "10", effectiveFrom: "2026-08-01", narration: "Another" }))).toMatch(/already waiting/);
      expect((await db.select().from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, agreementA)))).toHaveLength(1);
      await approveFirst(f.id);
      await approveFinal(f.id);
      const terms = await db.select().from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, agreementA)).orderBy(admElectricityTerms.fromDate);
      expect(terms.map((t) => [t.fromDate, t.toDate, t.mode, t.fixedMonthlyPaise, t.unitRatePaise])).toEqual([
        ["2025-01-01", "2026-06-30", "METER", null, "950.00"],
        ["2026-07-01", "2027-12-31", "FIXED", 200_000, null],
      ]);
      expect(terms[1].reason).toBe("The tenant asked for a fixed amount");
      expect((await rateRow(rate)).status).toBe("APPROVED");
      expect((await history(agreementA)).at(-1)).toBe("The electricity of Demo Rates Tenant for Rates Shop A changed from ₹9.50 a unit, by the meter to ₹2,000.00 a month, fixed, from 2026-07-01 (approved).");
    });
  });

  describe("meter readings", () => {
    const reading = (o: Record<string, unknown> = {}) => ({ agreementId: agreementA, readOn: "2026-01-10", reading: "100", note: "", ...o });
    const ids: Record<string, string> = {};

    it("only the Admin department adds them, and only where electricity is by the meter", async () => {
      for (const who of [finance, agm, md, execution]) {
        await as(who);
        expect(sentence(await actions.addMeterReadingAction(reading())), who).toMatch(NO_PERMISSION);
      }
      await as(otherHod);
      expect(sentence(await actions.addMeterReadingAction(reading()))).toMatch(/Only the Admin department/);
      await as(adminHod);
      expect(sentence(await actions.addMeterReadingAction(reading({ agreementId: agreementB })))).toMatch(/not by the meter/);
      expect(await db.select({ id: admMeterReadings.id }).from(admMeterReadings)).toHaveLength(0);
    });

    it("the first reading is the starting point; the next ones count units; a number that goes down, a second reading for a day, a future day and a day outside the agreement are refused", async () => {
      await as(adminHod);
      ids.first = ok(await actions.addMeterReadingAction(reading({ note: "Meter installed" }))).id;
      ids.second = ok(await actions.addMeterReadingAction(reading({ readOn: "2026-02-10", reading: "112.5" }))).id;
      ids.fourth = ok(await actions.addMeterReadingAction(reading({ readOn: "2026-04-10", reading: "140" }))).id;
      const bad = async (o: Record<string, unknown>, re: RegExp) => expect(sentence(await actions.addMeterReadingAction(reading(o))), JSON.stringify(o)).toMatch(re);
      await bad({ readOn: "2026-03-10", reading: "50" }, /lower than the one on 10 Feb 2026/);
      await bad({ readOn: "2026-03-10", reading: "150" }, /higher than the one on 10 Apr 2026/);
      await bad({ readOn: "2026-02-10", reading: "113" }, /already a reading for this day/);
      await bad({ readOn: "2099-01-01", reading: "999" }, /cannot be dated in the future/);
      await bad({ readOn: "2024-12-31", reading: "1" }, /within the agreement/);
      await bad({ readOn: "", reading: "1" }, /day of the reading/);
      await bad({ reading: "abc", readOn: "2026-03-10" }, /meter reading as a number/);
      await bad({ readOn: "2026-03-10", reading: "120", note: "n".repeat(300) }, /keep the note under/);
      ids.third = ok(await actions.addMeterReadingAction(reading({ readOn: "2026-03-10", reading: "125" }))).id; // fits between its neighbours
      expect(await db.select({ id: admMeterReadings.id }).from(admMeterReadings)).toHaveLength(4);
      expect((await history(agreementA)).filter((d) => d.startsWith("Meter reading of")).at(0)).toBe("Meter reading of Demo Rates Tenant, Rates Shop A on 2026-01-10: 100 (the starting reading).");
      expect((await history(agreementA)).filter((d) => d.startsWith("Meter reading of")).at(1)).toBe("Meter reading of Demo Rates Tenant, Rates Shop A on 2026-02-10: 112.5 (12.5 units since 2026-01-10).");
    });

    it("a wrong reading is corrected with a reason, the old number stays in History, and it must still fit between its neighbours", async () => {
      await as(adminRole);
      const fix = (id: string, reading: string, reason: string) => actions.correctMeterReadingAction({ id, reading, reason });
      expect(sentence(await fix(ids.second, "113", " "))).toMatch(/write why/);
      expect(sentence(await fix(ids.second, "112.5", "Same number"))).toMatch(/same as the reading already saved/);
      expect(sentence(await fix(ids.second, "90", "Looked wrong"))).toMatch(/lower than the one on 10 Jan 2026/);
      expect(sentence(await fix(ids.second, "130", "Looked wrong"))).toMatch(/higher than the one on 10 Mar 2026/);
      expect(sentence(await fix("00000000-0000-4000-8000-000000000000", "113", "Looked wrong"))).toMatch(/could not be found/);
      ok(await fix(ids.second, "115", "Misread the last digit"));
      expect((await db.select().from(admMeterReadings).where(eq(admMeterReadings.id, ids.second)))[0].reading).toBe("115.00");
      const h = (await db.select().from(admHistory).where(and(eq(admHistory.entityId, agreementA), eq(admHistory.action, "meter reading corrected"))))[0];
      expect(h.detail).toBe("Corrected the meter reading of Demo Rates Tenant, Rates Shop A on 2026-02-10 from 112.5 to 115.");
      expect(h.reason).toBe("Misread the last digit");
      await as(finance);
      expect(sentence(await fix(ids.second, "116", "Not allowed"))).toMatch(NO_PERMISSION);
    });
  });

  describe("what the tenant page shows", () => {
    it("the electricity now, every request with where it stands, the readings with their units and cost at the price of the day, and who may ask", async () => {
      const { getTenantDetail } = await import("@/lib/admin-module-data");
      await as(adminRole);
      const d = await getTenantDetail(tenant);
      expect(d.can).toEqual({ manage: true, rates: true });
      const a = d.agreements.find((x) => x.id === agreementA)!;
      expect(a.electricityNow).toBe("₹2,000.00 a month, fixed"); // today (2026-12 or later) is after 1 Jul 2026
      expect(a.terms.map((t) => [t.fromDate, t.mode])).toEqual([["2025-01-01", "METER"], ["2026-07-01", "FIXED"]]);
      expect(a.hasMeter).toBe(true);
      expect(a.requests.map((q) => [q.kind, q.status]).sort()).toEqual([["ELECTRICITY", "APPROVED"], ["RENT", "APPROVED"], ["RENT", "APPROVED"], ["RENT", "CANCELLED"], ["RENT", "REJECTED"]].sort());
      const rejected = a.requests.find((q) => q.status === "REJECTED")!;
      expect(rejected).toMatchObject({ summary: "Rent ₹30,000.00 a month", decisionReason: "Too much for one step", by: "Admin Role Tester", mine: true, waitingFor: null });
      expect(a.requests.find((q) => q.status === "CANCELLED")!.decisionReason).toBe("Decided to wait a month");
      // readings, newest first, each with the units since the one before and the cost at the price in force that day (the meter price was ₹9.50 until 30 Jun 2026)
      expect(a.readings.map((l) => [l.readOn, l.reading, l.units, l.amountPaise])).toEqual([
        ["2026-04-10", "140.00", "15.00", 14_250],
        ["2026-03-10", "125.00", "10.00", 9_500],
        ["2026-02-10", "115.00", "15.00", 14_250],
        ["2026-01-10", "100.00", null, null],
      ]);
      await as(finance);
      expect((await getTenantDetail(tenant)).can).toEqual({ manage: false, rates: false });
      await as(adminHod);
      expect((await getTenantDetail(tenant)).can).toEqual({ manage: true, rates: false });
      await as(level10);
      const other = (await getTenantDetail(tenant)).agreements.find((x) => x.id === agreementA)!.requests.find((q) => q.status === "REJECTED")!;
      expect(other.mine).toBe(false); // asked by the Admin role, not by Level 10
    });

    it("the yearly rise in Settings is offered as a suggestion; the home page counts requests waiting for approval", async () => {
      const { getTenantDetail, getAdminHome } = await import("@/lib/admin-module-data");
      await as(adminRole);
      expect((await getTenantDetail(tenant)).yearlyRisePct).toBeNull();
      await saveAdmSettings(db, { expiryReminderFirstDays: 60, expiryReminderSecondDays: 30, annualEscalationPct: 7.5 });
      expect((await getTenantDetail(tenant)).yearlyRisePct).toBe("7.5");
      await saveAdmSettings(db, { expiryReminderFirstDays: 60, expiryReminderSecondDays: 30, annualEscalationPct: null });
      expect((await getAdminHome()).counts.ratesWaiting).toBe(0);
      const rate = ok(await actions.askRentChangeAction({ agreementId: agreementB, effectiveFrom: "2026-06-01", newRent: "11,000", narration: "Yearly rise" })).id;
      expect((await getAdminHome()).counts.ratesWaiting).toBe(1);
      const waiting = (await getTenantDetail(tenant)).agreements.find((x) => x.id === agreementB)!.requests[0];
      expect(waiting).toMatchObject({ status: "WAITING", waitingFor: "First approval", mine: true, decisionReason: null });
      await approveFirst((await flowOf(rate)).id);
      expect((await getTenantDetail(tenant)).agreements.find((x) => x.id === agreementB)!.requests[0].waitingFor).toBe("Final approval");
      await actions.withdrawRateChangeAction(rate, "Not needed after all");
      expect((await getAdminHome()).counts.ratesWaiting).toBe(0);
    });
  });

  describe("ending an agreement", () => {
    it("is refused while a rent or electricity change waits; afterwards it cuts the rent periods and the electricity terms at that day", async () => {
      const { endAgreementAction } = await import("@/lib/actions/admin-tenants");
      await as(adminRole);
      ok(await actions.setupElectricityAction({ agreementId: agreementC, mode: "FIXED", monthlyAmount: "1,500", unitRate: "", from: "2025-01-01" }));
      const rate = ok(await actions.askRentChangeAction({ agreementId: agreementC, effectiveFrom: "2026-06-01", newRent: "16,000", narration: "Yearly rise" })).id;
      expect(sentence(await endAgreementAction(agreementC, "2026-03-31", "The tenant left early"))).toMatch(/waiting for approval/);
      ok(await actions.withdrawRateChangeAction(rate, "The tenant is leaving"));
      ok(await endAgreementAction(agreementC, "2026-03-31", "The tenant left early"));
      expect((await db.select().from(admElectricityTerms).where(eq(admElectricityTerms.agreementId, agreementC)))[0].toDate).toBe("2026-03-31");
      expect((await periodsOf(db, agreementC))[0].toDate).toBe("2026-03-31");
      // an ended agreement takes no more changes
      expect(sentence(await actions.askRentChangeAction({ agreementId: agreementC, effectiveFrom: "2026-02-01", newRent: "17,000", narration: "Too late" }))).toMatch(/has ended/);
      expect(sentence(await actions.askElectricityChangeAction({ agreementId: agreementC, mode: "METER", monthlyAmount: "", unitRate: "10", effectiveFrom: "2026-02-01", narration: "Too late" }))).toMatch(/has ended/);
    });
  });

  describe("module off", () => {
    it("when Admin is switched off every one of these actions refuses", async () => {
      await setAdmin(false);
      try {
        await as(adminRole);
        for (const r of [
          await actions.askRentChangeAction(rentAsk({ effectiveFrom: "2027-01-01", newRent: "99,999" })),
          await actions.setupElectricityAction({ agreementId: agreementB, mode: "FIXED", monthlyAmount: "1", unitRate: "", from: "2025-01-01" }),
          await actions.addMeterReadingAction({ agreementId: agreementA, readOn: "2026-05-10", reading: "150", note: "" }),
          await actions.correctMeterReadingAction({ id: "00000000-0000-4000-8000-000000000000", reading: "1", reason: "Switched off" }),
        ])
          expect(r.ok).toBe(false);
        expect(await db.select({ id: admMeterReadings.id }).from(admMeterReadings).where(eq(admMeterReadings.readOn, "2026-05-10"))).toHaveLength(0);
      } finally {
        await setAdmin(true);
      }
    });
  });
});
