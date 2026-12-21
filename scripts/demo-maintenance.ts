/**
 * Demo data for Maintenance and calibration (Module 9): made-up machines (every one called "Demo ...", the IDs DEMO/MC/01 and on) in every status,
 * one with its calibration in date, one due soon, one overdue (so it is out of calibration), one with a due date typed by hand, one retired and
 * one that needs no calibration; breakdown, maintenance and preventive requests (open, in progress, done, cancelled), a machine under maintenance
 * with the time it was down logged, a planned maintenance period, preventive tasks, and two AMC contracts (one ending soon) with visits.
 * Every vendor, person and number is made up. Run from loadModuleDemos (scripts/demo-modules.ts), after the Lab demo (two machines are linked to
 * its rate-card facilities).
 *
 * Safe to run again (see scripts/demo-kit.ts): each machine is found by its ID, each request by its description, each contract by its number,
 * and each vendor by its name; whatever is there is left exactly as it is. Nothing is deleted or updated. Settings > Maintenance is not touched:
 * the equipment ID pattern and the hard-block policy stay as ACDRI has them (the ID pattern is empty until it decides, and an out-of-calibration machine starts at Warn), so the demo machines carry typed IDs.
 */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { addAmcVisit, saveAmc } from "../db/maintenance-amc-writer";
import { recordCalibration, setManualDue, syncStatuses } from "../db/maintenance-calibration-writer";
import { createEquipment, retireEquipment } from "../db/maintenance-equipment-writer";
import { assignRequest, cancelRequest, completeRequest, raiseRequest, saveAction, savePmSchedule, startDowntime } from "../db/maintenance-request-writer";
import * as s from "../db/schema";
import { addDays, todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";

const userId = async (db: DB, name: string) => (await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name)))[0]?.id ?? null;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

interface Machine {
  code: string;
  name: string;
  dept: string;
  makeModel: string;
  needsCalibration: boolean;
  /** The rate-card facility of the Lab demo it stands for, by department and name. */
  facility?: string;
}

const MACHINES: Machine[] = [
  { code: "DEMO/MC/01", name: "Demo Universal Testing Machine", dept: "RPL", makeModel: "Demo Make UT-100", needsCalibration: true },
  { code: "DEMO/MC/02", name: "Demo Salt Spray Chamber", dept: "ENV", makeModel: "Demo Make SS-450", needsCalibration: true, facility: "Salt spray chamber" },
  { code: "DEMO/MC/03", name: "Demo Thermal Shock Chamber", dept: "ENV", makeModel: "Demo Make TS-200", needsCalibration: true, facility: "Thermal shock chamber" },
  { code: "DEMO/MC/04", name: "Demo Vibration Table", dept: "RPL", makeModel: "Demo Make VT-300", needsCalibration: true },
  { code: "DEMO/MC/05", name: "Demo Hardness Tester", dept: "RPL", makeModel: "Demo Make HT-50", needsCalibration: true },
  { code: "DEMO/MC/06", name: "Demo Old Fixture Rig", dept: "PPF", makeModel: "Demo Make FR-10", needsCalibration: false },
  { code: "DEMO/MC/07", name: "Demo Dust Chamber", dept: "ENV", makeModel: "Demo Make DC-80", needsCalibration: false },
];

const VENDORS = [
  { name: "Demo Service Co", phone: "9000100771", email: "service@demo-vendor.example" },
  { name: "Demo Maintenance Partners", phone: "9000100772", email: "partners@demo-vendor.example" },
];

const mkey = (code: string) => `maintenance:machine:${code}`;

export async function loadMaintenanceDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  // A database the Maintenance SQL (db/manual/2026-12-maintenance-module.sql) has not been applied to yet has nothing to load into.
  const tables = await db.execute<{ t: string | null }>(sql`select to_regclass('public.mnt_equipment')::text as t`);
  if (!tables.rows[0]?.t) return void kit.skip("maintenance:all", "Maintenance demo", "the Maintenance tables are not in this database yet (db/manual/2026-12-maintenance-module.sql)");
  const actor = await userId(db, "Arjun Mehta"); // Purchase: works the requests and the contracts
  const hod = await userId(db, "Suresh Nair"); // head of RPL and ENV
  const assistant = await userId(db, "Priya Shah"); // assistant manager of ENV and RPL
  const store = await userId(db, "Sanjay More"); // Store: given a request
  if (!actor || !hod || !assistant || !store) return void kit.skip("maintenance:all", "Maintenance demo", "the demo users are missing");
  const depts = new Set((await db.select({ c: s.departments.code }).from(s.departments)).map((d) => d.c));
  if (!["ENV", "RPL", "PPF"].every((c) => depts.has(c))) return void kit.skip("maintenance:all", "Maintenance demo", "the demo departments are missing");
  const today = todayInIndia();

  // ---- Vendors (the ones the calibration agency, the repair vendor and the contracts are chosen from) ----
  for (const v of VENDORS) {
    await kit.piece(
      `maintenance:vendor:${v.name}`,
      `vendor "${v.name}"`,
      async () => (await db.select({ id: s.vendors.id }).from(s.vendors).where(eq(s.vendors.name, v.name))).length > 0,
      async () => void (await db.insert(s.vendors).values(v)),
    );
  }
  const vendorId = async (name: string) => (await db.select({ id: s.vendors.id }).from(s.vendors).where(eq(s.vendors.name, name)))[0]?.id ?? null;
  const machineId = async (code: string) => (await db.select({ id: s.mntEquipment.id }).from(s.mntEquipment).where(eq(s.mntEquipment.equipmentId, code)))[0]?.id ?? null;

  // ---- Machines: made, then given the calibration their story needs ----
  const facilityFor = async (m: Machine): Promise<string | null> => {
    if (!m.facility) return null;
    const [f] = await db.select({ id: s.quoteFacilities.id }).from(s.quoteFacilities).where(and(eq(s.quoteFacilities.deptCode, m.dept), eq(s.quoteFacilities.name, m.facility)));
    if (!f) return null;
    const [taken] = await db.select({ id: s.mntEquipment.id }).from(s.mntEquipment).where(and(eq(s.mntEquipment.facilityId, f.id), ne(s.mntEquipment.status, "RETIRED")));
    return taken ? null : f.id;
  };
  for (const [i, m] of MACHINES.entries()) {
    await kit.piece(
      mkey(m.code),
      `machine ${m.code}, ${m.name}`,
      async () => !!(await machineId(m.code)),
      async () => {
        const { id } = await createEquipment(db, actor, {
          equipmentId: m.code,
          name: m.name,
          deptCode: m.dept,
          makeModel: m.makeModel,
          serialNo: `DEMO-${String(i + 1).padStart(4, "0")}`,
          location: "Demo test hall",
          purchaseDate: addDays(today, -900),
          facilityId: await facilityFor(m),
          notes: "",
          photoFileId: null,
          needsCalibration: m.needsCalibration,
          intervalMonths: null,
        });
        // The calibration story of each machine. The dates come from today, so "due soon" and "overdue" stay true whenever the demo is loaded.
        const calibrate = async (daysAgo: number, certificateNo: string) =>
          recordCalibration(db, actor, id, { calibratedOn: addDays(today, -daysAgo), nextDueOn: null, dueReason: null, agencyVendorId: await vendorId("Demo Service Co"), agencyName: "", certificateNo, nablRef: "", certificateFileId: null, notes: "Demo calibration" });
        if (m.code === "DEMO/MC/01") await calibrate(100, "DEMO-CERT-0001"); // in date
        if (m.code === "DEMO/MC/02") await calibrate(350, "DEMO-CERT-0002"); // due in about two weeks
        if (m.code === "DEMO/MC/03") await calibrate(385, "DEMO-CERT-0003"); // overdue: out of calibration
        if (m.code === "DEMO/MC/04") await calibrate(60, "DEMO-CERT-0004");
        if (m.code === "DEMO/MC/05") await setManualDue(db, actor, id, addDays(today, 90), "Demo: the date comes from the lab's own schedule");
        if (m.code === "DEMO/MC/06") await retireEquipment(db, actor, id, "Demo: scrapped after the rig was replaced");
      },
    );
  }

  // ---- Requests: in progress (the machine is down), open, done, cancelled ----
  const request = async (
    key: string,
    code: string,
    problem: string,
    kind: "BREAKDOWN" | "MAINTENANCE",
    urgency: "LOW" | "NORMAL" | "URGENT",
    by: string,
    noticedHoursAgo: number,
    machineDown: boolean,
    after: (requestId: string, equipmentId: string) => Promise<void> = async () => {},
  ) =>
    kit.piece(
      `maintenance:request:${key}`,
      `request "${problem.slice(0, 50)}" on ${code}`,
      async () => (await db.select({ id: s.mntRequests.id }).from(s.mntRequests).where(eq(s.mntRequests.problem, problem))).length > 0,
      async () => {
        const equipmentId = (await machineId(code))!;
        const { id } = await raiseRequest(db, by, { equipmentId, kind, problem, urgency, noticedAt: hoursAgo(noticedHoursAgo), machineDown });
        await after(id, equipmentId);
      },
      [mkey(code)],
    );
  await request("breakdown", "DEMO/MC/04", "Demo: the table stops after a few minutes and shows an overheating alarm", "BREAKDOWN", "URGENT", hod, 6, true, async (id) => {
    await assignRequest(db, actor, id, store);
    await saveAction(db, actor, id, { actionTaken: "Cooling fan checked; waiting for a spare from the vendor", partsUsed: "", vendorId: await vendorId("Demo Service Co"), vendorName: "" });
  });
  await request("uneven", "DEMO/MC/01", "Demo: the crosshead moves unevenly at low speed", "MAINTENANCE", "NORMAL", assistant, 30, false);
  await request("dust", "DEMO/MC/07", "Demo: the dust chamber door does not seal properly", "BREAKDOWN", "NORMAL", hod, 6 * 24, true, async (id) => {
    await assignRequest(db, actor, id, store);
    await completeRequest(db, actor, id, { actionTaken: "Door seal replaced and the door aligned", partsUsed: "Door seal", vendorId: await vendorId("Demo Service Co"), vendorName: "", fixedAt: hoursAgo(5 * 24) });
  });
  await request("twice", "DEMO/MC/02", "Demo: the lid light is not working", "MAINTENANCE", "LOW", assistant, 3 * 24, false, async (id) => {
    await cancelRequest(db, assistant, id, "Demo: raised twice by mistake");
  });

  // ---- A planned maintenance period, and preventive tasks ----
  await kit.piece(
    "maintenance:downtime:planned",
    "a planned maintenance period for DEMO/MC/05",
    async () => (await db.select({ id: s.mntDowntime.id }).from(s.mntDowntime).where(eq(s.mntDowntime.reason, "Demo: planned service by the maker"))).length > 0,
    async () => {
      const equipmentId = (await machineId("DEMO/MC/05"))!;
      await startDowntime(db, actor, { equipmentId, startsAt: new Date(`${addDays(today, 7)}T09:00:00+05:30`).toISOString(), endsAt: new Date(`${addDays(today, 9)}T17:00:00+05:30`).toISOString(), reason: "Demo: planned service by the maker" });
    },
    [mkey("DEMO/MC/05")],
  );
  for (const [code, title, everyN, unit, due] of [
    ["DEMO/MC/07", "Clean the dust filters", 3, "MONTHS", 5],
    ["DEMO/MC/01", "Lubricate the crosshead guides", 6, "MONTHS", 60],
  ] as const) {
    await kit.piece(
      `maintenance:pm:${code}:${title}`,
      `preventive task "${title}" on ${code}`,
      async () => {
        const id = await machineId(code);
        return !!id && (await db.select({ id: s.mntPmSchedules.id }).from(s.mntPmSchedules).where(and(eq(s.mntPmSchedules.equipmentId, id), eq(s.mntPmSchedules.title, title)))).length > 0;
      },
      async () => void (await savePmSchedule(db, actor, { equipmentId: (await machineId(code))!, title, everyN, unit, nextDueOn: addDays(today, due), isActive: true })),
      [mkey(code)],
    );
  }

  // ---- AMC contracts: one ending soon, one with most of its year left ----
  const contract = async (no: string, vendor: string, startsAgo: number, endsIn: number, frequency: "QUARTERLY" | "HALF_YEARLY", amount: string, codes: string[], visits: [number, string][]) =>
    kit.piece(
      `maintenance:amc:${no}`,
      `AMC contract ${no} with ${vendor} (${codes.length} machines)`,
      async () => (await db.select({ id: s.mntAmcs.id }).from(s.mntAmcs).where(eq(s.mntAmcs.contractNo, no))).length > 0,
      async () => {
        const ids = (await db.select({ id: s.mntEquipment.id }).from(s.mntEquipment).where(inArray(s.mntEquipment.equipmentId, codes)).orderBy(asc(s.mntEquipment.equipmentId))).map((r) => r.id);
        const { id } = await saveAmc(db, actor, { contractNo: no, vendorId: (await vendorId(vendor))!, startsOn: addDays(today, -startsAgo), endsOn: addDays(today, endsIn), frequency, location: "Demo test hall", amount, fileId: null, notes: "Demo contract: parts and labour", equipmentIds: ids });
        for (const [daysAgo, done] of visits) await addAmcVisit(db, actor, id, { visitedOn: addDays(today, -daysAgo), done, reportFileId: null });
      },
      [`maintenance:vendor:${vendor}`, ...codes.map(mkey)],
    );
  await contract("DEMO-AMC-01", "Demo Service Co", 345, 20, "QUARTERLY", "180000", ["DEMO/MC/01", "DEMO/MC/02", "DEMO/MC/03"], [
    [250, "Quarterly service: cleaned and checked the three machines"],
    [160, "Quarterly service: replaced a worn belt on the thermal shock chamber"],
  ]);
  await contract("DEMO-AMC-02", "Demo Maintenance Partners", 165, 200, "HALF_YEARLY", "95000.50", ["DEMO/MC/04", "DEMO/MC/05"], [[60, "Half-yearly service: checked the drives and the sensors"]]);

  // The machines' statuses follow their dates and downtime: put right once, when something was just added (a run that adds nothing writes nothing).
  if (!kit.dryRun && kit.counts.added > from.added) await syncStatuses(db, new Date());
  log(kit.summary("Maintenance demo", from));
}
