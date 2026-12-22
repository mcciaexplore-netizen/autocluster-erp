/**
 * Pratham's list, item 6: db/manual/2026-12-lab-keeping-one-month.sql makes the sample-keeping paragraph say "one month" in both places, only
 * where the old "six months" phrase is still there. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_keeping npx vitest run --project db tests/lab-keeping-one-month.db.test.ts
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { wipe } from "@/scripts/demo-data";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const FILE = readFileSync("db/manual/2026-12-lab-keeping-one-month.sql", "utf8");
const WORDING = readFileSync("db/manual/2026-12-lab-report-wording.sql", "utf8");
const run = () => pool.query(FILE);
const keeping = async () => (await db.select({ t: s.labSettings.reportKeepingText }).from(s.labSettings).where(eq(s.labSettings.id, 1)))[0]?.t ?? null;
const put = (t: string | null) => db.update(s.labSettings).set({ reportKeepingText: t }).where(eq(s.labSettings.id, 1));
/** The paragraph exactly as 2026-12-lab-report-wording.sql seeded it. */
const SEEDED = (WORDING.match(/SET "report_keeping_text" = '([^']*)'/) ?? [])[1] ?? "";

describe.skipIf(skip)("the sample-keeping paragraph says one month in both places (item 6)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
    });
    await db.insert(s.labSettings).values({ id: 1 }).onConflictDoNothing();
  }, 120_000);
  afterAll(() => pool.end());

  it("the seeded wording is the starting point: one month, then six months", () => {
    expect(SEEDED).toContain("**one month**");
    expect(SEEDED).toContain("stipulated period of six months only");
  });

  it("changes the second place and nothing else of the paragraph", async () => {
    await put(SEEDED);
    await run();
    const now = (await keeping())!;
    expect(now).toBe(SEEDED.replace("stipulated period of six months only", "stipulated period of one month only"));
    expect(now).not.toMatch(/six months/);
    expect(now.match(/one month/g)).toHaveLength(2);
    expect(now).toContain("**three years**"); // the other period is untouched
  });

  it("is safe to run twice", async () => {
    const once = await keeping();
    await run();
    expect(await keeping()).toBe(once);
  });

  it("leaves a paragraph an admin wrote themselves, and an empty one, as they are", async () => {
    await put("Our own words: samples are kept for two weeks.");
    await run();
    expect(await keeping()).toBe("Our own words: samples are kept for two weeks.");
    await put(null);
    await run();
    expect(await keeping()).toBeNull();
    await put("");
    await run();
    expect(await keeping()).toBe("");
  });
});
