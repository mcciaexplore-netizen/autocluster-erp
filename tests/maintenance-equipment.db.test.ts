/**
 * Maintenance (Module 9), the equipment register, against a real database. Run it on its OWN test database, because database tests drop
 * and rebuild the one they use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_equipment npx vitest run --project db tests/maintenance-equipment.db.test.ts
 *
 * - add (the next ID from the pattern, or a typed one), a unique ID in any capitals, the pattern's shape, facilities (one machine each);
 * - change (a reason for a new ID or for calibration on/off), retire and bring back (never deleted, refused with open requests);
 * - import: the preview, the problems, only good rows saved, a department the person may not use, CSV and Excel, the template;
 * - permissions on every action and download, the department limit of an HOD, a switched-off module, length limits;
 * - a machine's photo opens only for people who may see Maintenance, and never by file kind alone.
 */
import { eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany, saveCertificate } from "@/db/crm-company-writer";
import { ensureFoundation } from "@/db/org-writer";
import { getMntSettings } from "@/db/maintenance-common";
import { raiseRequest, cancelRequest } from "@/db/maintenance-request-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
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

let hodEnv = "";
let hodPpf = "";
let asstEnv = "";
let purchase = "";
let admin = "";
let support = "";
let agm = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};

const FORM = { equipmentId: "", name: "Demo oven", deptCode: "ENV", makeModel: "", serialNo: "", location: "", purchaseDate: null, facilityId: null, notes: "", photoFileId: null, needsCalibration: true, intervalMonths: null };
const setPattern = async (p: string) => {
  await getMntSettings(db); // the settings row is made on first use
  await db.update(s.mntSettings).set({ equipmentIdPattern: p }).where(eq(s.mntSettings.id, 1));
};
const row = async (id: string) => (await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.id, id)))[0];
const history = async (id: string) => db.select().from(s.mntHistory).where(eq(s.mntHistory.entityId, id)).orderBy(s.mntHistory.id);
const csvFile = (text: string, name = "machines.csv") => {
  const f = new FormData();
  f.set("file", new File([text], name, { type: "text/csv" }));
  return f;
};

describe.skipIf(skip)("Maintenance: the equipment register (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    hodEnv = await person(db, "Hari HOD-Env");
    hodPpf = await person(db, "Hema HOD-Ppf");
    asstEnv = await person(db, "Anita Asst-Env");
    purchase = await person(db, "Pooja Purchase");
    admin = await person(db, "Alok Admin");
    support = await person(db, "Sunil Support");
    agm = await person(db, "Asha Agm");
    await giveLevel(db, hodEnv, 4);
    await giveLevel(db, hodPpf, 4);
    await giveLevel(db, asstEnv, 5);
    await giveLevel(db, purchase, 9);
    await giveLevel(db, admin, 10);
    await giveLevel(db, support, 1);
    await giveLevel(db, agm, 12);
    await inDepartment(db, hodEnv, "ENV");
    await inDepartment(db, hodPpf, "PPF");
    await inDepartment(db, asstEnv, "ENV");
    await setMaintenance(db, true);
  }, 240_000);
  afterAll(async () => {
    current = null;
    await pool.end();
  });

  describe("adding a machine", () => {
    it("takes the next ID from the pattern when none is typed, and checks a typed ID against the pattern", async () => {
      const { createEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      await setPattern("XX/MC/{seq2}");
      await as(purchase);
      const a = await createEquipmentAction({ ...FORM, name: "Demo oven" });
      const b = await createEquipmentAction({ ...FORM, name: "Demo press" });
      expect(a.ok && b.ok).toBe(true);
      if (!a.ok || !b.ok) return;
      expect((await row(a.data.id)).equipmentId).toBe("XX/MC/01");
      expect((await row(b.data.id)).equipmentId).toBe("XX/MC/02");
      const typed = await createEquipmentAction({ ...FORM, equipmentId: "XX/MC/10", name: "Demo balance" });
      expect(typed.ok).toBe(true);
      const bad = await createEquipmentAction({ ...FORM, equipmentId: "ABC-1", name: "Demo gauge" });
      expect(bad).toMatchObject({ ok: false, message: expect.stringMatching(/must look like XX\/MC\/00/) });
      // The next one carries on after the highest number used.
      const c = await createEquipmentAction({ ...FORM, name: "Demo meter" });
      expect(c.ok && (await row(c.data.id)).equipmentId).toBe("XX/MC/11");
      expect((await history(a.data.id))[0]).toMatchObject({ action: "added", byName: "Pooja Purchase" });
    });

    it("with no pattern an ID must be typed; letters, digits and . / - _ only", async () => {
      const { createEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      await setPattern("");
      await as(purchase);
      expect(await createEquipmentAction({ ...FORM, name: "Demo kiln" })).toMatchObject({ ok: false, message: expect.stringMatching(/write the equipment ID/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "bad id!", name: "Demo kiln" })).toMatchObject({ ok: false, message: expect.stringMatching(/Use letters, digits/) });
      expect((await createEquipmentAction({ ...FORM, equipmentId: "free-1", name: "Demo kiln" })).ok).toBe(true);
    });

    it("never uses an ID twice, whatever the capital letters", async () => {
      const { createEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      await as(purchase);
      expect(await createEquipmentAction({ ...FORM, equipmentId: "FREE-1", name: "Another" })).toMatchObject({ ok: false, message: expect.stringMatching(/already used/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "free-1", name: "Another" })).toMatchObject({ ok: false });
    });

    it("keeps names and notes to their limits, with the limit said in plain words", async () => {
      const { createEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      await as(purchase);
      expect(await createEquipmentAction({ ...FORM, equipmentId: "LIM-1", name: "n".repeat(121) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 120 characters/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "LIM-2", notes: "x".repeat(2001) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 2,000 characters/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "L".repeat(41) })).toMatchObject({ ok: false, message: expect.stringMatching(/under 40 characters/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "LIM-3", intervalMonths: 0 })).toMatchObject({ ok: false, message: expect.stringMatching(/1 to 120/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "LIM-4", purchaseDate: "31-12-2026" })).toMatchObject({ ok: false });
    });

    it("links a machine to a rate-card facility of its own department, one machine in service per facility; the rate is never copied", async () => {
      const { createEquipmentAction, retireEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      const [env] = await db.insert(s.quoteFacilities).values({ deptCode: "ENV", name: "Demo chamber", ratePerHour: "1234.00" }).returning({ id: s.quoteFacilities.id });
      const [ppf] = await db.insert(s.quoteFacilities).values({ deptCode: "PPF", name: "Demo press bed" }).returning({ id: s.quoteFacilities.id });
      await as(purchase);
      const a = await createEquipmentAction({ ...FORM, equipmentId: "FAC-1", name: "Demo chamber unit", facilityId: env.id });
      expect(a.ok).toBe(true);
      expect(await createEquipmentAction({ ...FORM, equipmentId: "FAC-2", facilityId: env.id })).toMatchObject({ ok: false, message: expect.stringMatching(/already belongs to machine FAC-1/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "FAC-3", facilityId: ppf.id })).toMatchObject({ ok: false, message: expect.stringMatching(/another department/) });
      expect(Object.keys(s.mntEquipment)).not.toContain("ratePerHour");
      // Once the first machine is retired the facility is free again.
      if (a.ok) await retireEquipmentAction(a.data.id, "Sold to another firm");
      expect((await createEquipmentAction({ ...FORM, equipmentId: "FAC-4", facilityId: env.id })).ok).toBe(true);
      expect((await db.select().from(s.quoteFacilities).where(eq(s.quoteFacilities.id, env.id)))[0].ratePerHour).toBe("1234.00");
    });
  });

  describe("changing, retiring and bringing back", () => {
    it("a new ID, or switching calibration off, needs a reason; other changes do not; History says who and why", async () => {
      const { createEquipmentAction, updateEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      await as(purchase);
      const made = await createEquipmentAction({ ...FORM, equipmentId: "CHG-1", name: "Demo scale" });
      if (!made.ok) throw new Error(made.message);
      const id = made.data.id;
      const same = { ...FORM, equipmentId: "CHG-1", name: "Demo scale", location: "Room 4" };
      expect((await updateEquipmentAction(id, same)).ok).toBe(true);
      expect(await updateEquipmentAction(id, { ...same, equipmentId: "CHG-2" })).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect(await updateEquipmentAction(id, { ...same, needsCalibration: false })).toMatchObject({ ok: false, message: expect.stringMatching(/write why/) });
      expect((await row(id)).equipmentId).toBe("CHG-1");
      expect((await updateEquipmentAction(id, { ...same, equipmentId: "CHG-2" }, "The tag on the machine was replaced")).ok).toBe(true);
      expect((await updateEquipmentAction(id, { ...same, equipmentId: "CHG-2", needsCalibration: false }, "It is only a stand, not an instrument")).ok).toBe(true);
      const r = await row(id);
      expect([r.equipmentId, r.needsCalibration, r.location]).toEqual(["CHG-2", false, "Room 4"]);
      const h = await history(id);
      expect(h.map((x) => x.action)).toEqual(["added", "changed", "changed", "changed"]);
      expect(h[2]).toMatchObject({ reason: "The tag on the machine was replaced", byName: "Pooja Purchase" });
      expect(h[2].detail).toMatch(/ID: CHG-1 to CHG-2/);
    });

    it("is never deleted: nothing exports a delete, retiring keeps the machine and its history, and it is refused while a request is open", async () => {
      const writer = await import("@/db/maintenance-equipment-writer");
      const actions = await import("@/lib/actions/maintenance-equipment");
      expect([...Object.keys(writer), ...Object.keys(actions)].filter((n) => /delete|remove/i.test(n))).toEqual([]);
      const { createEquipmentAction, retireEquipmentAction, reinstateEquipmentAction, updateEquipmentAction } = actions;
      await as(purchase);
      const made = await createEquipmentAction({ ...FORM, equipmentId: "RET-1", name: "Demo furnace" });
      if (!made.ok) throw new Error(made.message);
      const id = made.data.id;
      const req = await raiseRequest(db, purchase, { equipmentId: id, kind: "BREAKDOWN", problem: "It does not heat up", urgency: "NORMAL", noticedAt: null, machineDown: false });
      expect(await retireEquipmentAction(id, "No longer used here")).toMatchObject({ ok: false, message: expect.stringMatching(new RegExp(`still has open requests \\(${req.requestNo}\\)`)) });
      await cancelRequest(db, purchase, req.id, "Raised by mistake");
      expect(await retireEquipmentAction(id, "no")).toMatchObject({ ok: false });
      expect((await retireEquipmentAction(id, "No longer used in this department")).ok).toBe(true);
      const r = await row(id);
      expect([r.status, r.retiredReason, r.retiredByName]).toEqual(["RETIRED", "No longer used in this department", "Pooja Purchase"]);
      expect(await updateEquipmentAction(id, { ...FORM, equipmentId: "RET-1", name: "Changed" })).toMatchObject({ ok: false, message: expect.stringMatching(/retired/) });
      expect((await reinstateEquipmentAction(id, "It is used again from today")).ok).toBe(true);
      expect((await row(id)).status).toBe("IN_SERVICE");
      expect((await history(id)).map((x) => x.action)).toEqual(["added", "retired", "reinstated"]);
      // The database too: a machine with calibration history cannot be removed.
      await db.insert(s.mntCalibrations).values({ equipmentId: id, calibratedOn: "2026-01-10", nextDueOn: "2027-01-10", intervalMonths: 12 });
      await expect(db.delete(s.mntEquipment).where(eq(s.mntEquipment.id, id))).rejects.toThrow();
    });
  });

  describe("who may do what", () => {
    it("an HOD adds and changes machines of their own department only; every action checks it again", async () => {
      const { createEquipmentAction, updateEquipmentAction, retireEquipmentAction, reinstateEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      await as(hodEnv);
      const own = await createEquipmentAction({ ...FORM, equipmentId: "HOD-1", deptCode: "ENV", name: "Env machine" });
      expect(own.ok).toBe(true);
      expect(await createEquipmentAction({ ...FORM, equipmentId: "HOD-2", deptCode: "PPF", name: "Ppf machine" })).toMatchObject({ ok: false, message: expect.stringMatching(/^You can only do this in your own departments/) });
      await as(hodPpf);
      const ppf = await createEquipmentAction({ ...FORM, equipmentId: "HOD-3", deptCode: "PPF", name: "Ppf machine" });
      if (!own.ok || !ppf.ok) throw new Error("setup");
      await as(hodEnv);
      const denied = /^You can only do this in your own departments/;
      expect(await updateEquipmentAction(ppf.data.id, { ...FORM, equipmentId: "HOD-3", deptCode: "PPF", name: "Changed" })).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      expect(await updateEquipmentAction(own.data.id, { ...FORM, equipmentId: "HOD-1", deptCode: "PPF", name: "Moved away" })).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      expect(await retireEquipmentAction(ppf.data.id, "Not their machine at all")).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      expect(await reinstateEquipmentAction(ppf.data.id, "Not their machine at all")).toMatchObject({ ok: false });
      expect((await row(ppf.data.id)).status).toBe("IN_SERVICE");
      // Purchase (all departments) may.
      await as(purchase);
      expect((await updateEquipmentAction(ppf.data.id, { ...FORM, equipmentId: "HOD-3", deptCode: "PPF", name: "Ppf machine renamed" })).ok).toBe(true);
    });

    it("Customer Support and the AGM cannot add or change machines; an Assistant Manager can, for their own department only (Pratik's answer 4); the AGM can look", async () => {
      const { createEquipmentAction, updateEquipmentAction, retireEquipmentAction, previewEquipmentImportAction } = await import("@/lib/actions/maintenance-equipment");
      const { getEquipmentList } = await import("@/lib/maintenance-data");
      const [m] = await db.select().from(s.mntEquipment).limit(1);
      for (const who of [support, agm]) {
        await as(who);
        expect(await createEquipmentAction({ ...FORM, equipmentId: "NO-1" }), who).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission/) });
        expect(await updateEquipmentAction(m.id, { ...FORM, equipmentId: m.equipmentId }), who).toMatchObject({ ok: false });
        expect(await retireEquipmentAction(m.id, "Not allowed to do this"), who).toMatchObject({ ok: false });
        expect(await previewEquipmentImportAction(csvFile("Name,Department\nx,ENV")), who).toMatchObject({ ok: false });
      }
      // The Assistant Manager of ENV: adds and changes ENV machines (like a head of department), nothing in another department.
      await as(hodPpf);
      const other = await createEquipmentAction({ ...FORM, equipmentId: "ASM-OTHER", deptCode: "PPF", name: "Ppf machine of another department" });
      if (!other.ok) throw new Error("setup");
      await as(asstEnv);
      expect((await getEquipmentList()).can).toEqual({ add: true, import: true });
      const mine = await createEquipmentAction({ ...FORM, equipmentId: "ASM-1", deptCode: "ENV", name: "Assistant Manager's machine" });
      expect(mine.ok).toBe(true);
      if (!mine.ok) throw new Error("setup");
      expect((await updateEquipmentAction(mine.data.id, { ...FORM, equipmentId: "ASM-1", deptCode: "ENV", name: "Assistant Manager's machine, renamed" })).ok).toBe(true);
      const denied = /^You can only do this in your own departments/;
      expect(await createEquipmentAction({ ...FORM, equipmentId: "ASM-2", deptCode: "PPF", name: "Ppf machine" })).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      expect(await updateEquipmentAction(other.data.id, { ...FORM, equipmentId: "ASM-OTHER", deptCode: "PPF", name: "Changed" })).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      expect(await retireEquipmentAction(other.data.id, "Not their machine at all")).toMatchObject({ ok: false, message: expect.stringMatching(denied) });
      await as(agm);
      expect((await getEquipmentList()).rows.length).toBeGreaterThan(3);
      await as(support);
      await expect(getEquipmentList()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
    });

    it("signed out: refused; switched off: every action and every page is refused, and it works again when switched on", async () => {
      const { createEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      const { getEquipmentList, getEquipmentDetail } = await import("@/lib/maintenance-data");
      await as(null);
      expect((await createEquipmentAction({ ...FORM, equipmentId: "OFF-1" })).ok).toBe(false);
      await setMaintenance(db, false);
      try {
        await as(admin); // the Admin role holds every permission, but Maintenance's are taken away while it is off
        expect(await createEquipmentAction({ ...FORM, equipmentId: "OFF-1" })).toMatchObject({ ok: false });
        await expect(getEquipmentList()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
        const [m] = await db.select().from(s.mntEquipment).limit(1);
        await expect(getEquipmentDetail(m.id)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
        // Even a person who still holds the permission (a session read before the switch) is refused by the action itself.
        await setMaintenance(db, true);
        await as(purchase);
        await setMaintenance(db, false);
        expect(await createEquipmentAction({ ...FORM, equipmentId: "OFF-2" })).toMatchObject({ ok: false, message: expect.stringMatching(/Maintenance is switched off/) });
      } finally {
        await setMaintenance(db, true);
      }
      await as(purchase);
      expect((await createEquipmentAction({ ...FORM, equipmentId: "OFF-3", name: "Back on" })).ok).toBe(true);
    });

    it("the machine page tells each person what they may do with that machine", async () => {
      const { getEquipmentDetail } = await import("@/lib/maintenance-data");
      const [env] = await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.equipmentId, "HOD-1"));
      const [ppf] = await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.equipmentId, "HOD-3"));
      await as(hodEnv);
      expect((await getEquipmentDetail(env.id)).can).toEqual({ edit: true, calibrate: true, raise: true, manage: false });
      expect((await getEquipmentDetail(ppf.id)).can).toEqual({ edit: false, calibrate: false, raise: false, manage: false });
      expect((await getEquipmentDetail(ppf.id)).depts.map((d) => d.code).sort()).toEqual(["ENV", "PPF"]); // its own department, and the one this person may use
      expect((await getEquipmentDetail(env.id)).depts.map((d) => d.code)).toEqual(["ENV"]);
      await as(purchase);
      expect((await getEquipmentDetail(ppf.id)).can).toEqual({ edit: true, calibrate: true, raise: false, manage: true });
      await expect(getEquipmentDetail("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
      await expect(getEquipmentDetail("not-an-id")).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    });
  });

  describe("importing from Excel or CSV", () => {
    it("previews every row with its problems in plain words, and saves only the good rows", async () => {
      const { previewEquipmentImportAction, importEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      await setPattern("IMP/{seq2}");
      await as(purchase);
      const csv = [
        "Equipment ID,Name,Department,Make and model,Purchase date,Calibration needed,Last calibrated on,Calibration due on",
        ",Import oven,ENV,Make A,05-03-2024,Yes,10-06-2026,",
        "IMP/20,Import press,Environmental Testing,,,No,,",
        "IMP/20,Duplicate id,ENV,,,,,",
        ",,ENV,,,,,",
        ",Wrong dept,ZZZ,,,,,",
        ",Bad date,ENV,,31-02-2026,,,",
        ",Needs none but dated,ENV,,,No,01-01-2026,",
      ].join("\n");
      const p = await previewEquipmentImportAction(csvFile(csv));
      if (!p.ok) throw new Error(p.message);
      expect(p.data.rows.map((r) => r.ok)).toEqual([true, true, false, false, false, false, false]);
      const problems = p.data.rows.flatMap((r) => r.problems).join("\n");
      expect(problems).toMatch(/the equipment ID IMP\/20 is already used/);
      expect(problems).toMatch(/the name is empty/);
      expect(problems).toMatch(/department "ZZZ" is not one of the departments/);
      expect(problems).toMatch(/is not a date/);
      expect(problems).toMatch(/needs no calibration cannot have calibration dates/);
      expect(p.data.rows[0]).toMatchObject({ equipmentId: "IMP/01", dept: "ENV" });
      // Preview saved nothing.
      expect(await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.name, "Import oven"))).toHaveLength(0);
      const r = await importEquipmentAction(
        p.data.rows.filter((x) => x.ok).map((x) => ({ rowNo: x.rowNo, raw: x.raw })),
        p.data.fileName,
      );
      expect(r).toMatchObject({ ok: true, data: { added: 2 } });
      const oven = (await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.name, "Import oven")))[0];
      expect([oven.equipmentId, oven.purchaseDate, oven.lastCalibratedOn, oven.nextDueOn]).toEqual(["IMP/01", "2024-03-05", "2026-06-10", "2027-06-10"]);
      expect((await db.select().from(s.mntCalibrations).where(eq(s.mntCalibrations.equipmentId, oven.id))).map((c) => [c.calibratedOn, c.nextDueOn])).toEqual([["2026-06-10", "2027-06-10"]]);
      expect((await history(oven.id))[0].detail).toMatch(/^Imported from machines\.csv/);
      // Sending the same rows again: the IDs are now taken, so nothing is imported twice.
      const again = await importEquipmentAction(p.data.rows.filter((x) => x.ok).map((x) => ({ rowNo: x.rowNo, raw: x.raw })), "machines.csv");
      expect(again).toMatchObject({ ok: true });
      const names = (await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.name, "Import oven"))).length;
      expect(names).toBe(2); // the first row had no ID typed, so it got the next number; the typed one was refused
    });

    it("importing re-checks every row itself, and refuses rows in a department the person may not use", async () => {
      const { importEquipmentAction, previewEquipmentImportAction } = await import("@/lib/actions/maintenance-equipment");
      await setPattern("");
      await as(hodEnv);
      const rows = [
        { rowNo: 2, raw: { equipmentId: "HI-1", name: "Own dept", dept: "ENV" } },
        { rowNo: 3, raw: { equipmentId: "HI-2", name: "Other dept", dept: "PPF" } },
      ];
      const r = await importEquipmentAction(rows, "hand.csv");
      expect(r).toMatchObject({ ok: true, data: { added: 1 } });
      expect((await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.equipmentId, "HI-2"))).length).toBe(0);
      const p = await previewEquipmentImportAction(csvFile("Name,Department,Equipment ID\nOther dept,PPF,HI-9"));
      expect(p.ok && p.data.rows[0].problems[0]).toMatch(/You can only do this in your own departments/);
      expect(await importEquipmentAction([{ rowNo: 2, raw: { equipmentId: "HI-9", name: "Other dept", dept: "PPF" } }], "hand.csv")).toMatchObject({ ok: false, message: expect.stringMatching(/None of these rows/) });
      expect(await importEquipmentAction([], "hand.csv")).toMatchObject({ ok: false });
    });

    it("reads an Excel file (the template filled in), skips its example row, and refuses a file without the required columns", async () => {
      const { previewEquipmentImportAction, equipmentProblemRowsAction } = await import("@/lib/actions/maintenance-equipment");
      const { GET } = await import("@/app/api/maintenance/import-template/route");
      await as(purchase);
      const res = await GET();
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Disposition")).toMatch(/Machines-import-template\.xlsx/);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes.buffer as ArrayBuffer);
      expect(wb.worksheets.map((w) => w.name)).toEqual(["Machines", "How to fill", "Lists"]);
      const ws = wb.getWorksheet("Machines")!;
      expect(ws.getRow(1).getCell(2).value).toBe("Name *");
      ws.addRow(["XL-1", "Excel machine", "ENV", "", "", "", "20-01-2026", "Yes", "6", "", "", "", "A note"]);
      const f = new FormData();
      f.set("file", new File([new Uint8Array(await wb.xlsx.writeBuffer())], "filled.xlsx"));
      const p = await previewEquipmentImportAction(f);
      if (!p.ok) throw new Error(p.message);
      expect(p.data.skippedExample).toBe(true);
      expect(p.data.rows).toHaveLength(1);
      expect(p.data.rows[0]).toMatchObject({ ok: true, equipmentId: "XL-1", rowNo: 3 });
      // The problem rows come back as an Excel file with the problems listed.
      const bad = await equipmentProblemRowsAction([{ rowNo: 5, raw: { name: "No dept" } }]);
      if (!bad.ok) throw new Error(bad.message);
      const wb2 = new ExcelJS.Workbook();
      await wb2.xlsx.load(Buffer.from(bad.data.base64, "base64") as unknown as ArrayBuffer);
      expect(String(wb2.worksheets[0].getRow(2).getCell(14).value)).toMatch(/Was row 5: the department is empty/);
      // Not a file, wrong type, missing columns, only the example row, too many rows.
      expect(await previewEquipmentImportAction(new FormData())).toMatchObject({ ok: false, message: expect.stringMatching(/choose the filled-in/) });
      expect(await previewEquipmentImportAction(csvFile("x", "notes.txt"))).toMatchObject({ ok: false, message: expect.stringMatching(/\.xlsx.*\.csv/) });
      expect(await previewEquipmentImportAction(csvFile("Make and model\nA"))).toMatchObject({ ok: false, message: expect.stringMatching(/required columns are missing: Name, Department/) });
      expect(await previewEquipmentImportAction(csvFile("Name,Department\n"))).toMatchObject({ ok: false, message: expect.stringMatching(/No machines were found/) });
      const many = ["Name,Department", ...Array.from({ length: 501 }, (_, i) => `M${i},ENV`)].join("\n");
      expect(await previewEquipmentImportAction(csvFile(many))).toMatchObject({ ok: false, message: expect.stringMatching(/at most 500/) });
    });

    it("the template download is for people who may add machines, and not while Maintenance is off", async () => {
      const { GET } = await import("@/app/api/maintenance/import-template/route");
      for (const who of [support, agm]) {
        await as(who);
        expect((await GET()).status, who).toBe(403);
      }
      await as(asstEnv); // an Assistant Manager may add machines since Pratik's answer 4, so the template is theirs too
      expect((await GET()).status).toBe(200);
      await as(null);
      expect((await GET()).status).toBe(401);
      await as(hodEnv);
      expect((await GET()).status).toBe(200);
      await setMaintenance(db, false);
      try {
        await as(admin);
        expect((await GET()).status).toBe(403);
      } finally {
        await setMaintenance(db, true);
      }
    });
  });

  describe("a machine's photo", () => {
    it("opens for people who may see Maintenance, not for others, and a file Maintenance does not keep is never opened by a Maintenance permission", async () => {
      const { createEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      const [photo] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/crm/photo.jpg", fileName: "photo.jpg", size: 10, mime: "image/jpeg" }).returning({ id: s.files.id });
      const [loose] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/crm/loose.jpg", fileName: "loose.jpg", size: 10, mime: "image/jpeg" }).returning({ id: s.files.id });
      await as(purchase);
      expect((await createEquipmentAction({ ...FORM, equipmentId: "PH-1", name: "With photo", photoFileId: photo.id })).ok).toBe(true);
      const can = async (who: string, id: string) => {
        const u = await userFor(db, who);
        return mayOpenFile(db, u, { id, kind: "CRM" });
      };
      expect(await can(hodEnv, photo.id)).toBe(true);
      expect(await can(agm, photo.id)).toBe(true);
      expect(await can(support, photo.id)).toBe(false); // Customer Support sees the CRM, not Maintenance
      expect(await can(hodEnv, loose.id)).toBe(false);
      expect(await can(purchase, loose.id)).toBe(false);
      // While Maintenance is off nobody opens it through Maintenance.
      await setMaintenance(db, false);
      try {
        expect(await can(admin, photo.id)).toBe(false);
      } finally {
        await setMaintenance(db, true);
      }
    });

    it("refuses a company's NDA or certificate file, a file that is not a CRM upload, and one that is not there", async () => {
      const { createEquipmentAction } = await import("@/lib/actions/maintenance-equipment");
      const co = await createCompany(db, { name: "Demo Works Pvt Ltd", addressLine1: "Plot 1, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: false });
      const [cert] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/crm/cert.pdf", fileName: "cert.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      const [po] = await db.insert(s.files).values({ kind: "PO", blobPath: "local/po/po.pdf", fileName: "po.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id });
      await as(purchase);
      expect(await createEquipmentAction({ ...FORM, equipmentId: "PH-2", photoFileId: po.id })).toMatchObject({ ok: false, message: expect.stringMatching(/could not be found/) });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "PH-3", photoFileId: "00000000-0000-4000-8000-000000000000" })).toMatchObject({ ok: false, message: expect.stringMatching(/could not be found/) });
      await saveCertificate(db, co.id, null, { kind: "MSME", number: "DEMO-0001", issuedOn: null, expiresOn: null, fileId: cert.id, note: null });
      expect(await createEquipmentAction({ ...FORM, equipmentId: "PH-4", photoFileId: cert.id })).toMatchObject({ ok: false, message: expect.stringMatching(/NDA or certificate file cannot be used/) });
    });
  });
});
