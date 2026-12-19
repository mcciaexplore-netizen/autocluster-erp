/**
 * The live-site step that fills Attendance's office location (lib/attendance/office-seed.ts, run by scripts/vercel-hr-setup.mts), against ERP1's
 * real Postgres. What it proves: an empty office is filled with the Auto Cluster campus and the rest of the settings row is left exactly as it
 * was; an office HR already set is never overwritten (not by a second run either); a missing row is created.
 *
 * Everything happens inside one transaction that is rolled back at the end, so it never changes the test database's settings.
 */
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACDRI_OFFICE, seedOfficeIfUnset } from "@/lib/attendance/office-seed";
import { parseSettings } from "@/lib/attendance/settings";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { pool } = testDb();

let c: PoolClient;
const stored = async () => (await c.query(`SELECT value FROM att_settings WHERE key = 'config'`)).rows[0]?.value as Record<string, unknown> | undefined;
const put = (value: unknown) => c.query(`INSERT INTO att_settings (key, value) VALUES ('config', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(value)]);

describe.skipIf(skip)("att settings: the live setup fills an empty office location", () => {
  beforeAll(async () => {
    c = await pool.connect();
    await c.query("BEGIN");
  });
  afterAll(async () => {
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  it("creates the settings row with the office when there is none", async () => {
    await c.query(`DELETE FROM att_settings WHERE key = 'config'`);
    const r = await seedOfficeIfUnset(c);
    expect(r.seeded).toBe(true);
    expect(parseSettings(await stored()).office).toEqual(ACDRI_OFFICE);
  });

  it("fills an empty row's office and changes nothing else in it", async () => {
    await put({ officeIps: ["203.0.113.5"], earlyOutMinutes: 45, reminders: { enabled: false, checkIn: "09:00", checkOut: "18:00" }, goLiveDate: "2026-12-01", futureKey: { kept: true } });
    const r = await seedOfficeIfUnset(c);
    expect(r.seeded).toBe(true);
    const v = (await stored())!;
    expect(v.office).toEqual(ACDRI_OFFICE);
    expect(v.officeIps).toEqual(["203.0.113.5"]);
    expect(v.earlyOutMinutes).toBe(45);
    expect(v.reminders).toEqual({ enabled: false, checkIn: "09:00", checkOut: "18:00" });
    expect(v.goLiveDate).toBe("2026-12-01");
    expect(v.futureKey).toEqual({ kept: true });
  });

  it("treats 0, 0 and a name without a place as not set", async () => {
    for (const office of [{ name: "", lat: 0, lng: 0, radiusM: 300 }, { name: "HQ" }, { lat: "x", lng: null }]) {
      await put({ office });
      expect((await seedOfficeIfUnset(c)).seeded).toBe(true);
      expect(parseSettings(await stored()).office).toEqual(ACDRI_OFFICE);
    }
  });

  it("never overwrites an office HR set, and a second run changes nothing", async () => {
    const hr = { name: "Pune head office", lat: 18.5204, lng: 73.8567, radiusM: 150 };
    await put({ office: hr, officeIps: ["198.51.100.7"] });
    const r = await seedOfficeIfUnset(c);
    expect(r.seeded).toBe(false);
    expect(r.reason).toMatch(/already set/);
    expect(await stored()).toEqual({ office: hr, officeIps: ["198.51.100.7"] });

    await put({});
    expect((await seedOfficeIfUnset(c)).seeded).toBe(true);
    const once = await stored();
    expect((await seedOfficeIfUnset(c)).seeded).toBe(false);
    expect(await stored()).toEqual(once);
  });
});
