/**
 * Issue #67: a machine that is out of calibration starts at "Warn", not "Off". The new file db/manual/2026-12-maintenance-warn-default.sql sets the
 * column default to Warn and moves the settings row from Off to Warn ONLY while nobody has saved Settings > Maintenance:
 *  - the untouched Off (what the old SQL left on a new install) becomes Warn;
 *  - an Off somebody chose (a save is in mnt_history) stays Off; Warn and Block stay as they are;
 *  - the file can be run again and changes nothing the second time; updated_at is not touched;
 *  - a settings row made from the schema starts at Warn.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_mnt_warn npx vitest run --project db tests/maintenance-warn-default.db.test.ts
 */
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mntHistory, mntSettings } from "@/db/schema";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const FILE = readFileSync("db/manual/2026-12-maintenance-warn-default.sql", "utf8");
const runFile = () => db.execute(sql.raw(FILE));
const row = async () => (await db.select().from(mntSettings).where(eq(mntSettings.id, 1)))[0];
const SETTINGS_ENTITY = "00000000-0000-4000-8000-000000000009";
const OLD = new Date("2026-12-01T05:00:00Z");

afterAll(async () => {
  await db.delete(mntHistory);
  await db.delete(mntSettings);
  await pool.end();
});

describe.skipIf(skip)("Maintenance: out-of-calibration starts at Warn (#67)", () => {
  /** The row as the old SQL file left it: Off, never saved by anybody. */
  async function oldInstall(policy: string) {
    await db.delete(mntHistory);
    await db.delete(mntSettings);
    await db.insert(mntSettings).values({ id: 1, hardBlockPolicy: policy, updatedAt: OLD });
  }

  beforeEach(async () => {
    await db.delete(mntHistory);
  });

  it("the untouched Off becomes Warn, and nothing else on the row changes", async () => {
    await oldInstall("OFF");
    const before = await row();
    await runFile();
    const after = await row();
    expect(after.hardBlockPolicy).toBe("WARN");
    expect({ ...after, hardBlockPolicy: "" }).toEqual({ ...before, hardBlockPolicy: "" });
    expect(after.updatedAt.toISOString()).toBe(OLD.toISOString());
  });

  it("an Off that somebody saved in Settings > Maintenance stays Off, even a save that changed nothing", async () => {
    await oldInstall("OFF");
    await db.insert(mntHistory).values({ entityKind: "settings", entityId: SETTINGS_ENTITY, action: "changed", detail: "Maintenance settings saved with no changes.", byName: "Demo Admin" });
    await runFile();
    expect((await row()).hardBlockPolicy).toBe("OFF");
  });

  it("Warn and Block stay as they are; the history of other things does not count as a save of the settings", async () => {
    for (const policy of ["WARN", "BLOCK"]) {
      await oldInstall(policy);
      await runFile();
      expect((await row()).hardBlockPolicy).toBe(policy);
    }
    await oldInstall("OFF");
    await db.insert(mntHistory).values({ entityKind: "equipment", entityId: SETTINGS_ENTITY, action: "created", detail: "Demo machine", byName: "Demo Admin" });
    await runFile();
    expect((await row()).hardBlockPolicy).toBe("WARN");
  });

  it("can be run again: the second run changes nothing; a database with no settings row gets none from it", async () => {
    await oldInstall("OFF");
    await runFile();
    const once = await row();
    await runFile();
    expect(await row()).toEqual(once);
    await db.delete(mntSettings);
    await runFile();
    expect(await db.select().from(mntSettings)).toHaveLength(0);
  });

  it("a settings row made without saying the policy starts at Warn (the column default)", async () => {
    await db.delete(mntSettings);
    await db.insert(mntSettings).values({ id: 1 });
    expect((await row()).hardBlockPolicy).toBe("WARN");
  });
});
