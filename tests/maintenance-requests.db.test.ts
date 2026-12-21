/**
 * Maintenance (Module 9), requests, downtime and preventive tasks, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_requests npx vitest run --project db tests/maintenance-requests.db.test.ts
 *
 * - raising: only the head and assistant managers of the machine's own department (and Admin); Purchase / Store / Maintenance and the
 *   department hear about it; the number, History, the downtime a "machine down" request opens;
 * - working: assign, write the action down, mark done (fixed time, downtime closed, machine back), cancel with a reason (the raiser too);
 * - downtime: planned or from now, no overlap, the machine's status follows, the Planning board is not touched;
 * - preventive tasks: a request when due (once), the next date from the day it was done, a reminder before it;
 * - the screens' loaders, and the module switch on every page and action.
 */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { syncStatuses } from "@/db/maintenance-calibration-writer";
import { getMntSettings } from "@/db/maintenance-common";
import { createEquipment } from "@/db/maintenance-equipment-writer";
import { sendMaintenanceReminders } from "@/db/maintenance-jobs";
import { completeRequest, createDuePreventiveRequests, endDowntime, raiseRequest, startDowntime } from "@/db/maintenance-request-writer";
import { saveDeptPeople, ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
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
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const ahead = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const NO_PERMISSION = /^You don't have permission/;
const OWN_DEPTS = /^You can only do this in your own departments/;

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
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};

const FORM: Parameters<typeof createEquipment>[2] = { equipmentId: "", name: "Demo machine", deptCode: "ENV", makeModel: "", serialNo: "", location: "", purchaseDate: null, facilityId: null, notes: "", photoFileId: null, needsCalibration: false, intervalMonths: null };
const make = async (equipmentId: string, extra: Partial<typeof FORM> = {}) => (await createEquipment(db, purchase, { ...FORM, equipmentId, ...extra })).id;
const machine = async (id: string) => (await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.id, id)))[0];
const request = async (id: string) => (await db.select().from(s.mntRequests).where(eq(s.mntRequests.id, id)))[0];
const downtimeOf = (machineId: string) => db.select().from(s.mntDowntime).where(eq(s.mntDowntime.equipmentId, machineId)).orderBy(s.mntDowntime.startsAt);
const historyOf = async (kind: "request" | "equipment", id: string) => (await db.select().from(s.mntHistory).where(and(eq(s.mntHistory.entityKind, kind), eq(s.mntHistory.entityId, id))).orderBy(s.mntHistory.id)).filter((h) => h.action !== "status");
const bell = (key: string) => db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, key));
const RAISE = { kind: "BREAKDOWN", problem: "The spindle makes a grinding noise", urgency: "NORMAL", noticedAt: null, machineDown: false };
const raise = async (equipmentId: string, extra: object = {}) => {
  const { raiseRequestAction } = await import("@/lib/actions/maintenance-request");
  return raiseRequestAction({ equipmentId, ...RAISE, ...extra });
};
const raised = async (who: string, equipmentId: string, extra: object = {}) => {
  await as(who);
  const r = await raise(equipmentId, extra);
  if (!r.ok) throw new Error(r.message);
  return r.data;
};

describe.skipIf(skip)("Maintenance: requests, downtime and preventive tasks (database)", () => {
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
    const [v] = await db.insert(s.vendors).values({ name: "Demo Repair Works" }).returning({ id: s.vendors.id });
    vendor = v.id;
    await setMaintenance(db, true);
    await getMntSettings(db);
    await db.update(s.mntSettings).set({ requestPrefix: "MR", pmLeadDays: 7 }).where(eq(s.mntSettings.id, 1));
  }, 240_000);
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  describe("raising a request", () => {
    it("the department head raises one for a machine of their department: numbered, in History, and the people hear about it", async () => {
      const m = await make("RQ-1");
      const r = await raised(hodEnv, m);
      expect(r.requestNo).toMatch(/^MR-\d{4}$/);
      const row = await request(r.id);
      expect(row).toMatchObject({ equipmentId: m, deptCode: "ENV", kind: "BREAKDOWN", urgency: "NORMAL", status: "OPEN", raisedBy: hodEnv, raisedByName: "Hari HOD-Env", machineDown: false, problem: "The spindle makes a grinding noise" });
      expect((await historyOf("request", r.id)).map((h) => [h.action, h.byName])).toEqual([["raised", "Hari HOD-Env"]]);
      // The assistant managers of the department and Purchase / Store / Maintenance, not the person who raised it, and nobody else.
      const heard = (await bell(`maintenance:raised:${r.id}`)).map((n) => n.userId).sort();
      expect(heard).toEqual([asstEnv, purchase, psmMember].sort());
      expect(await bell(`maintenance:raised:${r.id}`)).toEqual(expect.arrayContaining([expect.objectContaining({ link: `/maintenance/requests/${r.id}`, kind: "maintenance" })]));
      expect((await machine(m)).status).toBe("IN_SERVICE"); // the machine is still usable
    });

    it("numbers run on one after another, with the prefix from Settings", async () => {
      const m = await make("RQ-NUM");
      const a = await raised(asstEnv, m);
      await db.update(s.mntSettings).set({ requestPrefix: "MX" }).where(eq(s.mntSettings.id, 1));
      const b = await raised(asstEnv, m);
      await db.update(s.mntSettings).set({ requestPrefix: "MR" }).where(eq(s.mntSettings.id, 1));
      expect(Number(b.requestNo.split("-")[1])).toBe(Number(a.requestNo.split("-")[1]) + 1);
      expect(b.requestNo.startsWith("MX-")).toBe(true);
    });

    it("a request that stops the machine opens its downtime at the moment it was noticed, and the machine is Under maintenance", async () => {
      const m = await make("RQ-DOWN");
      const noticed = ago(3);
      const r = await raised(hodEnv, m, { machineDown: true, noticedAt: noticed, urgency: "URGENT" });
      expect((await machine(m)).status).toBe("UNDER_MAINTENANCE");
      const [d] = await downtimeOf(m);
      expect(d).toMatchObject({ requestId: r.id, endsAt: null, createdByName: "Hari HOD-Env" });
      expect(d.startsAt.toISOString()).toBe(noticed);
      expect(d.reason).toMatch(new RegExp(`^${r.requestNo}: The spindle`));
      expect((await request(r.id)).urgency).toBe("URGENT");
      expect((await bell(`maintenance:raised:${r.id}`))[0].title).toMatch(/^Urgent: Maintenance request MR-\d{4}: RQ-DOWN/);
    });

    it("only the head and assistant managers of the machine's own department (and Admin); not another department, Purchase, the Execution team, support or the AGM", async () => {
      const env = await make("RQ-PERM-ENV");
      const ppf = await make("RQ-PERM-PPF", { deptCode: "PPF" });
      for (const who of [hodEnv, asstEnv, admin]) {
        await as(who);
        expect((await raise(env)).ok, who).toBe(true);
      }
      await as(admin);
      expect((await raise(ppf)).ok).toBe(true); // Admin: any department
      await as(hodEnv);
      expect(await raise(ppf)).toMatchObject({ ok: false, message: expect.stringMatching(OWN_DEPTS) });
      await as(asstEnv);
      expect(await raise(ppf)).toMatchObject({ ok: false, message: expect.stringMatching(OWN_DEPTS) });
      await as(hodPpf);
      expect(await raise(env)).toMatchObject({ ok: false, message: expect.stringMatching(OWN_DEPTS) });
      for (const who of [purchase, exec, support, agm]) {
        await as(who);
        expect(await raise(env), who).toMatchObject({ ok: false, message: expect.stringMatching(NO_PERMISSION) });
      }
      expect(await db.select().from(s.mntRequests).where(eq(s.mntRequests.equipmentId, ppf))).toHaveLength(1);
    });

    it("checks what was typed: the description, the moment, the kind and urgency, the machine, and the length limits", async () => {
      const m = await make("RQ-CHECK");
      const retired = await make("RQ-RETIRED");
      await db.update(s.mntEquipment).set({ status: "RETIRED" }).where(eq(s.mntEquipment.id, retired));
      await as(hodEnv);
      const bad = async (extra: object, re: RegExp, id = m) => expect(await raise(id, extra)).toMatchObject({ ok: false, message: expect.stringMatching(re) });
      await bad({ problem: "no" }, /at least 5 letters/);
      await bad({ problem: "   " }, /at least 5 letters/);
      await bad({ problem: "x".repeat(2001) }, /under 2,000 characters/);
      await bad({ noticedAt: ahead(2) }, /cannot be in the future/);
      await bad({ noticedAt: "not a date" }, /date and time the problem was noticed/);
      await bad({ kind: "SOMETHING" }, /./);
      await bad({ urgency: "SOON" }, /./);
      await bad({}, /retired machine cannot have new requests/, retired);
      expect(await raise("00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false });
      expect(await db.select().from(s.mntRequests).where(inArray(s.mntRequests.equipmentId, [m, retired]))).toHaveLength(0);
    });

    it("signed out, or while Maintenance is switched off, nothing is raised", async () => {
      const m = await make("RQ-OFF");
      await as(null);
      expect((await raise(m)).ok).toBe(false);
      await as(hodEnv);
      await setMaintenance(db, false);
      try {
        expect(await raise(m)).toMatchObject({ ok: false, message: expect.stringMatching(/Maintenance is switched off/) });
      } finally {
        await setMaintenance(db, true);
      }
      expect(await db.select().from(s.mntRequests).where(eq(s.mntRequests.equipmentId, m))).toHaveLength(0);
    });
  });

  describe("working a request: assign, write the action down, mark done, cancel", () => {
    it("Purchase / Store / Maintenance give it to a person: In progress, in History, and the person hears; taking it off makes it Open again", async () => {
      const { assignRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("WK-ASSIGN");
      const r = await raised(hodEnv, m);
      await as(purchase);
      expect((await assignRequestAction(r.id, psmMember)).ok).toBe(true);
      expect(await request(r.id)).toMatchObject({ status: "IN_PROGRESS", assignedTo: psmMember, assignedToName: "Pramod Psm-Member" });
      expect((await historyOf("request", r.id)).at(-1)).toMatchObject({ action: "assigned", byName: "Pooja Purchase" });
      expect((await bell(`maintenance:assigned:${r.id}:${psmMember}`)).map((n) => n.userId)).toEqual([psmMember]);
      expect((await assignRequestAction(r.id, null)).ok).toBe(true);
      expect(await request(r.id)).toMatchObject({ status: "OPEN", assignedTo: null, assignedToName: null });
      expect((await historyOf("request", r.id)).at(-1)!.action).toBe("unassigned");
    });

    it("a person who is not there, or no longer works here, cannot be given a request; nor can one that is closed", async () => {
      const { assignRequestAction, cancelRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("WK-ASSIGN2");
      const r = await raised(hodEnv, m);
      const gone = await person(db, "Gita Gone");
      await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, gone));
      await as(purchase);
      expect(await assignRequestAction(r.id, gone)).toMatchObject({ ok: false, message: expect.stringMatching(/no longer active/) });
      expect(await assignRequestAction(r.id, "00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false, message: expect.stringMatching(/could not be found/) });
      expect(await assignRequestAction("00000000-0000-4000-8000-000000000000", psmMember)).toMatchObject({ ok: false, message: expect.stringMatching(/request could not be found/) });
      await cancelRequestAction(r.id, "Raised by mistake");
      expect(await assignRequestAction(r.id, psmMember)).toMatchObject({ ok: false, message: expect.stringMatching(/already cancelled/) });
    });

    it("the action taken, the parts and the vendor are written down without closing; a vendor from the list is copied by name", async () => {
      const { saveRequestActionAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("WK-ACTION");
      const r = await raised(hodEnv, m);
      await as(purchase);
      expect((await saveRequestActionAction(r.id, { actionTaken: "Bearing replaced", partsUsed: "1 bearing", vendorId: vendor, vendorName: "ignored" })).ok).toBe(true);
      expect(await request(r.id)).toMatchObject({ status: "OPEN", actionTaken: "Bearing replaced", partsUsed: "1 bearing", vendorId: vendor, vendorName: "Demo Repair Works" });
      expect((await saveRequestActionAction(r.id, { actionTaken: "Bearing replaced", partsUsed: "", vendorId: null, vendorName: "Typed Vendor" })).ok).toBe(true);
      expect(await request(r.id)).toMatchObject({ vendorId: null, vendorName: "Typed Vendor" });
      expect(await saveRequestActionAction(r.id, { actionTaken: "x", partsUsed: "", vendorId: "00000000-0000-4000-8000-000000000000", vendorName: "" })).toMatchObject({ ok: false, message: expect.stringMatching(/vendor could not be found/) });
      expect(await saveRequestActionAction(r.id, { actionTaken: "x".repeat(2001), partsUsed: "", vendorId: null, vendorName: "" })).toMatchObject({ ok: false, message: expect.stringMatching(/under 2,000 characters/) });
      expect(await saveRequestActionAction(r.id, { actionTaken: "x", partsUsed: "p".repeat(2001), vendorId: null, vendorName: "" })).toMatchObject({ ok: false, message: expect.stringMatching(/under 2,000 characters/) });
      expect(await saveRequestActionAction(r.id, { actionTaken: "x", partsUsed: "", vendorId: null, vendorName: "v".repeat(121) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 120 characters/) });
      expect((await request(r.id)).status).toBe("OPEN");
    });

    it("marking it done needs the action taken; it records when it was fixed, closes the downtime and puts the machine back", async () => {
      const { completeRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("WK-DONE");
      const noticed = ago(10);
      const r = await raised(hodEnv, m, { machineDown: true, noticedAt: noticed });
      expect((await machine(m)).status).toBe("UNDER_MAINTENANCE");
      await as(purchase);
      const done = { actionTaken: "Replaced the drive belt", partsUsed: "Drive belt", vendorId: vendor, vendorName: "", fixedAt: null as string | null };
      expect(await completeRequestAction(r.id, { ...done, actionTaken: "ok" })).toMatchObject({ ok: false, message: expect.stringMatching(/action taken/) });
      expect(await completeRequestAction(r.id, { ...done, fixedAt: ahead(2) })).toMatchObject({ ok: false, message: expect.stringMatching(/cannot be in the future/) });
      expect(await completeRequestAction(r.id, { ...done, fixedAt: ago(12) })).toMatchObject({ ok: false, message: expect.stringMatching(/before the problem was noticed/) });
      expect(await completeRequestAction(r.id, { ...done, fixedAt: "never" })).toMatchObject({ ok: false, message: expect.stringMatching(/date and time it was fixed/) });
      expect((await request(r.id)).status).toBe("OPEN");
      const fixed = ago(1);
      expect((await completeRequestAction(r.id, { ...done, fixedAt: fixed })).ok).toBe(true);
      const row = await request(r.id);
      expect(row).toMatchObject({ status: "DONE", actionTaken: "Replaced the drive belt", vendorName: "Demo Repair Works", closedByName: "Pooja Purchase" });
      expect(row.fixedAt!.toISOString()).toBe(fixed);
      const [d] = await downtimeOf(m);
      expect(d.endsAt!.toISOString()).toBe(fixed);
      expect(d.endedByName).toBe("Pooja Purchase");
      expect((await machine(m)).status).toBe("IN_SERVICE");
      expect((await historyOf("request", r.id)).map((h) => h.action)).toEqual(["raised", "done"]);
      expect(await completeRequestAction(r.id, done)).toMatchObject({ ok: false, message: expect.stringMatching(/already done/) });
    });

    it("two breakdowns at once: the machine stays Under maintenance until the last one is done", async () => {
      const m = await make("WK-TWO");
      const a = await raised(hodEnv, m, { machineDown: true, noticedAt: ago(6) });
      const b = await raised(asstEnv, m, { machineDown: true, noticedAt: ago(5), problem: "The coolant pump has stopped" });
      expect(await downtimeOf(m)).toHaveLength(2);
      await as(purchase);
      const { startDowntimeAction, completeRequestAction } = await import("@/lib/actions/maintenance-request");
      const done = { actionTaken: "Fixed the fault", partsUsed: "", vendorId: null, vendorName: "", fixedAt: ago(1) };
      // A period typed by hand that overlaps the ones the requests opened is refused.
      expect(await startDowntimeAction({ equipmentId: m, startsAt: ago(4), endsAt: null, reason: "Overhaul of the unit" })).toMatchObject({ ok: false, message: expect.stringMatching(/already under maintenance/) });
      expect((await completeRequestAction(a.id, done)).ok).toBe(true);
      expect((await machine(m)).status).toBe("UNDER_MAINTENANCE");
      expect((await completeRequestAction(b.id, done)).ok).toBe(true);
      expect((await machine(m)).status).toBe("IN_SERVICE");
      expect((await downtimeOf(m)).every((d) => d.endsAt !== null)).toBe(true);
    });

    it("cancelling needs a reason, closes the downtime, and puts the machine back; Purchase cancels any, the person who raised it their own", async () => {
      const { cancelRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("WK-CANCEL");
      const a = await raised(hodEnv, m, { machineDown: true });
      const b = await raised(asstEnv, m);
      const c = await raised(hodEnv, m);
      await as(hodEnv);
      expect(await cancelRequestAction(a.id, "no")).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect(await cancelRequestAction(b.id, "Not my request to cancel")).toMatchObject({ ok: false, message: expect.stringMatching(/Only the person who raised a request/) });
      expect((await cancelRequestAction(a.id, "Raised on the wrong machine")).ok).toBe(true);
      expect(await request(a.id)).toMatchObject({ status: "CANCELLED", cancelReason: "Raised on the wrong machine", closedByName: "Hari HOD-Env" });
      expect((await historyOf("request", a.id)).at(-1)).toMatchObject({ action: "cancelled", reason: "Raised on the wrong machine" });
      expect((await downtimeOf(m))[0].endsAt).not.toBeNull();
      expect((await machine(m)).status).toBe("IN_SERVICE");
      expect(await cancelRequestAction(a.id, "Cancelled twice by mistake")).toMatchObject({ ok: false, message: expect.stringMatching(/already cancelled/) });
      await as(hodPpf);
      expect(await cancelRequestAction(c.id, "Another department's request")).toMatchObject({ ok: false, message: expect.stringMatching(OWN_DEPTS) });
      await as(purchase);
      expect((await cancelRequestAction(b.id, "Duplicate of another request")).ok).toBe(true);
      await as(exec);
      expect(await cancelRequestAction(c.id, "Execution may not cancel")).toMatchObject({ ok: false, message: expect.stringMatching(NO_PERMISSION) });
      expect((await request(c.id)).status).toBe("OPEN");
    });

    it("only Purchase / Store / Maintenance (and Admin) assign, write the action down, complete; the department's own people do not", async () => {
      const { assignRequestAction, saveRequestActionAction, completeRequestAction, startDowntimeAction, endDowntimeAction, savePmScheduleAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("WK-PERM");
      const r = await raised(hodEnv, m);
      const done = { actionTaken: "Repaired the unit", partsUsed: "", vendorId: null, vendorName: "", fixedAt: null };
      for (const who of [hodEnv, asstEnv, hodPpf, exec, support, agm]) {
        await as(who);
        const refused = { ok: false, message: expect.stringMatching(NO_PERMISSION) };
        expect(await assignRequestAction(r.id, psmMember), who).toMatchObject(refused);
        expect(await saveRequestActionAction(r.id, done), who).toMatchObject(refused);
        expect(await completeRequestAction(r.id, done), who).toMatchObject(refused);
        expect(await startDowntimeAction({ equipmentId: m, startsAt: ago(1), endsAt: null, reason: "Not allowed at all" }), who).toMatchObject(refused);
        expect(await endDowntimeAction(r.id, null), who).toMatchObject(refused);
        expect(await savePmScheduleAction({ equipmentId: m, title: "Grease", everyN: 3, unit: "MONTHS", nextDueOn: addDays(today, 30), isActive: true }), who).toMatchObject(refused);
      }
      expect(await request(r.id)).toMatchObject({ status: "OPEN", actionTaken: "" });
      for (const who of [purchase, admin]) {
        await as(who);
        expect((await assignRequestAction(r.id, psmMember)).ok, who).toBe(true);
      }
    });

    it("signed out or with Maintenance off, nothing can be worked on", async () => {
      const { assignRequestAction, completeRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("WK-OFF");
      const r = await raised(hodEnv, m);
      await as(null);
      expect((await assignRequestAction(r.id, psmMember)).ok).toBe(false);
      await as(purchase);
      await setMaintenance(db, false);
      try {
        expect(await assignRequestAction(r.id, psmMember)).toMatchObject({ ok: false });
        expect(await completeRequestAction(r.id, { actionTaken: "Repaired the unit", partsUsed: "", vendorId: null, vendorName: "", fixedAt: null })).toMatchObject({ ok: false });
      } finally {
        await setMaintenance(db, true);
      }
      expect((await request(r.id)).status).toBe("OPEN");
    });
  });

  describe("downtime: a machine under maintenance for a range", () => {
    it("from now until it is ended: Under maintenance, then back in service with History", async () => {
      const { startDowntimeAction, endDowntimeAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("DT-NOW");
      await as(purchase);
      expect((await startDowntimeAction({ equipmentId: m, startsAt: ago(2), endsAt: null, reason: "Annual overhaul" })).ok).toBe(true);
      expect((await machine(m)).status).toBe("UNDER_MAINTENANCE");
      const [d] = await downtimeOf(m);
      expect(d).toMatchObject({ reason: "Annual overhaul", createdByName: "Pooja Purchase", endsAt: null, requestId: null });
      expect((await endDowntimeAction(d.id, null)).ok).toBe(true);
      expect((await machine(m)).status).toBe("IN_SERVICE");
      expect((await downtimeOf(m))[0]).toMatchObject({ endedByName: "Pooja Purchase" });
      expect((await historyOf("equipment", m)).map((h) => h.action)).toEqual(["added", "downtime", "downtime ended"]);
      expect(await endDowntimeAction(d.id, null)).toMatchObject({ ok: false, message: expect.stringMatching(/already ended/) });
    });

    it("a planned range: the machine is in service until it starts; the status job moves it in and out on its own", async () => {
      const m = await make("DT-PLAN");
      const start = new Date(Date.now() + 2 * 86_400_000);
      const end = new Date(Date.now() + 3 * 86_400_000);
      await startDowntime(db, purchase, { equipmentId: m, startsAt: start.toISOString(), endsAt: end.toISOString(), reason: "Planned service by the maker" });
      expect((await machine(m)).status).toBe("IN_SERVICE");
      await syncStatuses(db, new Date(start.getTime() + 3_600_000));
      expect((await machine(m)).status).toBe("UNDER_MAINTENANCE");
      await syncStatuses(db, new Date(end.getTime() + 3_600_000));
      expect((await machine(m)).status).toBe("IN_SERVICE");
    });

    it("a planned range that has not started is cancelled by ending it, and nothing is left under maintenance", async () => {
      const { endDowntimeAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("DT-CANCEL");
      const start = new Date(Date.now() + 5 * 86_400_000);
      const { id } = await startDowntime(db, purchase, { equipmentId: m, startsAt: start.toISOString(), endsAt: null, reason: "Planned overhaul next week" });
      await as(purchase);
      expect((await endDowntimeAction(id, null)).ok).toBe(true);
      const [d] = await downtimeOf(m);
      expect(d.endsAt!.getTime()).toBe(d.startsAt.getTime());
      expect((await historyOf("equipment", m)).at(-1)!.action).toBe("downtime cancelled");
      await syncStatuses(db, new Date(start.getTime() + 86_400_000));
      expect((await machine(m)).status).toBe("IN_SERVICE");
    });

    it("two ranges of one machine never overlap, the end is not before the start, a reason is needed, and a retired machine is refused", async () => {
      const { startDowntimeAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("DT-CHECK");
      const retired = await make("DT-RET");
      await db.update(s.mntEquipment).set({ status: "RETIRED" }).where(eq(s.mntEquipment.id, retired));
      await as(purchase);
      const day = 86_400_000;
      const at = (n: number) => new Date(Date.now() + n * day).toISOString();
      expect((await startDowntimeAction({ equipmentId: m, startsAt: at(10), endsAt: at(12), reason: "First planned period" })).ok).toBe(true);
      const clash = (startsAt: string, endsAt: string | null) => startDowntimeAction({ equipmentId: m, startsAt, endsAt, reason: "Overlapping period" });
      expect(await clash(at(11), at(13))).toMatchObject({ ok: false, message: expect.stringMatching(/already under maintenance/) });
      expect(await clash(at(9), at(10.5))).toMatchObject({ ok: false });
      expect(await clash(at(11), null)).toMatchObject({ ok: false });
      expect(await clash(at(9), null)).toMatchObject({ ok: false }); // open-ended from before the planned one: would swallow it
      expect((await clash(at(12), at(14))).ok).toBe(true); // starts where the other ends: fine
      expect(await clash(at(20), at(19))).toMatchObject({ ok: false, message: expect.stringMatching(/end cannot be before the start/) });
      expect(await startDowntimeAction({ equipmentId: m, startsAt: at(30), endsAt: null, reason: "no" })).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect(await startDowntimeAction({ equipmentId: m, startsAt: "soon", endsAt: null, reason: "A good reason" })).toMatchObject({ ok: false, message: expect.stringMatching(/start and end date and time/) });
      expect(await startDowntimeAction({ equipmentId: retired, startsAt: at(1), endsAt: null, reason: "A good reason" })).toMatchObject({ ok: false, message: expect.stringMatching(/retired machine cannot be put under maintenance/) });
      expect(await downtimeOf(m)).toHaveLength(2);
    });

    it("downtime and requests never touch the Planning board", async () => {
      const before = (await db.select().from(s.machineBlocks)).length;
      const m = await make("DT-PLANNING");
      const r = await raised(hodEnv, m, { machineDown: true });
      await as(purchase);
      const { completeRequestAction } = await import("@/lib/actions/maintenance-request");
      await completeRequestAction(r.id, { actionTaken: "Repaired the unit", partsUsed: "", vendorId: null, vendorName: "", fixedAt: null });
      await startDowntime(db, purchase, { equipmentId: m, startsAt: ahead(48), endsAt: ahead(72), reason: "Another period" });
      expect((await db.select().from(s.machineBlocks)).length).toBe(before);
    });
  });

  describe("preventive tasks", () => {
    const PM = { title: "Grease the guides", everyN: 3, unit: "MONTHS", nextDueOn: addDays(today, 30), isActive: true };

    it("a task is added, changed and switched off with History; the numbers and dates are checked", async () => {
      const { savePmScheduleAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("PM-ADD");
      const other = await make("PM-OTHER");
      await as(purchase);
      const a = await savePmScheduleAction({ equipmentId: m, ...PM });
      expect(a.ok).toBe(true);
      const id = (a as { data: { id: string } }).data.id;
      expect((await db.select().from(s.mntPmSchedules).where(eq(s.mntPmSchedules.id, id)))[0]).toMatchObject({ title: "Grease the guides", everyN: 3, unit: "MONTHS", nextDueOn: PM.nextDueOn, isActive: true, lastDoneOn: null });
      expect((await savePmScheduleAction({ id, equipmentId: m, ...PM, title: "Grease the guides and rails", everyN: 45, unit: "DAYS", isActive: false })).ok).toBe(true);
      expect((await db.select().from(s.mntPmSchedules).where(eq(s.mntPmSchedules.id, id)))[0]).toMatchObject({ title: "Grease the guides and rails", everyN: 45, unit: "DAYS", isActive: false });
      expect((await historyOf("equipment", m)).map((h) => h.action)).toEqual(["added", "schedule added", "schedule changed"]);
      const bad = async (extra: object, re: RegExp) => expect(await savePmScheduleAction({ equipmentId: m, ...PM, ...extra })).toMatchObject({ ok: false, message: expect.stringMatching(re) });
      await bad({ title: "   " }, /write the task/);
      await bad({ title: "t".repeat(121) }, /under 120 characters/);
      await bad({ everyN: 0 }, /whole number from 1 to 999/);
      await bad({ everyN: 1000 }, /whole number from 1 to 999/);
      await bad({ nextDueOn: "20-01-2027" }, /date it is next due/);
      expect((await savePmScheduleAction({ equipmentId: m, ...PM, unit: "WEEKS" })).ok).toBe(false);
      expect(await savePmScheduleAction({ id, equipmentId: other, ...PM })).toMatchObject({ ok: false, message: expect.stringMatching(/task could not be found/) });
      expect(await db.select().from(s.mntPmSchedules).where(eq(s.mntPmSchedules.equipmentId, m))).toHaveLength(1);
    });

    it("a task that has fallen due makes one request, once; none for a switched-off task or a retired machine", async () => {
      const m = await make("PM-DUE");
      const off = await make("PM-OFFTASK");
      const gone = await make("PM-GONE");
      const future = await make("PM-FUTURE");
      const mk = async (machineId: string, extra: Partial<typeof s.mntPmSchedules.$inferInsert> = {}) =>
        (await db.insert(s.mntPmSchedules).values({ equipmentId: machineId, title: "Check the coolant", everyN: 1, unit: "MONTHS", nextDueOn: addDays(today, -1), ...extra }).returning({ id: s.mntPmSchedules.id }))[0].id;
      const due = await mk(m);
      await mk(off, { isActive: false });
      await mk(gone);
      await mk(future, { nextDueOn: addDays(today, 1) });
      await db.update(s.mntEquipment).set({ status: "RETIRED" }).where(eq(s.mntEquipment.id, gone));
      const first = await createDuePreventiveRequests(db, new Date());
      expect(first.created).toBe(1);
      const rows = await db.select().from(s.mntRequests).where(eq(s.mntRequests.pmScheduleId, due));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: "PREVENTIVE", status: "OPEN", raisedBy: null, raisedByName: "Scheduled maintenance", problem: "Scheduled: Check the coolant", equipmentId: m, urgency: "NORMAL" });
      expect((await historyOf("request", rows[0].id))[0]).toMatchObject({ action: "raised", byName: "System" });
      expect((await bell(`maintenance:raised:${rows[0].id}`)).map((n) => n.userId).sort()).toEqual([hodEnv, asstEnv, purchase, psmMember].sort());
      expect((await bell(`maintenance:raised:${rows[0].id}`))[0].title).toMatch(/^Preventive maintenance due MR-\d{4}: PM-DUE/);
      expect((await createDuePreventiveRequests(db, new Date())).created).toBe(0); // an open request is enough
      for (const id of [off, gone, future]) expect(await db.select().from(s.mntRequests).where(eq(s.mntRequests.equipmentId, id))).toHaveLength(0);
    });

    it("marking its request done works the next date out from the day it was done; cancelling it skips this time", async () => {
      const { completeRequestAction, cancelRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("PM-CYCLE");
      const [t] = await db.insert(s.mntPmSchedules).values({ equipmentId: m, title: "Change the oil", everyN: 3, unit: "MONTHS", nextDueOn: addDays(today, -2) }).returning();
      await createDuePreventiveRequests(db, new Date());
      const [req] = await db.select().from(s.mntRequests).where(eq(s.mntRequests.pmScheduleId, t.id));
      await as(purchase);
      expect((await completeRequestAction(req.id, { actionTaken: "Oil changed", partsUsed: "Oil", vendorId: null, vendorName: "", fixedAt: null })).ok).toBe(true);
      const [after] = await db.select().from(s.mntPmSchedules).where(eq(s.mntPmSchedules.id, t.id));
      expect(after.lastDoneOn).toBe(today);
      expect(after.nextDueOn).toBe(
        (() => {
          const d = new Date(`${today}T00:00:00Z`);
          const day = d.getUTCDate();
          d.setUTCDate(1);
          d.setUTCMonth(d.getUTCMonth() + 3);
          const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
          d.setUTCDate(Math.min(day, last));
          return d.toISOString().slice(0, 10);
        })(),
      );
      // Cancelled: the schedule carries on from today, so the job does not make the same request again at once.
      await db.update(s.mntPmSchedules).set({ nextDueOn: addDays(today, -1) }).where(eq(s.mntPmSchedules.id, t.id));
      await createDuePreventiveRequests(db, new Date());
      const [again] = await db.select().from(s.mntRequests).where(and(eq(s.mntRequests.pmScheduleId, t.id), eq(s.mntRequests.status, "OPEN")));
      expect((await cancelRequestAction(again.id, "Done during the overhaul instead")).ok).toBe(true);
      const [skipped] = await db.select().from(s.mntPmSchedules).where(eq(s.mntPmSchedules.id, t.id));
      expect(skipped.nextDueOn! > today).toBe(true);
      expect((await createDuePreventiveRequests(db, new Date())).created).toBe(0);
    });

    it("a reminder goes out before the task is due: from 09:00, once a day, to the department and Purchase / Store / Maintenance", async () => {
      const m = await make("PM-REMIND");
      const [t] = await db.insert(s.mntPmSchedules).values({ equipmentId: m, title: "Check the belts", everyN: 6, unit: "MONTHS", nextDueOn: addDays(today, 5) }).returning();
      const far = await db.insert(s.mntPmSchedules).values({ equipmentId: m, title: "Replace the filter", everyN: 6, unit: "MONTHS", nextDueOn: addDays(today, 40) }).returning();
      expect((await sendMaintenanceReminders(db, atIst(today, "08:30"))).preventive).toBe(0);
      expect(await bell(`maintenance:pm:${t.id}:${today}`)).toHaveLength(0);
      const r = await sendMaintenanceReminders(db, atIst(today, "09:00"));
      expect(r.preventive).toBeGreaterThanOrEqual(4);
      expect((await bell(`maintenance:pm:${t.id}:${today}`)).map((n) => n.userId).sort()).toEqual([hodEnv, asstEnv, purchase, psmMember].sort());
      expect((await bell(`maintenance:pm:${t.id}:${today}`))[0]).toMatchObject({ link: `/maintenance/machines/${m}` });
      expect(await bell(`maintenance:pm:${far[0].id}:${today}`)).toHaveLength(0); // more than the reminder days away
      expect((await sendMaintenanceReminders(db, atIst(today, "11:00"))).preventive).toBe(0);
      expect((await sendMaintenanceReminders(db, atIst(addDays(today, 1), "09:00"))).preventive).toBeGreaterThanOrEqual(4);
    });

    it("the 15-minute job makes the request and does nothing at all while Maintenance is switched off", async () => {
      const m = await make("PM-JOB");
      const [t] = await db.insert(s.mntPmSchedules).values({ equipmentId: m, title: "Calibrate the gauge zero", everyN: 1, unit: "MONTHS", nextDueOn: addDays(today, -1) }).returning();
      const secret = "e".repeat(32);
      process.env.CRON_SECRET = secret;
      try {
        const { GET } = await import("@/app/api/cron/every-15-minutes/route");
        const call = async () => (await GET(new Request("http://erp.test/api/cron/every-15-minutes", { headers: { authorization: `Bearer ${secret}` } }))).json();
        await setMaintenance(db, false);
        try {
          expect(await call()).toMatchObject({ maintenance: "skipped: Maintenance is switched off" });
        } finally {
          await setMaintenance(db, true);
        }
        expect(await db.select().from(s.mntRequests).where(eq(s.mntRequests.pmScheduleId, t.id))).toHaveLength(0);
        expect(await call()).toMatchObject({ maintenance: { preventiveRequests: expect.any(Number) } });
        expect(await db.select().from(s.mntRequests).where(eq(s.mntRequests.pmScheduleId, t.id))).toHaveLength(1);
      } finally {
        delete process.env.CRON_SECRET;
      }
    });
  });

  describe("the screens' loaders", () => {
    it("the request list: open ones first, urgent first, then the closed ones; counts; one machine; who may raise", async () => {
      const { getRequestList } = await import("@/lib/maintenance-data");
      const { completeRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("LD-LIST");
      const normal = await raised(hodEnv, m, { problem: "A normal problem here", noticedAt: ago(30) });
      const urgent = await raised(hodEnv, m, { problem: "An urgent problem here", urgency: "URGENT", noticedAt: ago(5) });
      const finished = await raised(hodEnv, m, { problem: "A finished problem here", noticedAt: ago(50) });
      await as(purchase);
      await completeRequestAction(finished.id, { actionTaken: "Repaired the unit", partsUsed: "", vendorId: null, vendorName: "", fixedAt: null });
      for (const who of [hodEnv, exec, agm]) {
        await as(who);
        const list = await getRequestList(m);
        const mine = list.rows.filter((r) => r.machineId === m).map((r) => r.id);
        expect(mine, who).toEqual([urgent.id, normal.id, finished.id]);
        expect(list.machine).toMatchObject({ id: m, equipmentId: "LD-LIST" });
        expect(list.counts.open).toBeGreaterThanOrEqual(2);
        expect(list.counts.done).toBeGreaterThanOrEqual(1);
        expect(list.rows.find((r) => r.id === urgent.id)).toMatchObject({ deptName: expect.any(String), machineName: "Demo machine", status: "OPEN" });
      }
      await as(hodEnv);
      expect((await getRequestList()).can.raise).toBe(true);
      expect((await getRequestList("not-an-id")).machine).toBeNull();
      await as(purchase);
      expect((await getRequestList()).can.raise).toBe(false); // Purchase works requests, it does not raise them
      await as(support);
      await expect(getRequestList()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
    });

    it("a head of department and an Assistant Manager see only their own department's requests (and ones they raised); Admin, AGM and Purchase see all (Pratik's answer 4)", async () => {
      const { getRequestList, getRequestDetail } = await import("@/lib/maintenance-data");
      const mEnv = await make("SC-ENV", { deptCode: "ENV" });
      const mPpf = await make("SC-PPF", { deptCode: "PPF" });
      const env = await raised(hodEnv, mEnv, { problem: "A problem in the environment lab" });
      const ppf = await raised(hodPpf, mPpf, { problem: "A problem in the prototyping lab" });
      const ids = async (who: string) => {
        await as(who);
        return (await getRequestList()).rows.map((r) => r.id);
      };
      expect(await ids(hodEnv)).toEqual(expect.arrayContaining([env.id]));
      expect(await ids(hodEnv)).not.toContain(ppf.id);
      expect(await ids(asstEnv)).toEqual(expect.arrayContaining([env.id]));
      expect(await ids(asstEnv)).not.toContain(ppf.id);
      expect(await ids(hodPpf)).toEqual(expect.arrayContaining([ppf.id]));
      expect(await ids(hodPpf)).not.toContain(env.id);
      for (const who of [admin, agm, purchase]) expect(await ids(who), who).toEqual(expect.arrayContaining([env.id, ppf.id]));
      // The page of another department's request is not there for them either.
      await as(hodEnv);
      await expect(getRequestDetail(ppf.id)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
      expect((await getRequestDetail(env.id)).request.id).toBe(env.id);
      await as(agm);
      expect((await getRequestDetail(ppf.id)).request.id).toBe(ppf.id);
    });

    it("the request page: who may work on it or cancel it, the downtime it opened, and 404 for one that is not there", async () => {
      const { getRequestDetail } = await import("@/lib/maintenance-data");
      const m = await make("LD-DETAIL");
      const r = await raised(hodEnv, m, { machineDown: true, noticedAt: ago(4) });
      await as(purchase);
      let d = await getRequestDetail(r.id);
      expect(d.can).toEqual({ manage: true, cancel: true });
      expect(d.people.map((p) => p.name)).toEqual(expect.arrayContaining(["Pooja Purchase", "Pramod Psm-Member"]));
      expect(d.vendors.map((v) => v.name)).toContain("Demo Repair Works");
      expect(d.downtime).toHaveLength(1);
      expect(d.downtime[0]).toMatchObject({ requestNo: r.requestNo, active: true, endsAt: null });
      expect(d.machine).toMatchObject({ equipmentId: "LD-DETAIL", deptName: expect.any(String), status: "UNDER_MAINTENANCE" });
      expect(d.history.map((h) => h.action)).toEqual(["raised"]);
      await as(hodEnv);
      d = await getRequestDetail(r.id);
      expect(d.can).toEqual({ manage: false, cancel: true }); // their own: may cancel, may not work on it
      expect(d.people).toEqual([]);
      expect(d.vendors).toEqual([]);
      await as(asstEnv);
      expect((await getRequestDetail(r.id)).can).toEqual({ manage: false, cancel: false }); // same department, but not the one who raised it
      await as(hodPpf); // a head of department sees only their own departments' requests: another department's is "not found" (Pratik's answer 2)
      await expect(getRequestDetail(r.id)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
      await as(agm);
      expect((await getRequestDetail(r.id)).can).toEqual({ manage: false, cancel: false });
      await expect(getRequestDetail("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
      await expect(getRequestDetail("nonsense")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
      await as(support);
      await expect(getRequestDetail(r.id)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
    });

    it("a closed request cannot be cancelled from its page", async () => {
      const { getRequestDetail } = await import("@/lib/maintenance-data");
      const { cancelRequestAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("LD-CLOSED");
      const r = await raised(hodEnv, m);
      await as(hodEnv);
      await cancelRequestAction(r.id, "Raised by mistake");
      expect((await getRequestDetail(r.id)).can).toEqual({ manage: false, cancel: false });
    });

    it("the raise form offers only the machines of the person's departments, never a retired one", async () => {
      const { getNewRequest } = await import("@/lib/maintenance-data");
      const env = await make("LD-NEW-ENV");
      const ppf = await make("LD-NEW-PPF", { deptCode: "PPF" });
      const retired = await make("LD-NEW-RET");
      await db.update(s.mntEquipment).set({ status: "RETIRED" }).where(eq(s.mntEquipment.id, retired));
      await as(hodEnv);
      const v = await getNewRequest(env);
      const ids = v.machines.map((x) => x.id);
      expect(ids).toContain(env);
      expect(ids).not.toContain(ppf);
      expect(ids).not.toContain(retired);
      expect(v.preselect).toBe(env);
      expect((await getNewRequest(ppf)).preselect).toBeNull(); // not theirs: not preselected
      expect((await getNewRequest(retired)).preselect).toBeNull();
      expect((await getNewRequest()).preselect).toBeNull();
      await as(admin);
      expect((await getNewRequest()).machines.map((x) => x.id)).toEqual(expect.arrayContaining([env, ppf]));
      for (const who of [purchase, exec, support, agm]) {
        await as(who);
        await expect(getNewRequest(), who).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      }
    });

    it("a machine's page lists its requests, its time under maintenance and its preventive tasks", async () => {
      const { getEquipmentDetail } = await import("@/lib/maintenance-data");
      const { savePmScheduleAction } = await import("@/lib/actions/maintenance-request");
      const m = await make("LD-MACHINE");
      const r = await raised(hodEnv, m, { machineDown: true, noticedAt: ago(2) });
      await as(purchase);
      await savePmScheduleAction({ equipmentId: m, title: "Grease the guides", everyN: 3, unit: "MONTHS", nextDueOn: addDays(today, 10), isActive: true });
      const d = await getEquipmentDetail(m);
      expect(d.requests.map((x) => x.id)).toEqual([r.id]);
      expect(d.downtime).toHaveLength(1);
      expect(d.downtime[0]).toMatchObject({ active: true, planned: false, requestNo: r.requestNo });
      expect(d.pm).toHaveLength(1);
      expect(d.pm[0]).toMatchObject({ title: "Grease the guides", openRequestId: null });
      expect(d.openRequests).toBe(1);
      expect(d.can).toMatchObject({ manage: true, raise: false });
      expect(d.nowLocal).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
      await as(hodEnv);
      expect((await getEquipmentDetail(m)).can).toMatchObject({ manage: false, raise: true });
      await as(hodPpf);
      expect((await getEquipmentDetail(m)).can).toMatchObject({ manage: false, raise: false });
    });

    it("every page refuses while Maintenance is switched off", async () => {
      const { getRequestList, getRequestDetail, getNewRequest } = await import("@/lib/maintenance-data");
      const m = await make("LD-OFF");
      const r = await raised(hodEnv, m);
      await setMaintenance(db, false);
      try {
        for (const who of [hodEnv, purchase, admin]) {
          await as(who);
          await expect(getRequestList(), who).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
          await expect(getRequestDetail(r.id), who).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
          await expect(getNewRequest(), who).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
        }
      } finally {
        await setMaintenance(db, true);
      }
    });
  });

  it("the writers take the time from their caller, and a day is a day in India: a task done at half past midnight there is done on the new day", async () => {
    const m = await make("TZ-1");
    const at = new Date("2026-12-16T19:00:00Z"); // half past midnight on the 17th in India
    const r = await raiseRequest(db, hodEnv, { equipmentId: m, kind: "BREAKDOWN", problem: "A problem noticed at night", urgency: "NORMAL", noticedAt: null, machineDown: true }, { now: at });
    expect((await request(r.id)).noticedAt.toISOString()).toBe(at.toISOString());
    await completeRequest(db, purchase, r.id, { actionTaken: "Fixed it properly", partsUsed: "", vendorId: null, vendorName: "", fixedAt: null }, new Date(at.getTime() + 3_600_000));
    expect((await request(r.id)).fixedAt!.toISOString()).toBe("2026-12-16T20:00:00.000Z");
    expect((await machine(m)).status).toBe("IN_SERVICE");
    await endDowntime(db, purchase, (await startDowntime(db, purchase, { equipmentId: m, startsAt: "2026-12-17T10:00:00Z", endsAt: null, reason: "A planned period" }, at)).id, "2026-12-17T12:00:00Z", at);
    expect((await downtimeOf(m)).at(-1)!.endsAt!.toISOString()).toBe("2026-12-17T12:00:00.000Z");
    // A preventive task done at 01:30 India time on the 17th (20:00 UTC on the 16th) was done on the 17th.
    const pm = await make("TZ-PM");
    const [t] = await db.insert(s.mntPmSchedules).values({ equipmentId: pm, title: "Check the belts", everyN: 1, unit: "MONTHS", nextDueOn: "2026-12-01" }).returning();
    await createDuePreventiveRequests(db, at);
    const [req] = await db.select().from(s.mntRequests).where(eq(s.mntRequests.pmScheduleId, t.id));
    expect(req).toBeDefined();
    await completeRequest(db, purchase, req.id, { actionTaken: "Belts checked", partsUsed: "", vendorId: null, vendorName: "", fixedAt: null }, new Date(at.getTime() + 3_600_000));
    expect((await db.select().from(s.mntPmSchedules).where(eq(s.mntPmSchedules.id, t.id)))[0]).toMatchObject({ lastDoneOn: "2026-12-17", nextDueOn: "2027-01-17" });
  });
});
