/**
 * Maintenance (Module 9), AMC contracts, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_amcs npx vitest run --project db tests/maintenance-amcs.db.test.ts
 *
 * - a contract: a vendor from the vendor list, the period, how often it visits, many machines (its departments follow from them), the
 *   amount if known, the contract file; changed or cancelled with History; never deleted;
 * - visits, each with what was done and the report;
 * - reminders: from 09:00 India time, once a day, to the heads of the covered departments and Purchase / Store / Maintenance;
 * - who may do what (maintenance.amc), what the others see (no amount, notes or files), who opens the files, the module switch.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getMntSettings } from "@/db/maintenance-common";
import { createEquipment } from "@/db/maintenance-equipment-writer";
import { sendMaintenanceReminders } from "@/db/maintenance-jobs";
import { saveDeptPeople, ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, inDepartment, person, setMaintenance, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const today = todayInIndia();
const atIst = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`);
const NO_PERMISSION = /^You don't have permission/;
const FORBIDDEN = { digest: "NEXT_HTTP_ERROR_FALLBACK;403" };
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };
const NIL = "00000000-0000-4000-8000-000000000000";

let hodEnv = "";
let asstEnv = "";
let hodPpf = "";
let exec = "";
let purchase = "";
let psmMember = "";
let admin = "";
let support = "";
let agm = "";
let vendor = "";
let vendor2 = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};

const FORM: Parameters<typeof createEquipment>[2] = { equipmentId: "", name: "Demo machine", deptCode: "ENV", makeModel: "", serialNo: "", location: "", purchaseDate: null, facilityId: null, notes: "", photoFileId: null, needsCalibration: false, intervalMonths: null };
const make = async (equipmentId: string, extra: Partial<typeof FORM> = {}) => (await createEquipment(db, purchase, { ...FORM, equipmentId, ...extra })).id;
const crmFile = async (name: string, kind: "CRM" | "PO" = "CRM") => (await db.insert(s.files).values({ kind, blobPath: `local/${kind.toLowerCase()}/${name}`, fileName: name, size: 10, mime: "application/pdf" }).returning({ id: s.files.id }))[0].id;
const amcRow = async (id: string) => (await db.select().from(s.mntAmcs).where(eq(s.mntAmcs.id, id)))[0];
const covered = async (id: string) => (await db.select({ e: s.mntAmcMachines.equipmentId }).from(s.mntAmcMachines).where(eq(s.mntAmcMachines.amcId, id))).map((r) => r.e).sort();
const historyOf = (id: string) => db.select().from(s.mntHistory).where(and(eq(s.mntHistory.entityKind, "amc"), eq(s.mntHistory.entityId, id))).orderBy(s.mntHistory.id);
const bell = (key: string) => db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, key));
const CONTRACT = { contractNo: "DEMO-AMC-1", startsOn: addDays(today, -100), endsOn: addDays(today, 265), frequency: "QUARTERLY", location: "Demo hall", amount: "", notes: "", fileId: null as string | null };
const save = async (extra: Record<string, unknown>) => {
  const { saveAmcAction } = await import("@/lib/actions/maintenance-amc");
  return saveAmcAction({ ...CONTRACT, vendorId: vendor, ...extra });
};
const added = async (extra: Record<string, unknown>) => {
  const r = await save(extra);
  if (!r.ok) throw new Error(r.message);
  return r.data.id;
};

describe.skipIf(skip)("Maintenance: AMC contracts (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    hodEnv = await person(db, "Hari HOD-Env");
    asstEnv = await person(db, "Anita Asst-Env");
    hodPpf = await person(db, "Hema HOD-Ppf");
    exec = await person(db, "Esha Exec-Env");
    purchase = await person(db, "Pooja Purchase");
    psmMember = await person(db, "Pramod Psm-Member");
    admin = await person(db, "Alok Admin");
    support = await person(db, "Sunil Support");
    agm = await person(db, "Asha Agm");
    await giveLevel(db, hodEnv, 4);
    await giveLevel(db, asstEnv, 5);
    await giveLevel(db, hodPpf, 4);
    await giveLevel(db, exec, 6);
    await giveLevel(db, purchase, 9);
    await giveLevel(db, psmMember, 9);
    await giveLevel(db, admin, 10);
    await giveLevel(db, support, 1);
    await giveLevel(db, agm, 12);
    await inDepartment(db, hodEnv, "ENV");
    await inDepartment(db, asstEnv, "ENV");
    await inDepartment(db, exec, "ENV");
    await inDepartment(db, hodPpf, "PPF");
    await inDepartment(db, psmMember, "PSM");
    await saveDeptPeople(db, "ENV", { head: hodEnv, assistants: [asstEnv] });
    await saveDeptPeople(db, "PPF", { head: hodPpf, assistants: [] });
    await saveDeptPeople(db, "PSM", { head: purchase, assistants: [] });
    vendor = (await db.insert(s.vendors).values({ name: "Demo Service Co", phone: "0000000000", email: "service@vendor.example" }).returning({ id: s.vendors.id }))[0].id;
    vendor2 = (await db.insert(s.vendors).values({ name: "Demo Second Service" }).returning({ id: s.vendors.id }))[0].id;
    await setMaintenance(db, true);
    await getMntSettings(db);
    await db.update(s.mntSettings).set({ amcLeadDays: 30 }).where(eq(s.mntSettings.id, 1));
  }, 240_000);
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  describe("a contract", () => {
    it("is added with its vendor, period, visits, location, amount, file and machines; History says who", async () => {
      const m1 = await make("AMC-M1");
      const m2 = await make("AMC-M2");
      const m3 = await make("AMC-M3", { deptCode: "PPF" });
      const file = await crmFile("amc-1.pdf");
      await as(purchase);
      const id = await added({ amount: "1,20,000.50", fileId: file, notes: "Covers parts and labour", equipmentIds: [m1, m2, m3] });
      expect(await amcRow(id)).toMatchObject({ contractNo: "DEMO-AMC-1", vendorId: vendor, startsOn: CONTRACT.startsOn, endsOn: CONTRACT.endsOn, frequency: "QUARTERLY", location: "Demo hall", amount: "120000.50", fileId: file, notes: "Covers parts and labour", status: "ACTIVE", createdBy: purchase });
      expect(await covered(id)).toEqual([m1, m2, m3].sort());
      expect((await historyOf(id)).map((h) => [h.action, h.byName])).toEqual([["added", "Pooja Purchase"]]);
      expect((await historyOf(id))[0].detail).toMatch(/Added the AMC with Demo Service Co.*3 machines/);
    });

    it("the amount is optional, and may be typed with a rupee sign, commas and decimals", async () => {
      const m = await make("AMC-AMT");
      await as(purchase);
      const none = await added({ equipmentIds: [m], amount: "" });
      expect((await amcRow(none)).amount).toBeNull();
      const withSign = await added({ equipmentIds: [m], amount: "₹ 1200" });
      expect((await amcRow(withSign)).amount).toBe("1200.00");
      for (const bad of ["twelve", "12.345", "-5", "1e5", "12 000 000 000 000"]) expect(await save({ equipmentIds: [m], amount: bad }), bad).toMatchObject({ ok: false, message: expect.stringMatching(/amount as a number/) });
    });

    it("covers several machines of several departments, and a machine may be in more than one contract; the departments follow from the machines", async () => {
      const { getAmcDetail, getAmcList } = await import("@/lib/maintenance-data");
      const e = await make("AMC-DEPT-E");
      const p = await make("AMC-DEPT-P", { deptCode: "PPF" });
      await as(purchase);
      const a = await added({ equipmentIds: [e, p] });
      const b = await added({ equipmentIds: [e], vendorId: vendor2, contractNo: "DEMO-AMC-2" });
      expect(await covered(a)).toHaveLength(2);
      expect(await covered(b)).toEqual([e]);
      const d = await getAmcDetail(a);
      expect(d.machines.map((m) => m.equipmentId)).toEqual(["AMC-DEPT-E", "AMC-DEPT-P"]);
      expect(d.machines.map((m) => m.deptCode).sort()).toEqual(["ENV", "PPF"]);
      const list = await getAmcList();
      expect(list.rows.find((r) => r.id === a)).toMatchObject({ machines: 2, deptCodes: ["ENV", "PPF"], vendorName: "Demo Service Co" });
      expect(list.rows.find((r) => r.id === b)!.deptCodes).toEqual(["ENV"]);
      // What the list's Vendor, Place and Machine filters offer and match on (MOM: frequency by place, machine and department).
      expect(list.rows.find((r) => r.id === a)).toMatchObject({ vendorId: vendor, places: expect.arrayContaining(["Demo hall"]) });
      expect([...list.rows.find((r) => r.id === a)!.machineIds].sort()).toEqual([e, p].sort());
      expect(list.vendors.map((v) => v.id)).toEqual(expect.arrayContaining([vendor, vendor2]));
      expect(list.machines.map((m) => m.id)).toEqual(expect.arrayContaining([e, p]));
      expect(list.machines.find((m) => m.id === e)!.label).toBe("AMC-DEPT-E Demo machine");
      expect(list.places).toContain("Demo hall");
      const { keepAmc, NO_AMC_FILTER } = await import("@/lib/maintenance/amc-filter");
      const names = (f: Partial<typeof NO_AMC_FILTER>) => list.rows.filter((r) => keepAmc(r, { ...NO_AMC_FILTER, ...f })).map((r) => r.id);
      expect(names({ machine: p })).toEqual([a]);
      expect(names({ vendor: vendor2 })).toContain(b);
      expect(names({ vendor: vendor2 })).not.toContain(a);
      expect(names({ dept: "PPF", frequency: "QUARTERLY" })).toContain(a);
    });

    it("changing it adds and takes off machines, changes the vendor and dates, and History says what changed", async () => {
      const m1 = await make("AMC-CHG-1");
      const m2 = await make("AMC-CHG-2");
      const m3 = await make("AMC-CHG-3");
      await as(purchase);
      const id = await added({ equipmentIds: [m1, m2] });
      expect((await save({ id, equipmentIds: [m2, m3], vendorId: vendor2, endsOn: addDays(today, 400), location: "Demo bay" })).ok).toBe(true);
      expect(await amcRow(id)).toMatchObject({ vendorId: vendor2, endsOn: addDays(today, 400), location: "Demo bay" });
      expect(await covered(id)).toEqual([m2, m3].sort());
      const last = (await historyOf(id)).at(-1)!;
      expect(last.action).toBe("changed");
      expect(last.detail).toMatch(/Changed the AMC with Demo Second Service.*1 added, 1 taken off/);
      expect(await save({ id: NIL, equipmentIds: [m1] })).toMatchObject({ ok: false, message: expect.stringMatching(/contract could not be found/) });
    });

    it("a retired machine cannot be added; one already on a contract can stay or be taken off", async () => {
      const live = await make("AMC-RET-L");
      const old = await make("AMC-RET-O");
      await as(purchase);
      const id = await added({ equipmentIds: [live, old] });
      await db.update(s.mntEquipment).set({ status: "RETIRED" }).where(eq(s.mntEquipment.id, old));
      expect((await save({ id, equipmentIds: [live, old], location: "Changed while one is retired" })).ok).toBe(true);
      expect(await save({ equipmentIds: [live, old] })).toMatchObject({ ok: false, message: expect.stringMatching(/AMC-RET-O is retired/) });
      expect((await save({ id, equipmentIds: [live] })).ok).toBe(true);
      expect(await covered(id)).toEqual([live]);
      expect(await save({ id, equipmentIds: [live, old] })).toMatchObject({ ok: false, message: expect.stringMatching(/AMC-RET-O is retired/) });
    });

    it("checks what was typed, in plain words", async () => {
      const m = await make("AMC-CHECK");
      await as(purchase);
      const bad = async (extra: Record<string, unknown>, re: RegExp) => expect(await save({ equipmentIds: [m], ...extra }), JSON.stringify(extra)).toMatchObject({ ok: false, message: expect.stringMatching(re) });
      await bad({ vendorId: NIL }, /vendor could not be found/);
      await bad({ startsOn: "2026-02-30" }, /start and end dates/);
      await bad({ endsOn: "soon" }, /start and end dates/);
      await bad({ startsOn: "2027-01-02", endsOn: "2027-01-01" }, /cannot end before it starts/);
      await bad({ equipmentIds: [] }, /at least one machine/);
      await bad({ equipmentIds: [NIL] }, /machines? could not be found/);
      await bad({ contractNo: "n".repeat(41) }, /under 40 characters/);
      await bad({ location: "l".repeat(201) }, /under 200 characters/);
      await bad({ notes: "x".repeat(2001) }, /under 2,000 characters/);
      await bad({ frequency: "DAILY" }, /./);
      await bad({ fileId: await crmFile("po-as-contract.pdf", "PO") }, /contract file could not be found/);
      await bad({ fileId: NIL }, /contract file could not be found/);
      expect(await db.select().from(s.mntAmcMachines).where(eq(s.mntAmcMachines.equipmentId, m))).toHaveLength(0);
    });

    it("is cancelled with a reason, stays in the list with its visits, and can then be neither changed nor given visits; nothing is deleted", async () => {
      const { cancelAmcAction, addAmcVisitAction } = await import("@/lib/actions/maintenance-amc");
      const { getAmcDetail } = await import("@/lib/maintenance-data");
      const m = await make("AMC-CAN");
      await as(purchase);
      const id = await added({ equipmentIds: [m] });
      await addAmcVisitAction(id, { visitedOn: addDays(today, -5), done: "Greased and checked", reportFileId: null });
      expect(await cancelAmcAction(id, "no")).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect((await cancelAmcAction(id, "The vendor stopped the service")).ok).toBe(true);
      expect(await amcRow(id)).toMatchObject({ status: "CANCELLED", cancelReason: "The vendor stopped the service" });
      expect((await historyOf(id)).at(-1)).toMatchObject({ action: "cancelled", reason: "The vendor stopped the service", byName: "Pooja Purchase" });
      expect(await cancelAmcAction(id, "Cancelled twice by mistake")).toMatchObject({ ok: false, message: expect.stringMatching(/already cancelled/) });
      expect(await save({ id, equipmentIds: [m] })).toMatchObject({ ok: false, message: expect.stringMatching(/cancelled contract cannot be changed/) });
      expect(await addAmcVisitAction(id, { visitedOn: addDays(today, -1), done: "A visit after the end", reportFileId: null })).toMatchObject({ ok: false, message: expect.stringMatching(/cancelled contract cannot have new visits/) });
      const d = await getAmcDetail(id);
      expect(d.st).toMatchObject({ state: "CANCELLED" });
      expect(d.visits).toHaveLength(1);
      expect(await covered(id)).toEqual([m]);
      expect(await cancelAmcAction(NIL, "A contract that is not there")).toMatchObject({ ok: false, message: expect.stringMatching(/could not be found/) });
    });
  });

  describe("visits", () => {
    it("a visit has its date, what was done and the report; the list is newest first; the date must be inside the contract and not in the future", async () => {
      const { addAmcVisitAction } = await import("@/lib/actions/maintenance-amc");
      const { getAmcDetail } = await import("@/lib/maintenance-data");
      const m = await make("VIS-1");
      const report = await crmFile("visit-1.pdf");
      await as(purchase);
      const id = await added({ equipmentIds: [m] });
      expect((await addAmcVisitAction(id, { visitedOn: addDays(today, -60), done: "Quarterly service done", reportFileId: report })).ok).toBe(true);
      expect((await addAmcVisitAction(id, { visitedOn: addDays(today, -2), done: "Checked the drives", reportFileId: null })).ok).toBe(true);
      const d = await getAmcDetail(id);
      expect(d.visits.map((v) => v.visitedOn)).toEqual([addDays(today, -2), addDays(today, -60)]);
      expect(d.visits[1]).toMatchObject({ done: "Quarterly service done", by: "Pooja Purchase", report: { id: report, name: "visit-1.pdf" } });
      expect(d.visits[0].report).toBeNull();
      expect((await historyOf(id)).map((h) => h.action)).toEqual(["added", "visit", "visit"]);
      const bad = async (v: object, re: RegExp) => expect(await addAmcVisitAction(id, { visitedOn: addDays(today, -1), done: "Something was done", reportFileId: null, ...v }), JSON.stringify(v)).toMatchObject({ ok: false, message: expect.stringMatching(re) });
      await bad({ visitedOn: addDays(today, 1) }, /cannot be in the future/);
      await bad({ visitedOn: addDays(CONTRACT.startsOn, -1) }, /outside the contract period/);
      await bad({ visitedOn: "soon" }, /date of the visit/);
      await bad({ done: "ok" }, /at least 5 letters/);
      await bad({ done: "x".repeat(2001) }, /under 2,000 characters/);
      await bad({ reportFileId: await crmFile("po-report.pdf", "PO") }, /report file could not be found/);
      expect((await getAmcDetail(id)).visits).toHaveLength(2);
    });
  });

  describe("ending-soon reminders", () => {
    let soon = "";
    let later = "";
    let ended = "";
    let cancelled = "";
    beforeAll(async () => {
      const e = await make("REM-E");
      const p = await make("REM-P", { deptCode: "PPF" });
      await as(purchase);
      soon = await added({ equipmentIds: [e, p], endsOn: addDays(today, 10), contractNo: "REM-SOON" });
      later = await added({ equipmentIds: [e], endsOn: addDays(today, 90), contractNo: "REM-LATER" });
      ended = await added({ equipmentIds: [e], startsOn: addDays(today, -400), endsOn: addDays(today, -1), contractNo: "REM-ENDED" });
      cancelled = await added({ equipmentIds: [e], endsOn: addDays(today, 5), contractNo: "REM-CANCELLED" });
      const { cancelAmcAction } = await import("@/lib/actions/maintenance-amc");
      await cancelAmcAction(cancelled, "The contract was not signed");
    });

    it("sends nothing before 09:00 India time", async () => {
      expect((await sendMaintenanceReminders(db, atIst(today, "08:59"))).amc).toBe(0);
      expect(await bell(`maintenance:amc:${soon}:${today}`)).toHaveLength(0);
    });

    it("from 09:00 the heads of every covered department and Purchase / Store / Maintenance hear about a contract ending soon, and nobody else", async () => {
      const r = await sendMaintenanceReminders(db, atIst(today, "09:00"));
      expect(r.amc).toBeGreaterThanOrEqual(5);
      const heard = (await bell(`maintenance:amc:${soon}:${today}`)).map((n) => n.userId).sort();
      expect(heard).toEqual([hodEnv, asstEnv, hodPpf, purchase, psmMember].sort());
      const [n] = await bell(`maintenance:amc:${soon}:${today}`);
      expect(n).toMatchObject({ link: `/maintenance/amcs/${soon}`, kind: "maintenance" });
      expect(n.title).toMatch(/^AMC with Demo Service Co ends on \d{1,2} \w{3} \d{4}$/);
      for (const id of [later, ended, cancelled]) expect(await bell(`maintenance:amc:${id}:${today}`), id).toHaveLength(0);
    });

    it("once a day: not again at 09:15 or in the evening, but again the next day", async () => {
      expect((await sendMaintenanceReminders(db, atIst(today, "09:15"))).amc).toBe(0);
      expect((await sendMaintenanceReminders(db, atIst(today, "18:00"))).amc).toBe(0);
      const next = await sendMaintenanceReminders(db, atIst(addDays(today, 1), "09:00"));
      expect(next.amc).toBeGreaterThanOrEqual(5);
      expect(await bell(`maintenance:amc:${soon}:${addDays(today, 1)}`)).toHaveLength(5);
    });

    it("the days before the end that count come from Settings", async () => {
      await db.update(s.mntSettings).set({ amcLeadDays: 100 }).where(eq(s.mntSettings.id, 1));
      try {
        const day = addDays(today, 2);
        await sendMaintenanceReminders(db, atIst(day, "09:00"));
        expect((await bell(`maintenance:amc:${later}:${day}`)).length).toBeGreaterThan(0);
        expect(await bell(`maintenance:amc:${ended}:${day}`)).toHaveLength(0);
      } finally {
        await db.update(s.mntSettings).set({ amcLeadDays: 30 }).where(eq(s.mntSettings.id, 1));
      }
    });
  });

  describe("who may do what, and what each person sees", () => {
    it("only Purchase and Admin (maintenance.amc) add, change, cancel or record a visit; nobody else, signed out or with Maintenance off", async () => {
      const { cancelAmcAction, addAmcVisitAction } = await import("@/lib/actions/maintenance-amc");
      const m = await make("PERM-1");
      await as(purchase);
      const id = await added({ equipmentIds: [m] });
      for (const who of [hodEnv, asstEnv, hodPpf, exec, support, agm]) {
        await as(who);
        const refused = { ok: false, message: expect.stringMatching(NO_PERMISSION) };
        expect(await save({ equipmentIds: [m] }), who).toMatchObject(refused);
        expect(await save({ id, equipmentIds: [m] }), who).toMatchObject(refused);
        expect(await cancelAmcAction(id, "Not allowed at all"), who).toMatchObject(refused);
        expect(await addAmcVisitAction(id, { visitedOn: addDays(today, -1), done: "Not allowed at all", reportFileId: null }), who).toMatchObject(refused);
      }
      await as(admin);
      expect((await save({ id, equipmentIds: [m], location: "Changed by Admin" })).ok).toBe(true);
      await as(null);
      expect((await save({ equipmentIds: [m] })).ok).toBe(false);
      await as(purchase);
      await setMaintenance(db, false);
      try {
        expect(await save({ equipmentIds: [m] })).toMatchObject({ ok: false });
        expect(await cancelAmcAction(id, "Maintenance is switched off")).toMatchObject({ ok: false });
      } finally {
        await setMaintenance(db, true);
      }
      expect((await amcRow(id)).status).toBe("ACTIVE");
    });

    it("the contract page lists the same vendor's other contracts (the rate history), newest first; the amount only for those who may change AMCs", async () => {
      const { getAmcDetail } = await import("@/lib/maintenance-data");
      const [v] = await db.insert(s.vendors).values({ name: "Demo History Vendor" }).returning({ id: s.vendors.id });
      const m = await make("HIST-1");
      await as(purchase);
      const old = await added({ vendorId: v.id, equipmentIds: [m], contractNo: "HIST-OLD", startsOn: addDays(today, -800), endsOn: addDays(today, -435), amount: "40000" });
      const now = await added({ vendorId: v.id, equipmentIds: [m], contractNo: "HIST-NOW", startsOn: addDays(today, -60), endsOn: addDays(today, 305), amount: "46000" });
      const elsewhere = await added({ vendorId: vendor2, equipmentIds: [m], contractNo: "HIST-OTHER-VENDOR" });
      const d = await getAmcDetail(now);
      expect(d.vendorContracts.map((c) => [c.id, c.contractNo, c.amount, c.machines, c.st.state])).toEqual([[old, "HIST-OLD", "40000.00", 1, "ENDED"]]);
      const first = await getAmcDetail(old);
      expect(first.vendorContracts.map((c) => c.id)).toEqual([now]); // the contract itself is not listed, and another vendor's is not
      expect(first.vendorContracts.map((c) => c.id)).not.toContain(elsewhere);
      await as(hodEnv);
      expect((await getAmcDetail(now)).vendorContracts.map((c) => [c.contractNo, c.amount])).toEqual([["HIST-OLD", null]]);
    });

    it("everyone who may see Maintenance sees which machines a contract covers and when it ends; the amount, notes and files are only for those who may change AMCs", async () => {
      const { getAmcList, getAmcDetail } = await import("@/lib/maintenance-data");
      const { addAmcVisitAction } = await import("@/lib/actions/maintenance-amc");
      const m = await make("SEE-1");
      const file = await crmFile("see-contract.pdf");
      const report = await crmFile("see-report.pdf");
      await as(purchase);
      const id = await added({ equipmentIds: [m], amount: "50000", notes: "Private terms", fileId: file, contractNo: "SEE-CONTRACT" });
      await addAmcVisitAction(id, { visitedOn: addDays(today, -3), done: "Serviced the unit", reportFileId: report });
      for (const who of [purchase, admin]) {
        await as(who);
        const list = await getAmcList();
        expect(list.rows.find((r) => r.id === id)!.amount, who).toBe("50000.00");
        expect(list.can.manage).toBe(true);
        const d = await getAmcDetail(id);
        expect(d.amc).toMatchObject({ amount: "50000.00", notes: "Private terms", contract: { id: file, name: "see-contract.pdf" }, vendorPhone: "0000000000", vendorEmail: "service@vendor.example" });
        expect(d.visits[0].report).toMatchObject({ id: report });
        expect(d.can.manage).toBe(true);
      }
      for (const who of [hodEnv, asstEnv, exec, agm]) {
        await as(who);
        const list = await getAmcList();
        expect(list.rows.find((r) => r.id === id)!.amount, who).toBeNull();
        expect(list.can.manage).toBe(false);
        const d = await getAmcDetail(id);
        expect(d.amc, who).toMatchObject({ amount: null, notes: null, contract: null, contractNo: "SEE-CONTRACT", vendorName: "Demo Service Co" });
        expect(d.visits[0], who).toMatchObject({ done: "Serviced the unit", report: null });
        expect(d.machines.map((x) => x.equipmentId)).toEqual(["SEE-1"]);
        expect(d.can.manage).toBe(false);
        const text = JSON.stringify(d);
        for (const secret of ["50000", "Private terms", file, report]) expect(text.includes(secret), `${who} must not get ${secret}`).toBe(false);
      }
      await as(support);
      await expect(getAmcList()).rejects.toMatchObject(FORBIDDEN);
      await expect(getAmcDetail(id)).rejects.toMatchObject(FORBIDDEN);
      await as(purchase);
      await expect(getAmcDetail(NIL)).rejects.toMatchObject(NOT_FOUND);
      await expect(getAmcDetail("nonsense")).rejects.toMatchObject(NOT_FOUND);
    });

    it("the contract form and the page of a cancelled contract are for those who may change AMCs; every page refuses while Maintenance is off", async () => {
      const { getAmcForm, getAmcList, getAmcDetail } = await import("@/lib/maintenance-data");
      const { cancelAmcAction } = await import("@/lib/actions/maintenance-amc");
      const retired = await make("FORM-RET");
      const live = await make("FORM-LIVE");
      await as(purchase);
      const id = await added({ equipmentIds: [live, retired] });
      await db.update(s.mntEquipment).set({ status: "RETIRED" }).where(eq(s.mntEquipment.id, retired));
      const empty = await getAmcForm();
      expect(empty.amc).toBeNull();
      expect(empty.vendors.map((v) => v.name)).toEqual(expect.arrayContaining(["Demo Service Co", "Demo Second Service"]));
      expect(empty.machines.map((m) => m.id)).toContain(live);
      expect(empty.machines.map((m) => m.id)).not.toContain(retired); // a retired machine cannot be chosen
      const editing = await getAmcForm(id);
      expect(editing.amc).toMatchObject({ id, vendorId: vendor, machineIds: expect.arrayContaining([live, retired]) });
      expect(editing.machines.map((m) => m.id)).toContain(retired); // one already on the contract stays so it can be taken off
      for (const who of [hodEnv, exec, agm, support]) {
        await as(who);
        await expect(getAmcForm(), who).rejects.toMatchObject(FORBIDDEN);
      }
      await as(purchase);
      await cancelAmcAction(id, "No longer needed at all");
      await expect(getAmcForm(id)).rejects.toMatchObject(NOT_FOUND);
      await setMaintenance(db, false);
      try {
        for (const who of [purchase, admin, hodEnv]) {
          await as(who);
          await expect(getAmcList(), who).rejects.toMatchObject(FORBIDDEN);
          await expect(getAmcDetail(id), who).rejects.toMatchObject(FORBIDDEN);
          await expect(getAmcForm(), who).rejects.toMatchObject(FORBIDDEN);
        }
      } finally {
        await setMaintenance(db, true);
      }
    });

    it("the contract file and a visit report open only for those who may change AMCs; a machine's page lists the contracts that cover it", async () => {
      const { addAmcVisitAction } = await import("@/lib/actions/maintenance-amc");
      const { getEquipmentDetail } = await import("@/lib/maintenance-data");
      const m = await make("FILE-1");
      const file = await crmFile("file-contract.pdf");
      const report = await crmFile("file-report.pdf");
      await as(purchase);
      const id = await added({ equipmentIds: [m], fileId: file, endsOn: addDays(today, 12) });
      await addAmcVisitAction(id, { visitedOn: addDays(today, -1), done: "Serviced the machine", reportFileId: report });
      const opens = async (who: string, fileId: string) => mayOpenFile(db, await userFor(db, who), { id: fileId, kind: "CRM" });
      for (const f of [file, report]) {
        expect(await opens(purchase, f)).toBe(true);
        expect(await opens(admin, f)).toBe(true);
        for (const who of [hodEnv, asstEnv, exec, agm, support]) expect(await opens(who, f), who).toBe(false);
      }
      await setMaintenance(db, false);
      try {
        expect(await opens(purchase, file)).toBe(false);
      } finally {
        await setMaintenance(db, true);
      }
      await as(hodEnv);
      const d = await getEquipmentDetail(m);
      expect(d.amcs).toHaveLength(1);
      expect(d.amcs[0]).toMatchObject({ id, vendorName: "Demo Service Co", st: { state: "ENDING_SOON" } });
    });

    it("the list puts contracts ending soon first, then the active ones, then the ended and cancelled ones, with the counts", async () => {
      const { getAmcList } = await import("@/lib/maintenance-data");
      await as(hodEnv);
      const list = await getAmcList();
      const order = list.rows.map((r) => r.st.state);
      const rank = { ENDING_SOON: 0, ACTIVE: 1, NOT_STARTED: 2, ENDED: 3, CANCELLED: 4 } as const;
      expect(order).toEqual([...order].sort((a, b) => rank[a] - rank[b]));
      expect(list.counts.endingSoon).toBe(list.rows.filter((r) => r.st.state === "ENDING_SOON").length);
      expect(list.counts.ended).toBeGreaterThanOrEqual(1);
      expect(list.counts.cancelled).toBeGreaterThanOrEqual(1);
      expect(list.leadDays).toBe(30);
    });
  });
});
