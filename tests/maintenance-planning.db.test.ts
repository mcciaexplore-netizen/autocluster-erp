/**
 * Maintenance on the Planning board (Pratik's answer 5 for Module 9), against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_planning npx vitest run --project db tests/maintenance-planning.db.test.ts
 *
 * - a Planning machine whose code is a register machine's equipment ID gets a "calibration due" warning when the calibration is due
 *   soon or overdue; a machine in date, a retired one, one with no link, or Maintenance switched off gets nothing (it is never hidden);
 * - booking time on it is always possible under Off and Warn; under Block it is refused from the day the calibration is overdue.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { bookTime } from "@/db/booking-writer";
import { getMntSettings } from "@/db/maintenance-common";
import { planningCalibration } from "@/db/maintenance-planning-link";
import { createMachine } from "@/db/machine-writer";
import { addPurchaseOrder } from "@/db/po-writer";
import * as s from "@/db/schema";
import { changeQuotationStatus } from "@/db/ticket-writer";
import { istAt } from "@/lib/planning/hours";
import { EMPTY_MACHINE_FORM } from "@/lib/validation/planning";
import { freshDemoData, makeQuote, testDb, ticketsOf } from "./helpers";
import { setMaintenance } from "./maintenance-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
afterAll(async () => {
  await pool.end();
});
const at = (date: string, time: string) => istAt(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
const NOW = at("2026-11-27", "09:00"); // Friday
const TODAY = "2026-11-27";
const CODE = "PL/MC/01";

const setPolicy = async (hardBlockPolicy: "OFF" | "WARN" | "BLOCK") => {
  await getMntSettings(db);
  await db.update(s.mntSettings).set({ hardBlockPolicy }).where(eq(s.mntSettings.id, 1));
};
const register = async (nextDueOn: string | null, extra: Partial<typeof s.mntEquipment.$inferInsert> = {}) => {
  await db.delete(s.mntEquipment).where(eq(s.mntEquipment.equipmentId, CODE.toLowerCase()));
  await db.insert(s.mntEquipment).values({ equipmentId: CODE.toLowerCase(), name: "Demo VMC", deptCode: "PPF", nextDueOn, ...extra });
};
async function aJob() {
  const q = await makeQuote(db, "Demo Auto Components", [{ name: "5-axis machining", q: { hours: 4 } }]);
  await changeQuotationStatus(db, q.id, "ACCEPTED", TODAY);
  const [t] = await ticketsOf(db, q.id);
  const [job] = (await db.select().from(s.jobs)).filter((j) => j.ticketId === t.id);
  await addPurchaseOrder(db, { ticketIds: [t.id], poNumber: `PO-${t.id.slice(0, 6)}`, poDate: TODAY, poAmountPaise: 100_00, fileId: null, notes: null }, TODAY);
  return job;
}

describe.skipIf(skip)("Maintenance on the Planning board (database)", () => {
  let machine: { id: string; code: string; name: string };
  beforeEach(async () => {
    await freshDemoData(db);
    await setMaintenance(db, true);
    const m = await createMachine(db, { ...EMPTY_MACHINE_FORM, name: "5-Axis VMC", code: CODE, deptCode: "PPF" });
    machine = { id: m.id, code: m.code, name: m.name };
  });

  it("warns on a machine whose calibration is due soon or overdue, matching the equipment ID ignoring capital letters", async () => {
    await register("2026-12-10");
    expect((await planningCalibration(db, [machine], TODAY)).get(machine.id)).toMatchObject({ equipmentId: CODE.toLowerCase(), state: "DUE_SOON", label: "Calibration due in 13 days", dueOn: "2026-12-10", blocks: false });
    await register("2026-11-20");
    expect((await planningCalibration(db, [machine], TODAY)).get(machine.id)).toMatchObject({ state: "OVERDUE", label: "Calibration overdue by 7 days", blocks: false });
    await register(TODAY);
    expect((await planningCalibration(db, [machine], TODAY)).get(machine.id)).toMatchObject({ state: "DUE_SOON", label: "Calibration due today" });
  });

  it("shows nothing for a machine in date, with no due date, retired, not needing calibration, or with no register machine, and while Maintenance is off", async () => {
    await register("2027-06-01");
    expect((await planningCalibration(db, [machine], TODAY)).size).toBe(0);
    await register(null);
    expect((await planningCalibration(db, [machine], TODAY)).size).toBe(0);
    await register("2026-11-20", { status: "RETIRED" });
    expect((await planningCalibration(db, [machine], TODAY)).size).toBe(0);
    await register("2026-11-20", { needsCalibration: false });
    expect((await planningCalibration(db, [machine], TODAY)).size).toBe(0);
    await register("2026-11-20");
    expect((await planningCalibration(db, [{ id: machine.id, code: "MC-77" }], TODAY)).size).toBe(0);
    await setMaintenance(db, false);
    expect((await planningCalibration(db, [machine], TODAY)).size).toBe(0);
  });

  it("books under Off and Warn even when the calibration is overdue; Block refuses from the day it is overdue, and only then", async () => {
    await register("2026-11-29"); // due Sunday: overdue from Monday 30 Nov
    const job = await aJob();
    for (const policy of ["OFF", "WARN"] as const) {
      await setPolicy(policy);
      const r = await bookTime(db, { jobId: job.id, machineId: machine.id, start: at("2026-11-30", "10:00"), hours: 1 }, { now: NOW });
      await db.delete(s.jobBookings).where(eq(s.jobBookings.id, r.booking.id));
    }
    await setPolicy("BLOCK");
    expect((await planningCalibration(db, [machine], at("2026-11-30", "10:00").toISOString().slice(0, 10))).get(machine.id)?.blocks).toBe(true);
    await expect(bookTime(db, { jobId: job.id, machineId: machine.id, start: at("2026-11-30", "10:00"), hours: 1 }, { now: NOW })).rejects.toThrow(/out of calibration on 30 Nov 2026/);
    // Still in date on the day: nothing is refused.
    await expect(bookTime(db, { jobId: job.id, machineId: machine.id, start: at("2026-11-27", "15:00"), hours: 1 }, { now: NOW })).resolves.toBeTruthy();
  });
});
