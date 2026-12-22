/**
 * The Maintenance demo (Module 9): made-up machines in every status, requests, preventive tasks and AMC contracts, loaded by the module demo
 * loader (scripts/demo-maintenance.ts). Safe to run again, with a dry run, like every module demo (scripts/demo-kit.ts):
 *  - a dry run writes nothing (it runs on a read-only session here) and says what it would add;
 *  - the first load tells the story each machine is there to tell; applied twice, the second run changes not one row of any table;
 *  - it finds machines by ID, requests by description and contracts by number, and leaves everything it did not make as it is.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:5432/acdri_test_mnt_demo npx vitest run --project db tests/demo-maintenance.db.test.ts
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type DB } from "@/db/client";
import { setUpDemoUsers } from "@/db/demo-users";
import { createEquipment } from "@/db/maintenance-equipment-writer";
import * as s from "@/db/schema";
import { createAuth } from "@/lib/auth/better-auth";
import { amcStatus } from "@/lib/maintenance/amc";
import { calibrationStatus } from "@/lib/maintenance/calibration";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { loadModuleDemos } from "@/scripts/demo-modules";
import { clearWipeLeftovers, TEST_DB_URL, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
vi.mock("@/db", () => ({ db }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => null }));

/** A second connection that can only read: every connection is made read-only before anything runs on it. */
const roPool = createPool(TEST_DB_URL, 2);
roPool.on("connect", (client) => void client.query("set default_transaction_read_only = on"));
const roDb: DB = createDb(roPool);

/** A fingerprint of every table: its row count and a hash of all its rows. Equal fingerprints mean not one row changed. */
async function fingerprint(d: DB): Promise<Record<string, string>> {
  const tables = (await d.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' order by 1`)).rows;
  const out: Record<string, string> = {};
  for (const { tablename } of tables) {
    const r = await d.execute<{ n: string; h: string }>(sql.raw(`select count(*)::text as n, md5(coalesce(string_agg(x::text, ',' order by x::text), '')) as h from "${tablename}" x`));
    out[tablename] = `${r.rows[0].n}|${r.rows[0].h}`;
  }
  return out;
}
const changedTables = (a: Record<string, string>, b: Record<string, string>) => Object.keys(b).filter((k) => a[k] !== b[k]);
const quiet = () => {};
const today = todayInIndia();
const machine = async (code: string) => (await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.equipmentId, code)))[0];

afterAll(async () => {
  delete process.env.DEMO_MODE;
  await roPool.end();
  await pool.end();
});

describe.skipIf(skip)("the Maintenance demo loader", () => {
  let loaded: Record<string, string>;
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN; // never upload from tests
    process.env.DEMO_MODE = "true";
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx); // settings an earlier test file left set (Issues #73, #74)
      await tx.delete(s.mntSettings); // no Settings > Maintenance row yet, as on a new database (an earlier test file may have saved another policy)
      await loadDemoData(tx, { quiet: true, orders: { blobFolder: "local" }, crm: true, inventory: true, planning: true });
    });
    await setUpDemoUsers(db, createAuth(db), { now: new Date("2026-12-20T06:00:00Z") });
  }, 300_000);

  it("a dry run on a database without the Maintenance demo writes nothing and says what it would add", async () => {
    const before = await fingerprint(db);
    const lines: string[] = [];
    const run = await loadModuleDemos(roDb, TEST_DB_URL, (m) => lines.push(m), { dryRun: true });
    expect(await fingerprint(db)).toEqual(before);
    expect(run.counts.added).toBe(0);
    expect(lines.some((l) => /WOULD ADD .*machine DEMO\/MC\/03/.test(l))).toBe(true);
    expect(lines.some((l) => /WOULD ADD .*AMC contract DEMO-AMC-01/.test(l))).toBe(true);
    expect(run.stateOf("maintenance:machine:DEMO/MC/01")).toBe("would-add");
    expect(lines.join("\n")).not.toMatch(/Maintenance demo skipped/);
  }, 120_000);

  it("a first load adds machines in every status, each telling its story", async () => {
    const lines: string[] = [];
    const run = await loadModuleDemos(db, TEST_DB_URL, (m) => lines.push(m), { fresh: true });
    expect(lines.join("\n")).not.toMatch(/Maintenance demo skipped/);
    expect(run.stateOf("maintenance:machine:DEMO/MC/01")).toBe("added");
    const all = await db.select().from(s.mntEquipment);
    expect(all.filter((m) => m.equipmentId.startsWith("DEMO/MC/"))).toHaveLength(7);
    for (const m of all) expect(m.name.startsWith("Demo ")).toBe(true); // every machine is plainly made up

    const lead = 30;
    const cal = (m: typeof all[number]) => calibrationStatus({ needsCalibration: m.needsCalibration, status: m.status as never, nextDueOn: m.nextDueOn }, today, lead);
    const m1 = await machine("DEMO/MC/01");
    const m2 = await machine("DEMO/MC/02");
    const m3 = await machine("DEMO/MC/03");
    const m4 = await machine("DEMO/MC/04");
    const m5 = await machine("DEMO/MC/05");
    const m6 = await machine("DEMO/MC/06");
    const m7 = await machine("DEMO/MC/07");
    expect([m1.status, cal(m1).state]).toEqual(["IN_SERVICE", "OK"]);
    expect([m2.status, cal(m2).state]).toEqual(["IN_SERVICE", "DUE_SOON"]);
    expect([m3.status, cal(m3).state]).toEqual(["OUT_OF_CALIBRATION", "OVERDUE"]);
    expect(m4.status).toBe("UNDER_MAINTENANCE");
    expect([m5.status, m5.dueManual, m5.lastCalibratedOn]).toEqual(["IN_SERVICE", true, null]);
    expect(m5.dueReason).toMatch(/^Demo: /);
    expect(m6.status).toBe("RETIRED");
    expect([m7.status, m7.needsCalibration]).toEqual(["IN_SERVICE", false]);
    // Calibrations are in the history, with a made-up certificate number and a made-up agency.
    const certs = await db.select().from(s.mntCalibrations);
    expect(certs.map((c) => c.certificateNo).sort()).toEqual(["DEMO-CERT-0001", "DEMO-CERT-0002", "DEMO-CERT-0003", "DEMO-CERT-0004"]);
    expect(new Set(certs.map((c) => c.agencyName))).toEqual(new Set(["Demo Service Co"]));
    // The Lab demo's rate-card machines are the register's too, when they are there.
    const linked = all.filter((m) => m.facilityId);
    expect(linked.map((m) => m.equipmentId).sort()).toEqual(["DEMO/MC/02", "DEMO/MC/03"]);
    // The loader left Settings > Maintenance as ACDRI has it: no ID pattern, the hard-block policy at its starting value, Warn.
    const [set] = await db.select().from(s.mntSettings);
    expect([set?.equipmentIdPattern ?? "", set?.hardBlockPolicy ?? "WARN"]).toEqual(["", "WARN"]);
  }, 300_000);

  it("the requests are open, in progress, done and cancelled; the machine that was down has its time logged; a period is planned; tasks are set", async () => {
    const reqs = await db.select().from(s.mntRequests);
    const by = (text: string) => reqs.find((r) => r.problem.includes(text))!;
    expect(by("overheating alarm")).toMatchObject({ status: "IN_PROGRESS", urgency: "URGENT", machineDown: true, assignedToName: "Sanjay More", raisedByName: "Suresh Nair", kind: "BREAKDOWN" });
    expect(by("overheating alarm").actionTaken).toMatch(/waiting for a spare/);
    expect(by("moves unevenly")).toMatchObject({ status: "OPEN", assignedTo: null, kind: "MAINTENANCE", raisedByName: "Priya Shah" });
    expect(by("door does not seal")).toMatchObject({ status: "DONE", closedByName: "Arjun Mehta", vendorName: "Demo Service Co" });
    expect(by("door does not seal").fixedAt).not.toBeNull();
    expect(by("lid light")).toMatchObject({ status: "CANCELLED", cancelReason: "Demo: raised twice by mistake" });
    expect(new Set(reqs.map((r) => r.requestNo)).size).toBe(reqs.length);
    const down = await db.select().from(s.mntDowntime);
    const m4 = await machine("DEMO/MC/04");
    const m7 = await machine("DEMO/MC/07");
    const m5 = await machine("DEMO/MC/05");
    expect(down.filter((d) => d.equipmentId === m4.id && d.endsAt === null)).toHaveLength(1); // still down
    const closed = down.filter((d) => d.equipmentId === m7.id);
    expect(closed).toHaveLength(1);
    expect(closed[0].endsAt!.getTime()).toBeGreaterThan(closed[0].startsAt.getTime()); // the time it was down is logged
    const planned = down.filter((d) => d.equipmentId === m5.id);
    expect(planned).toHaveLength(1);
    expect(planned[0].startsAt.getTime()).toBeGreaterThan(Date.now());
    const tasks = await db.select().from(s.mntPmSchedules);
    expect(tasks.map((t) => t.title).sort()).toEqual(["Clean the dust filters", "Lubricate the crosshead guides"]);
    expect(tasks.every((t) => t.isActive && t.nextDueOn > today)).toBe(true);
  });

  it("the contracts: one ending soon, one with most of its period left; the machines, the departments and the visits follow", async () => {
    const amcs = await db.select().from(s.mntAmcs);
    const a1 = amcs.find((a) => a.contractNo === "DEMO-AMC-01")!;
    const a2 = amcs.find((a) => a.contractNo === "DEMO-AMC-02")!;
    expect(amcStatus(a1, today, 30).state).toBe("ENDING_SOON");
    expect(amcStatus(a2, today, 30).state).toBe("ACTIVE");
    expect([a1.amount, a2.amount]).toEqual(["180000.00", "95000.50"]);
    const covers = async (id: string) => (await db.select({ c: s.mntEquipment.equipmentId }).from(s.mntAmcMachines).innerJoin(s.mntEquipment, eq(s.mntEquipment.id, s.mntAmcMachines.equipmentId)).where(eq(s.mntAmcMachines.amcId, id))).map((r) => r.c).sort();
    expect(await covers(a1.id)).toEqual(["DEMO/MC/01", "DEMO/MC/02", "DEMO/MC/03"]);
    expect(await covers(a2.id)).toEqual(["DEMO/MC/04", "DEMO/MC/05"]);
    const visits = await db.select().from(s.mntAmcVisits);
    expect(visits.filter((v) => v.amcId === a1.id)).toHaveLength(2);
    expect(visits.filter((v) => v.amcId === a2.id)).toHaveLength(1);
    expect(visits.every((v) => v.visitedOn >= addDays(today, -400) && v.visitedOn <= today)).toBe(true);
    const names = (await db.select({ n: s.vendors.name }).from(s.vendors)).map((v) => v.n);
    expect(names).toEqual(expect.arrayContaining(["Demo Service Co", "Demo Maintenance Partners"]));
  });

  it("run again (top-up): nothing is added and not one row of any table changes, even beside rows that are not the demo's", async () => {
    // A machine a real user made, which the loader must leave exactly as it is.
    const mine = await createEquipment(db, (await db.select().from(s.appUsers).where(eq(s.appUsers.fullName, "Arjun Mehta")))[0].id, {
      equipmentId: "OWN-1", name: "Our own test machine", deptCode: "ENV", makeModel: "", serialNo: "", location: "", purchaseDate: null, facilityId: null, notes: "", photoFileId: null, needsCalibration: false, intervalMonths: null,
    });
    // And a demo machine renamed by hand: found by its ID, not touched.
    await db.update(s.mntEquipment).set({ name: "Demo Universal Testing Machine (renamed)" }).where(eq(s.mntEquipment.equipmentId, "DEMO/MC/01"));
    loaded = await fingerprint(db);
    const lines: string[] = [];
    const run = await loadModuleDemos(db, TEST_DB_URL, (m) => lines.push(m), {});
    expect(run.counts.added).toBe(0);
    expect(changedTables(loaded, await fingerprint(db))).toEqual([]);
    expect((await machine("DEMO/MC/01")).name).toBe("Demo Universal Testing Machine (renamed)");
    expect((await db.select().from(s.mntEquipment).where(eq(s.mntEquipment.id, mine.id)))[0].name).toBe("Our own test machine");
    expect(lines.filter((l) => /skipped/i.test(l) && /Maintenance/.test(l))).toEqual([]);
    loaded = await fingerprint(db);
    const again = await loadModuleDemos(db, TEST_DB_URL, quiet, {});
    expect(again.counts.added).toBe(0);
    expect(await fingerprint(db)).toEqual(loaded);
  }, 300_000);

  it("a dry run on the loaded database finds nothing to add and writes nothing", async () => {
    const run = await loadModuleDemos(roDb, TEST_DB_URL, quiet, { dryRun: true });
    expect(run.counts.wouldAdd).toBe(0);
    expect(await fingerprint(db)).toEqual(loaded);
  }, 120_000);

  it("a database the Maintenance SQL has not been applied to is skipped with a plain line, not a crash", async () => {
    await db.execute(sql`alter table mnt_equipment rename to mnt_equipment_hidden`);
    try {
      const lines: string[] = [];
      const run = await loadModuleDemos(roDb, TEST_DB_URL, (m) => lines.push(m), { dryRun: true });
      expect(lines.some((l) => /Maintenance demo \(the Maintenance tables are not in this database yet/.test(l))).toBe(true);
      expect(run.stateOf("maintenance:all")).toBe("skipped");
    } finally {
      await db.execute(sql`alter table mnt_equipment_hidden rename to mnt_equipment`);
    }
  });
});
