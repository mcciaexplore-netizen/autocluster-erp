/**
 * Maintenance (Module 9), calibration and Settings > Maintenance, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_calibration npx vitest run --project db tests/maintenance-calibration.db.test.ts
 *
 * - recording: the due date from the interval (the machine's own, else Settings), a due date from the certificate with its reason, the
 *   history that is never overwritten, a wrong entry voided with a reason, the agency, the certificate;
 * - status: OK, due soon, overdue; the day boundary in India time; overdue sets Out of calibration by itself and a new calibration sets
 *   it back, with History saying the system did it;
 * - reminders: not before 09:00 India time, once a day per machine, to the department's head and assistants (Pratik's answer 3; Purchase / Store /
 *   Maintenance, and none while Maintenance is switched off;
 * - permissions on every action (own department), Settings > Maintenance (Admin), length limits, certificate files.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { syncStatuses } from "@/db/maintenance-calibration-writer";
import { getMntSettings } from "@/db/maintenance-common";
import { createEquipment } from "@/db/maintenance-equipment-writer";
import { maintenanceEvery15Minutes, sendMaintenanceReminders } from "@/db/maintenance-jobs";
import { saveDeptPeople, ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, setMaintenance, userFor } from "./maintenance-helpers";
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
/** A moment in India: "2026-12-17", "09:00" is 03:30 UTC. */
const atIst = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`);

let hodEnv = "";
let asstEnv = "";
let hodPpf = "";
let exec = "";
let purchase = "";
let psmMember = "";
let admin = ""; // Level 10: Admin (purchase, maintenance requests, AMCs)
let sysAdmin = ""; // the Admin role: everything, Settings included
let support = "";
let agm = "";
let vendor = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};

const FORM: Parameters<typeof createEquipment>[2] = { equipmentId: "", name: "Demo instrument", deptCode: "ENV", makeModel: "", serialNo: "", location: "", purchaseDate: null, facilityId: null, notes: "", photoFileId: null, needsCalibration: true, intervalMonths: null };
const make = async (equipmentId: string, extra: Partial<typeof FORM> = {}) => (await createEquipment(db, purchase, { ...FORM, equipmentId, ...extra })).id;
const row = async (id: string) => (await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.id, id)))[0];
const cals = async (id: string) => db.select().from(s.mntCalibrations).where(eq(s.mntCalibrations.equipmentId, id)).orderBy(s.mntCalibrations.createdAt);
const history = async (id: string) => db.select().from(s.mntHistory).where(and(eq(s.mntHistory.entityKind, "equipment"), eq(s.mntHistory.entityId, id))).orderBy(s.mntHistory.id);
const CAL = { calibratedOn: today, nextDueOn: null, dueReason: null, agencyVendorId: null, agencyName: "", certificateNo: "", nablRef: "", certificateFileId: null, notes: "" };
const setSettings = async (v: Partial<typeof s.mntSettings.$inferInsert>) => {
  await getMntSettings(db);
  await db.update(s.mntSettings).set(v).where(eq(s.mntSettings.id, 1));
};
const bell = async (key: string) => db.select().from(hrNotifications).where(eq(hrNotifications.dedupeKey, key));

describe.skipIf(skip)("Maintenance: calibration, status, reminders and settings (database)", () => {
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
    sysAdmin = await person(db, "Sia System-Admin");
    support = await person(db, "Sunil Support");
    agm = await person(db, "Asha Agm");
    await giveLevel(db, hodEnv, 4);
    await giveLevel(db, asstEnv, 5);
    await giveLevel(db, hodPpf, 4);
    await giveLevel(db, exec, 6);
    await giveLevel(db, purchase, 9);
    await giveLevel(db, psmMember, 9);
    await giveLevel(db, admin, 10);
    await giveRole(db, sysAdmin, "Admin");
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
    const [v] = await db.insert(s.vendors).values({ name: "Demo Calibration Labs" }).returning({ id: s.vendors.id });
    vendor = v.id;
    await setMaintenance(db, true);
    await setSettings({ equipmentIdPattern: "", defaultIntervalMonths: 12, calibrationLeadDays: 30 });
  }, 240_000);
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  describe("recording a calibration", () => {
    it("works the next due date out from the interval (the machine's own, else the Settings one), keeps the certificate, and adds a history row", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const a = await make("CAL-A");
      const b = await make("CAL-B", { intervalMonths: 6 });
      const [file] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/crm/cert-a.pdf", fileName: "cert-a.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      await as(hodEnv);
      const r = await recordCalibrationAction(a, { ...CAL, calibratedOn: "2026-03-31", agencyName: "Demo Agency", certificateNo: "DEMO/123", nablRef: "TC-0000", certificateFileId: file.id, notes: "All points in tolerance" });
      expect(r.ok).toBe(true);
      expect((await recordCalibrationAction(b, { ...CAL, calibratedOn: "2026-08-31" })).ok).toBe(true);
      const ra = await row(a);
      expect([ra.lastCalibratedOn, ra.nextDueOn, ra.dueManual]).toEqual(["2026-03-31", "2027-03-31", false]);
      const rb = await row(b);
      expect([rb.lastCalibratedOn, rb.nextDueOn]).toEqual(["2026-08-31", "2027-02-28"]); // 31 August + 6 months: the last day of February
      const [c] = await cals(a);
      expect(c).toMatchObject({ calibratedOn: "2026-03-31", nextDueOn: "2027-03-31", intervalMonths: 12, agencyName: "Demo Agency", certificateNo: "DEMO/123", nablRef: "TC-0000", certificateFileId: file.id, createdByName: "Hari HOD-Env" });
      expect((await history(a)).map((h) => h.action)).toEqual(["added", "calibrated"]);
      // The Settings interval is what a machine without its own uses.
      await setSettings({ defaultIntervalMonths: 24 });
      const d = await make("CAL-D");
      await recordCalibrationAction(d, { ...CAL, calibratedOn: "2026-01-15" });
      expect((await row(d)).nextDueOn).toBe("2028-01-15");
      await setSettings({ defaultIntervalMonths: 12 });
    });

    it("a due date typed from the certificate needs a reason, and is kept with it", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("CAL-M");
      await as(hodEnv);
      const own = { ...CAL, calibratedOn: "2026-05-10", nextDueOn: "2027-04-30" };
      expect(await recordCalibrationAction(id, own)).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect(await cals(id)).toHaveLength(0);
      expect((await recordCalibrationAction(id, { ...own, dueReason: "The certificate says 30 April" })).ok).toBe(true);
      const r = await row(id);
      expect([r.nextDueOn, r.dueManual, r.dueReason]).toEqual(["2027-04-30", true, "The certificate says 30 April"]);
      expect((await history(id)).at(-1)).toMatchObject({ action: "calibrated", reason: "The certificate says 30 April" });
      // Typing the date it would have been anyway is not a different date: no reason needed.
      const id2 = await make("CAL-M2");
      expect((await recordCalibrationAction(id2, { ...CAL, calibratedOn: "2026-05-10", nextDueOn: "2027-05-10" })).ok).toBe(true);
      expect((await row(id2)).dueManual).toBe(false);
    });

    it("refuses a date in the future, a due date before the calibration, a second one on the same day, a machine that needs none, and a retired one", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const { retireEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      const id = await make("CAL-R");
      await as(hodEnv);
      expect(await recordCalibrationAction(id, { ...CAL, calibratedOn: addDays(today, 1) })).toMatchObject({ ok: false, message: expect.stringMatching(/cannot be in the future/) });
      expect(await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-02-01", nextDueOn: "2026-01-01", dueReason: "Wrong on purpose" })).toMatchObject({ ok: false, message: expect.stringMatching(/before the calibration date/) });
      expect(await recordCalibrationAction(id, { ...CAL, calibratedOn: "31-12-2026" })).toMatchObject({ ok: false });
      expect((await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-02-01" })).ok).toBe(true);
      expect(await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-02-01" })).toMatchObject({ ok: false, message: expect.stringMatching(/already recorded/) });
      const none = await make("CAL-N", { needsCalibration: false });
      expect(await recordCalibrationAction(none, CAL)).toMatchObject({ ok: false, message: expect.stringMatching(/not needing calibration/) });
      const gone = await make("CAL-G");
      await as(purchase);
      await retireEquipmentAction(gone, "Scrapped after the fire");
      await as(hodEnv);
      expect(await recordCalibrationAction(gone, CAL)).toMatchObject({ ok: false, message: expect.stringMatching(/retired/) });
    });

    it("never overwrites: each calibration is a new row, the machine follows the latest, and an earlier one entered late does not move its dates", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("CAL-H");
      await as(hodEnv);
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2025-06-01", certificateNo: "OLD-1" });
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-06-01", certificateNo: "NEW-1" });
      expect((await cals(id)).map((c) => c.certificateNo)).toEqual(["OLD-1", "NEW-1"]);
      expect([(await row(id)).lastCalibratedOn, (await row(id)).nextDueOn]).toEqual(["2026-06-01", "2027-06-01"]);
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2024-06-01", certificateNo: "OLDEST" });
      expect((await cals(id)).map((c) => c.certificateNo)).toEqual(["OLD-1", "NEW-1", "OLDEST"]);
      expect([(await row(id)).lastCalibratedOn, (await row(id)).nextDueOn]).toEqual(["2026-06-01", "2027-06-01"]);
      expect(Object.keys(await import("@/db/maintenance-calibration-writer")).filter((n) => /delete|remove/i.test(n))).toEqual([]);
    });

    it("a wrong entry is voided with a reason, never deleted; the dates go back to the one before; the day can be recorded again", async () => {
      const { recordCalibrationAction, voidCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("CAL-V");
      await as(hodEnv);
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2025-09-01" });
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-09-01", certificateNo: "WRONG" });
      const [first, second] = await cals(id);
      expect(await voidCalibrationAction(second.id, "no")).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect((await voidCalibrationAction(second.id, "Entered against the wrong machine")).ok).toBe(true);
      const after = await cals(id);
      expect(after).toHaveLength(2);
      expect(after[1]).toMatchObject({ voidReason: "Entered against the wrong machine", voidedByName: "Hari HOD-Env", certificateNo: "WRONG" });
      expect(after[1].voidedAt).not.toBeNull();
      expect([(await row(id)).lastCalibratedOn, (await row(id)).nextDueOn]).toEqual(["2025-09-01", "2026-09-01"]);
      expect(await voidCalibrationAction(second.id, "Voided twice by mistake")).toMatchObject({ ok: false, message: expect.stringMatching(/already voided/) });
      expect((await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-09-01", certificateNo: "RIGHT" })).ok).toBe(true);
      expect((await cals(id)).map((c) => [c.certificateNo, c.voidedAt === null])).toEqual([["", true], ["WRONG", false], ["RIGHT", true]]);
      // (Machines whose dates are in the past also get a "status" line each time their status follows the dates: not what this test is about.)
      expect((await history(id)).map((h) => h.action).filter((a) => a !== "status")).toEqual(["added", "calibrated", "calibrated", "calibration voided", "calibrated"]);
      // Voiding the only calibration leaves the machine with no dates.
      const only = await make("CAL-V2");
      await recordCalibrationAction(only, { ...CAL, calibratedOn: "2026-01-01" });
      await voidCalibrationAction((await cals(only))[0].id, "It was a different machine");
      expect([(await row(only)).lastCalibratedOn, (await row(only)).nextDueOn]).toEqual([null, null]);
      expect(first.voidedAt).toBeNull();
    });

    it("takes the agency from the vendor list or as typed; an unknown vendor is refused", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("CAL-AG");
      await as(hodEnv);
      expect(await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-01-01", agencyVendorId: "00000000-0000-4000-8000-000000000000" })).toMatchObject({ ok: false, message: expect.stringMatching(/agency could not be found/) });
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-01-01", agencyVendorId: vendor, agencyName: "ignored" });
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-02-01", agencyName: "Typed Agency" });
      expect((await cals(id)).map((c) => [c.agencyVendorId, c.agencyName])).toEqual([[vendor, "Demo Calibration Labs"], [null, "Typed Agency"]]);
    });

    it("a due date can be set by hand, with a reason; the next calibration recorded works it out again", async () => {
      const { setManualDueAction, recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("CAL-SD");
      await as(hodEnv);
      expect(await setManualDueAction(id, "2027-03-31", "")).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect(await setManualDueAction(id, "31-03-2027", "From the schedule")).toMatchObject({ ok: false });
      expect((await setManualDueAction(id, "2027-03-31", "From the schedule ACDRI keeps")).ok).toBe(true);
      expect(await row(id)).toMatchObject({ nextDueOn: "2027-03-31", dueManual: true, dueReason: "From the schedule ACDRI keeps", lastCalibratedOn: null });
      expect((await history(id)).at(-1)).toMatchObject({ action: "due date set", reason: "From the schedule ACDRI keeps" });
      await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-10-01" });
      expect(await row(id)).toMatchObject({ nextDueOn: "2027-10-01", dueManual: false });
    });

    it("keeps every text to its limit, said in plain words", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("CAL-LIM");
      await as(hodEnv);
      const at = { ...CAL, calibratedOn: "2026-01-01" };
      expect(await recordCalibrationAction(id, { ...at, certificateNo: "c".repeat(41) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 40 characters/) });
      expect(await recordCalibrationAction(id, { ...at, agencyName: "a".repeat(121) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 120 characters/) });
      expect(await recordCalibrationAction(id, { ...at, nablRef: "n".repeat(121) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 120 characters/) });
      expect(await recordCalibrationAction(id, { ...at, notes: "x".repeat(2001) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 2,000 characters/) });
      expect(await cals(id)).toHaveLength(0);
    });

    it("a certificate opens for people who may see Maintenance only, and a company's certificate or a PO file cannot be attached", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("CAL-F");
      const [cert] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/crm/cert-b.pdf", fileName: "cert-b.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      const [po] = await db.insert(s.files).values({ kind: "PO", blobPath: "local/po/po-b.pdf", fileName: "po-b.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      await as(hodEnv);
      expect(await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-01-01", certificateFileId: po.id })).toMatchObject({ ok: false, message: expect.stringMatching(/certificate file could not be found/) });
      expect((await recordCalibrationAction(id, { ...CAL, calibratedOn: "2026-01-01", certificateFileId: cert.id })).ok).toBe(true);
      const opens = async (who: string) => mayOpenFile(db, await userFor(db, who), { id: cert.id, kind: "CRM" });
      expect(await opens(hodEnv)).toBe(true);
      expect(await opens(agm)).toBe(true);
      expect(await opens(support)).toBe(false);
      await setMaintenance(db, false);
      try {
        expect(await opens(admin)).toBe(false);
      } finally {
        await setMaintenance(db, true);
      }
    });
  });

  describe("who may record, void and set dates", () => {
    it("the HOD and Assistant Manager of the department, Purchase and Admin may; the Execution team, Customer Support and the AGM may not; an HOD only for their own department", async () => {
      const { recordCalibrationAction, voidCalibrationAction, setManualDueAction } = await import("@/lib/actions/maintenance-calibration");
      const env = await make("PERM-ENV");
      const ppf = await make("PERM-PPF", { deptCode: "PPF" });
      for (const [i, who] of [hodEnv, asstEnv, purchase, admin, sysAdmin].entries()) {
        await as(who);
        expect((await recordCalibrationAction(env, { ...CAL, calibratedOn: addDays(today, -(i + 1) * 40) })).ok, who).toBe(true);
      }
      const denied = /^You can only do this in your own departments/;
      await as(hodEnv);
      expect(await recordCalibrationAction(ppf, CAL)).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      expect(await setManualDueAction(ppf, "2027-01-01", "Not their department")).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      await as(asstEnv);
      expect(await recordCalibrationAction(ppf, CAL)).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      await as(purchase);
      const r = await recordCalibrationAction(ppf, CAL);
      expect(r.ok).toBe(true);
      const [c] = await cals(ppf);
      await as(hodEnv);
      expect(await voidCalibrationAction(c.id, "Not their department")).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      for (const who of [exec, support, agm]) {
        await as(who);
        const msg = /^You don't have permission/;
        expect(await recordCalibrationAction(env, CAL), who).toMatchObject({ ok: false, message: expect.stringMatching(msg) });
        expect(await voidCalibrationAction(c.id, "Not allowed at all"), who).toMatchObject({ ok: false, message: expect.stringMatching(msg) });
        expect(await setManualDueAction(env, "2027-01-01", "Not allowed at all"), who).toMatchObject({ ok: false, message: expect.stringMatching(msg) });
      }
      expect((await cals(ppf)).filter((x) => !x.voidedAt)).toHaveLength(1);
    });

    it("signed out or while Maintenance is switched off, nothing is recorded", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("OFF-CAL");
      await as(null);
      expect((await recordCalibrationAction(id, CAL)).ok).toBe(false);
      await as(hodEnv);
      await setMaintenance(db, false);
      try {
        expect(await recordCalibrationAction(id, CAL)).toMatchObject({ ok: false, message: expect.stringMatching(/Maintenance is switched off/) });
      } finally {
        await setMaintenance(db, true);
      }
      expect(await cals(id)).toHaveLength(0);
    });
  });

  describe("status colours, and Out of calibration by itself", () => {
    it("OK, due soon (the lead days in Settings) and overdue, worst first; a machine is due ON its due date and overdue the day after", async () => {
      const { getCalibrationDue } = await import("@/lib/maintenance-data");
      await setSettings({ calibrationLeadDays: 30 });
      const ids = {
        far: await make("ST-FAR"),
        soon: await make("ST-SOON"),
        edge: await make("ST-EDGE"),
        today: await make("ST-TODAY"),
        late: await make("ST-LATE"),
        nodate: await make("ST-NODATE"),
        none: await make("ST-NONE", { needsCalibration: false }),
      };
      const setDue = (id: string, d: string) => db.update(s.mntEquipment).set({ nextDueOn: d }).where(eq(s.mntEquipment.id, id));
      await setDue(ids.far, addDays(today, 31));
      await setDue(ids.soon, addDays(today, 10));
      await setDue(ids.edge, addDays(today, 30));
      await setDue(ids.today, today);
      await setDue(ids.late, addDays(today, -1));
      await as(hodEnv);
      const due = await getCalibrationDue();
      const state = (code: string) => due.rows.find((r) => r.equipmentId === code)?.cal.state;
      expect([state("ST-FAR"), state("ST-SOON"), state("ST-EDGE"), state("ST-TODAY"), state("ST-LATE"), state("ST-NODATE")]).toEqual(["OK", "DUE_SOON", "DUE_SOON", "DUE_SOON", "OVERDUE", "NO_DATE"]);
      expect(due.rows.find((r) => r.equipmentId === "ST-NONE")).toBeUndefined(); // needs no calibration: not on the list
      expect(due.rows.find((r) => r.equipmentId === "ST-TODAY")!.cal.label).toBe("Due today");
      expect(due.rows.find((r) => r.equipmentId === "ST-LATE")!.cal.label).toBe("Overdue by 1 day");
      const order = due.rows.map((r) => r.cal.state);
      expect(order).toEqual([...order].sort((a, b) => ["OVERDUE", "DUE_SOON", "NO_DATE", "OK"].indexOf(a) - ["OVERDUE", "DUE_SOON", "NO_DATE", "OK"].indexOf(b)));
      expect(due.counts.overdue).toBeGreaterThanOrEqual(1);
      // The lead days are the Settings ones.
      await setSettings({ calibrationLeadDays: 5 });
      const narrower = await getCalibrationDue();
      expect(narrower.rows.find((r) => r.equipmentId === "ST-SOON")!.cal.state).toBe("OK");
      expect(narrower.leadDays).toBe(5);
      await setSettings({ calibrationLeadDays: 30 });
      // Who may record from this list.
      expect(due.rows.find((r) => r.equipmentId === "ST-LATE")!.canCalibrate).toBe(true);
      await as(agm);
      expect((await getCalibrationDue()).rows.every((r) => !r.canCalibrate)).toBe(true);
    });

    it("overdue makes the machine Out of calibration by itself, at midnight India time; a new calibration puts it back; History says who", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const id = await make("AUTO-1");
      const due = addDays(today, 3);
      await db.update(s.mntEquipment).set({ nextDueOn: due }).where(eq(s.mntEquipment.id, id));
      // 22:30 on the due date in India: still in service. Half past midnight into the next day (India), 19:00 UTC: out of calibration.
      await syncStatuses(db, atIst(due, "22:30"));
      expect((await row(id)).status).toBe("IN_SERVICE");
      await syncStatuses(db, atIst(addDays(due, 1), "00:30"));
      expect((await row(id)).status).toBe("OUT_OF_CALIBRATION");
      expect((await history(id)).at(-1)).toMatchObject({ action: "status", byName: "System", byUserId: null });
      expect((await history(id)).at(-1)!.detail).toMatch(/from in service to out of calibration/i);
      // It does not change again, and no second History line is written.
      const lines = (await history(id)).length;
      await syncStatuses(db, atIst(addDays(due, 1), "12:00"));
      expect((await history(id)).length).toBe(lines);
      // A new calibration sets it back, done by a person.
      await as(hodEnv);
      expect((await recordCalibrationAction(id, { ...CAL, calibratedOn: today })).ok).toBe(true);
      expect((await row(id)).status).toBe("IN_SERVICE");
      expect((await history(id)).filter((h) => h.action === "status").at(-1)).toMatchObject({ byName: "Hari HOD-Env" });
      // The same through the 15-minute job.
      await db.update(s.mntEquipment).set({ nextDueOn: addDays(today, -2), status: "IN_SERVICE" }).where(eq(s.mntEquipment.id, id));
      const r = await maintenanceEvery15Minutes(db, atIst(today, "06:00"));
      expect(r.statusChanged).toBeGreaterThanOrEqual(1);
      expect((await row(id)).status).toBe("OUT_OF_CALIBRATION");
    });

    it("a machine retired or needing no calibration never becomes Out of calibration", async () => {
      const none = await make("AUTO-NONE", { needsCalibration: false });
      await db.update(s.mntEquipment).set({ nextDueOn: addDays(today, -40) }).where(eq(s.mntEquipment.id, none));
      await syncStatuses(db, atIst(today, "10:00"));
      expect((await row(none)).status).toBe("IN_SERVICE");
    });
  });

  describe("reminders", () => {
    let m1 = "";
    let m2 = "";
    let m3 = "";
    let mPpf = "";
    let mNobody = "";
    beforeAll(async () => {
      m1 = await make("REM-SOON");
      m2 = await make("REM-LATE");
      m3 = await make("REM-FAR");
      mPpf = await make("REM-PPF", { deptCode: "PPF" });
      // A department nobody is named for yet: the notice is never lost, so Purchase / Store / Maintenance hear it instead.
      await saveDeptPeople(db, "RPT", { head: null, assistants: [] });
      mNobody = await make("REM-NOBODY", { deptCode: "RPT" });
      const setDue = (id: string, d: string) => db.update(s.mntEquipment).set({ nextDueOn: d }).where(eq(s.mntEquipment.id, id));
      await setDue(m1, addDays(today, 10));
      await setDue(m2, addDays(today, -4));
      await setDue(m3, addDays(today, 200));
      await setDue(mPpf, addDays(today, 5));
      await setDue(mNobody, addDays(today, 3));
    });

    it("sends nothing before 09:00 India time", async () => {
      expect(await sendMaintenanceReminders(db, atIst(today, "08:59"))).toEqual({ calibration: 0, amc: 0, preventive: 0 });
      expect(await sendMaintenanceReminders(db, new Date(`${today}T03:29:00Z`))).toEqual({ calibration: 0, amc: 0, preventive: 0 }); // 08:59 in India
      expect(await bell(`maintenance:cal:${m1}:${today}`)).toHaveLength(0);
    });

    it("from 09:00: only the department's head and assistants hear about a machine due soon or overdue (Purchase / Store / Maintenance only when the department has neither), and nobody else", async () => {
      const r = await sendMaintenanceReminders(db, atIst(today, "09:00"));
      expect(r.calibration).toBeGreaterThanOrEqual(7);
      const who = async (id: string, day = today) => (await bell(`maintenance:cal:${id}:${day}`)).map((n) => n.userId).sort();
      expect(await who(m1)).toEqual([hodEnv, asstEnv].sort());
      expect(await who(m2)).toEqual([hodEnv, asstEnv].sort());
      expect(await who(mPpf)).toEqual([hodPpf]);
      expect(await who(mNobody)).toEqual([purchase, psmMember].sort());
      expect(await who(m3)).toEqual([]); // not due for a long time
      const [n] = await bell(`maintenance:cal:${m2}:${today}`);
      expect(n).toMatchObject({ kind: "maintenance", link: `/maintenance/machines/${m2}` });
      expect(n.title).toMatch(/REM-LATE: calibration overdue by 4 days/);
      expect(n.body).toMatch(/marked out of calibration/);
      const people = new Set((await db.select({ u: hrNotifications.userId }).from(hrNotifications).where(eq(hrNotifications.kind, "maintenance"))).map((x) => x.u));
      expect(people.has(support) || people.has(agm) || people.has(exec) || people.has(admin)).toBe(false);
    });

    it("sends once a day per machine: the job runs every 15 minutes and repeats nothing, then reminds again the next day", async () => {
      const before = (await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "maintenance"))).length;
      expect(await sendMaintenanceReminders(db, atIst(today, "09:15"))).toEqual({ calibration: 0, amc: 0, preventive: 0 });
      expect(await sendMaintenanceReminders(db, atIst(today, "17:45"))).toEqual({ calibration: 0, amc: 0, preventive: 0 });
      expect((await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "maintenance"))).length).toBe(before);
      const tomorrow = addDays(today, 1);
      const next = await sendMaintenanceReminders(db, atIst(tomorrow, "09:00"));
      expect(next.calibration).toBeGreaterThanOrEqual(7);
      expect(await bell(`maintenance:cal:${m2}:${tomorrow}`)).toHaveLength(2);
    });

    it("a machine that was calibrated, retired, or needs no calibration is not reminded about", async () => {
      const { recordCalibrationAction } = await import("@/lib/actions/maintenance-calibration");
      const { retireEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      const calibrated = await make("REM-DONE");
      const retired = await make("REM-RET");
      const noneNeeded = await make("REM-NONE", { needsCalibration: false });
      for (const id of [calibrated, retired, noneNeeded]) await db.update(s.mntEquipment).set({ nextDueOn: addDays(today, 2) }).where(eq(s.mntEquipment.id, id));
      await as(hodEnv);
      await recordCalibrationAction(calibrated, { ...CAL, calibratedOn: today });
      await as(purchase);
      await db.update(s.mntEquipment).set({ nextDueOn: addDays(today, 2) }).where(eq(s.mntEquipment.id, retired));
      await retireEquipmentAction(retired, "Sold to another firm");
      const day = addDays(today, 2);
      await sendMaintenanceReminders(db, atIst(day, "10:00"));
      for (const id of [calibrated, retired, noneNeeded]) expect(await bell(`maintenance:cal:${id}:${day}`), id).toHaveLength(0);
    });

    it("the 15-minute route runs the Maintenance step only while the module is on", async () => {
      const secret = "d".repeat(32);
      process.env.CRON_SECRET = secret;
      try {
        const { GET } = await import("@/app/api/cron/every-15-minutes/route");
        const call = async () => (await GET(new Request("http://erp.test/api/cron/every-15-minutes", { headers: { authorization: `Bearer ${secret}` } }))).json();
        expect(await call()).toMatchObject({ ok: true, maintenance: { statusChanged: expect.any(Number), preventiveRequests: expect.any(Number), reminders: { calibration: expect.any(Number) } } });
        const sent = (await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "maintenance"))).length;
        await setMaintenance(db, false);
        try {
          await db.update(s.mntEquipment).set({ nextDueOn: addDays(today, -9) }).where(eq(s.mntEquipment.id, m3));
          expect(await call()).toMatchObject({ ok: true, maintenance: "skipped: Maintenance is switched off" });
          expect((await db.select().from(hrNotifications).where(eq(hrNotifications.kind, "maintenance"))).length).toBe(sent);
          expect((await row(m3)).status).toBe("IN_SERVICE"); // no status change either
        } finally {
          await setMaintenance(db, true);
        }
        await db.update(s.mntEquipment).set({ nextDueOn: addDays(today, 200) }).where(eq(s.mntEquipment.id, m3));
      } finally {
        delete process.env.CRON_SECRET;
      }
    });
  });

  describe("Settings > Maintenance", () => {
    it("is Admin's: the pattern, the default interval, the reminder days, the prefix and the policy; each change is in History", async () => {
      const { saveMaintenanceSettingsAction } = await import("@/lib/actions/maintenance-settings");
      const { getMaintenanceSettingsPage } = await import("@/lib/maintenance-data");
      const good = { equipmentIdPattern: "XX/MC/{seq2}", requestPrefix: "MR", defaultIntervalMonths: 12, calibrationLeadDays: 30, amcLeadDays: 30, pmLeadDays: 7, hardBlockPolicy: "OFF" };
      await as(sysAdmin);
      expect((await saveMaintenanceSettingsAction({ ...good, hardBlockPolicy: "WARN", calibrationLeadDays: 45 })).ok).toBe(true);
      const page = await getMaintenanceSettingsPage();
      expect(page).toMatchObject({ equipmentIdPattern: "XX/MC/{seq2}", hardBlockPolicy: "WARN", calibrationLeadDays: 45 });
      expect(page.history[0]).toMatchObject({ action: "changed", by: "Sia System-Admin" });
      expect(page.history[0].detail).toMatch(/calibration reminder days: 30 to 45/);
      expect(page.history[0].detail).toMatch(/equipment ID pattern: empty to XX\/MC\/\{seq2\}/);
      expect(page.nextId).toMatch(/^XX\/MC\/\d{2}$/);
      expect((await saveMaintenanceSettingsAction({ ...good, equipmentIdPattern: "", hardBlockPolicy: "OFF" })).ok).toBe(true);
      expect((await getMaintenanceSettingsPage()).hardBlockPolicy).toBe("OFF");
    });

    it("checks every value and says what is wrong in plain words", async () => {
      const { saveMaintenanceSettingsAction } = await import("@/lib/actions/maintenance-settings");
      const good = { equipmentIdPattern: "", requestPrefix: "MR", defaultIntervalMonths: 12, calibrationLeadDays: 30, amcLeadDays: 30, pmLeadDays: 7, hardBlockPolicy: "OFF" };
      await as(sysAdmin);
      const bad = async (over: object, re: RegExp) => expect(await saveMaintenanceSettingsAction({ ...good, ...over })).toMatchObject({ ok: false, message: expect.stringMatching(re) });
      await bad({ equipmentIdPattern: "NO-NUMBER" }, /running number once/);
      await bad({ equipmentIdPattern: "A{seq2}{seq3}" }, /running number once/);
      await bad({ equipmentIdPattern: "A/{seq9}" }, /running number|braces/);
      await bad({ equipmentIdPattern: "x".repeat(61) }, /under 60 characters|running number/);
      await bad({ requestPrefix: "" }, /1 to 10 letters or digits/);
      await bad({ requestPrefix: "M-R" }, /1 to 10 letters or digits/);
      await bad({ defaultIntervalMonths: 0 }, /from 1 to 120/);
      await bad({ defaultIntervalMonths: 121 }, /from 1 to 120/);
      await bad({ defaultIntervalMonths: 1.5 }, /whole number/);
      await bad({ calibrationLeadDays: -1 }, /from 0 to 365/);
      await bad({ amcLeadDays: 366 }, /from 0 to 365/);
      await bad({ pmLeadDays: 400 }, /from 0 to 365/);
      await bad({ hardBlockPolicy: "MAYBE" }, /choose what happens/);
      expect((await getMntSettings(db)).hardBlockPolicy).toBe("OFF");
    });

    it("only the Admin role may open or save it (not even Level 10), and not while Maintenance is switched off", async () => {
      const { saveMaintenanceSettingsAction } = await import("@/lib/actions/maintenance-settings");
      const { getMaintenanceSettingsPage } = await import("@/lib/maintenance-data");
      const good = { equipmentIdPattern: "", requestPrefix: "MR", defaultIntervalMonths: 12, calibrationLeadDays: 30, amcLeadDays: 30, pmLeadDays: 7, hardBlockPolicy: "BLOCK" };
      for (const who of [hodEnv, purchase, admin, agm, support]) {
        await as(who);
        expect(await saveMaintenanceSettingsAction(good), who).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission/) });
        await expect(getMaintenanceSettingsPage()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      }
      expect((await getMntSettings(db)).hardBlockPolicy).toBe("OFF");
      await as(sysAdmin);
      await setMaintenance(db, false);
      try {
        await as(sysAdmin);
        expect(await saveMaintenanceSettingsAction(good)).toMatchObject({ ok: false });
        await expect(getMaintenanceSettingsPage()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      } finally {
        await setMaintenance(db, true);
      }
    });

    it("the starting values: no pattern, the hard-block policy Warn (a warning and a reason), the rest as ACDRI has not chosen", async () => {
      await db.delete(s.mntSettings);
      const fresh = await getMntSettings(db);
      expect(fresh).toMatchObject({ equipmentIdPattern: "", hardBlockPolicy: "WARN", defaultIntervalMonths: 12, calibrationLeadDays: 30, amcLeadDays: 30, pmLeadDays: 7, requestPrefix: "MR" });
    });
  });
});

