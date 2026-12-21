/**
 * The one place where Lab work (Module 6) reads the machine register (Module 9). Every function here answers "nothing changes" while
 * Maintenance is switched off, so Lab work behaves exactly as it did before the register existed:
 *
 *  - which machines Lab work offers, and the machine ID and calibration due date it prints (the value in force on the test date);
 *  - what the hard-block policy (Settings > Maintenance: Off, Warn or Block) does to a machine without a valid calibration.
 *
 * Lab work keeps its own list of picks (facility ids). A pick is either a facility that a register machine provides (the machine's ID
 * and due date are read from the register; the name stays the facility's), or a register machine with no facility of its own (picked
 * by the machine's own id). Kept free of Next.js imports so writers, scripts and tests can use it.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { calibrationWarnings } from "../lib/lab/calibration";
import { formatDate } from "../lib/format";
import { blockedMessage, policyView, type PolicyView } from "../lib/maintenance/policy";
import { isPolicy } from "../lib/maintenance/states";
import type { DB, Tx } from "./client";
import { registerValuesOn } from "./maintenance-calibration-writer";
import { moduleIsOn } from "./module-switch";
import { UserFacingError } from "./quote-writer";
import { mntEquipment, mntSettings } from "./schema";

/**
 * Whether Lab work should read the register at all: Maintenance is switched on AND its tables are there. (A database that has not had
 * Maintenance's SQL files run yet counts as "off" for Lab work, so Lab work never stops because of a module it does not need.)
 */
export async function registerReady(db: DB | Tx): Promise<boolean> {
  if (!(await moduleIsOn(db, "maintenance"))) return false;
  const r = await db.execute(sql`select (to_regclass('mnt_equipment') is not null and to_regclass('mnt_calibrations') is not null and to_regclass('mnt_settings') is not null) as ok`);
  return (r.rows[0] as { ok?: boolean } | undefined)?.ok === true;
}

/** What the hard-block policy says right now, for Lab work. With Maintenance off, or the policy Off, only Lab work's own rule applies. */
export async function labCalibrationRule(db: DB | Tx): Promise<PolicyView> {
  if (!(await registerReady(db))) return policyView(false, "OFF");
  const [row] = await db.select({ p: mntSettings.hardBlockPolicy }).from(mntSettings).where(eq(mntSettings.id, 1));
  return policyView(true, isPolicy(row?.p) ? row.p : "WARN");
}

/** Said when the policy is Block and a reason cannot be recorded, so the person is told why before anything else. */
export const BLOCK_NO_REASON = "Maintenance's policy (Settings > Maintenance) does not allow a machine without a valid calibration to be used, so no reason can be recorded. Record the machine's calibration first.";

interface PickLike {
  facilityId: string | null;
  name: string;
  machineCode: string;
  calibrationDueOn: string | null;
}

/** The register machine behind each pick: the machine's own id, or the (not retired) machine that provides the picked facility. */
async function machinesBehind(db: DB | Tx, pickIds: string[]) {
  const ids = [...new Set(pickIds)];
  const out = new Map<string, typeof mntEquipment.$inferSelect>();
  if (!ids.length) return out;
  const direct = await db.select().from(mntEquipment).where(inArray(mntEquipment.id, ids));
  for (const m of direct) out.set(m.id, m);
  const viaFacility = await db.select().from(mntEquipment).where(inArray(mntEquipment.facilityId, ids));
  for (const m of viaFacility) if (m.facilityId && m.status !== "RETIRED" && !out.has(m.facilityId)) out.set(m.facilityId, m);
  return out;
}

/**
 * The machine ID and calibration due date Lab work prints for each pick, from the register, as they stand on the test date (read from the
 * calibration history, not today's date). A machine picked by its own id also gets its name from the register. A pick the register does
 * not know, a typed machine, and everything while Maintenance is off, come back as they were.
 */
export async function overlayFromRegister<T extends PickLike>(db: DB | Tx, list: T[], testDate: string): Promise<T[]> {
  const picks = list.map((e) => e.facilityId).filter((x): x is string => !!x);
  if (!picks.length || !(await registerReady(db))) return list;
  const machines = await machinesBehind(db, picks);
  if (!machines.size) return list;
  const values = await registerValuesOn(db, [...new Set([...machines.values()].map((m) => m.id))], testDate);
  return list.map((e) => {
    const m = e.facilityId ? machines.get(e.facilityId) : undefined;
    const v = m ? values.get(m.id) : undefined;
    if (!m || !v) return e;
    return { ...e, name: m.id === e.facilityId ? v.name : e.name, machineCode: v.equipmentId, calibrationDueOn: v.dueOn };
  });
}

interface OptionLike {
  id: string;
  name: string;
  machineCode: string;
  calibrationDueOn: string | null;
  deptCode: string;
}

/**
 * The machines Lab work offers on a data sheet or a report. Facilities that a register machine provides show the register's machine ID and
 * due date on the test date; machines that need calibration and have no facility on the list (or one that is switched off) are offered by
 * their own id. Retired machines are not offered, except one that is already picked (`keep`: a sheet that has it still shows it).
 * Unchanged while Maintenance is off.
 */
export async function overlayOptions<T extends OptionLike>(db: DB | Tx, options: T[], testDate: string, keep: string[] = []): Promise<T[]> {
  if (!(await registerReady(db))) return options;
  const kept = new Set(keep);
  const machines = (await db.select().from(mntEquipment)).filter((m) => m.status !== "RETIRED" || kept.has(m.id));
  if (!machines.length) return options;
  const values = await registerValuesOn(db, machines.map((m) => m.id), testDate);
  const byFacility = new Map(machines.filter((m) => m.facilityId).map((m) => [m.facilityId as string, m]));
  const offered = new Set(options.map((o) => o.id));
  const shown = options.map((o) => {
    const m = byFacility.get(o.id);
    const v = m ? values.get(m.id) : undefined;
    return m && v ? { ...o, machineCode: v.equipmentId, calibrationDueOn: v.dueOn } : o;
  });
  const alone = machines
    .filter((m) => (m.needsCalibration || kept.has(m.id)) && !(m.facilityId && offered.has(m.facilityId)))
    .sort((a, b) => a.deptCode.localeCompare(b.deptCode) || a.name.localeCompare(b.name))
    .map((m) => ({ id: m.id, name: m.name, machineCode: m.equipmentId, calibrationDueOn: values.get(m.id)?.dueOn ?? null, deptCode: m.deptCode }) as T);
  return [...shown, ...alone];
}

/** Every register machine's id: a pick of Lab work may be one of these as well as a facility (a retired one stays valid on a sheet that already has it). */
export async function registerPickIds(db: DB | Tx): Promise<string[]> {
  if (!(await registerReady(db))) return [];
  return (await db.select({ id: mntEquipment.id }).from(mntEquipment)).map((m) => m.id);
}

/**
 * Under the Block policy, a machine newly picked on a data sheet or a report must have a valid calibration on the test date. (A machine
 * picked earlier stays where it is: the report is stopped at authorisation if its calibration has run out since.) Does nothing while
 * Maintenance is off or the policy is not Block.
 */
export async function refuseBlockedPicks(db: DB | Tx, pickIds: string[], testDate: string): Promise<void> {
  if (!pickIds.length || !(await labCalibrationRule(db)).block) return;
  const machines = await machinesBehind(db, pickIds);
  if (!machines.size) return;
  const values = await registerValuesOn(db, [...new Set([...machines.values()].map((m) => m.id))], testDate);
  const list = [...machines.values()].map((m) => ({ name: m.name, machineCode: m.equipmentId, calibrationDueOn: values.get(m.id)?.dueOn ?? null }));
  const problems = calibrationWarnings(list, testDate, formatDate);
  if (problems.length) throw new UserFacingError(blockedMessage(problems));
}
