/**
 * Pratham's list, item 16: db/manual/2026-12-invoice-cancel-steps.sql moves approval row 5 (cancelling an invoice or a sales order) to
 * "asked by Level 3 or 11; first the department's head AND Level 11; then the AGM or MD", only while the row still holds what the earlier
 * files put there. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_cancel_steps npx vitest run --project db tests/invoice-cancel-steps.db.test.ts
 */
import { readFileSync } from "node:fs";
import { eq, ne } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { APPROVAL_RULES } from "@/lib/org/approval-table";
import { wipe } from "@/scripts/demo-data";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const FILE = readFileSync("db/manual/2026-12-invoice-cancel-steps.sql", "utf8");
const run = () => pool.query(FILE);
const KEY = "invoice_or_order_cancel";
const row = async () => (await db.select().from(s.approvalRules).where(eq(s.approvalRules.key, KEY)))[0];
const others = async () => (await db.select().from(s.approvalRules).where(ne(s.approvalRules.key, KEY))).sort((a, b) => a.sortNo - b.sortNo).map((r) => JSON.stringify([r.key, r.requestedBy, r.firstApprovers, r.finalApprovers, r.note]));
/** Row 5 as the foundation file and 2026-12-invoicing-answers.sql left it. */
const EARLIER = { requestedBy: ["level:3", "level:4", "level:11"], firstApprovers: ["level:11"], finalApprovers: ["agm", "md"] };
const put = (v: Partial<typeof EARLIER>) => db.update(s.approvalRules).set({ ...EARLIER, ...v }).where(eq(s.approvalRules.key, KEY));

describe.skipIf(skip)("approval row 5: the head and Level 11, then the AGM or MD (item 16)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
    });
    for (const r of APPROVAL_RULES) {
      await db.insert(s.approvalRules).values({ key: r.key, sortNo: r.no, action: r.action, requestedBy: r.requestedBy, firstApprovers: r.first, finalApprovers: r.final, note: r.note }).onConflictDoNothing();
    }
  }, 120_000);
  afterAll(() => pool.end());

  it("moves the row it was asked to move, where all three cells still hold the earlier values", async () => {
    await put({});
    const before = await others();
    await run();
    expect(await row()).toMatchObject({ requestedBy: ["level:3", "level:11"], firstApprovers: ["dept_head+level:11"], finalApprovers: ["agm", "md"] });
    expect(await others()).toEqual(before); // no other row is touched
  });

  it("the result is the row the app's own table has, and running it twice changes nothing more", async () => {
    const seed = APPROVAL_RULES.find((r) => r.key === KEY)!;
    expect(await row()).toMatchObject({ requestedBy: seed.requestedBy, firstApprovers: seed.first, finalApprovers: seed.final });
    const once = await row();
    await run();
    expect(await row()).toEqual(once);
  });

  it("leaves a row alone that an admin has edited in any one of the three cells", async () => {
    for (const edited of [{ requestedBy: ["level:3", "level:11"] }, { requestedBy: ["level:3", "level:4"] }, { firstApprovers: ["level:11", "agm"] }, { firstApprovers: ["dept_head"] }, { finalApprovers: ["agm"] }, { finalApprovers: ["md"] }]) {
      await put(edited);
      const before = await row();
      await run();
      expect(await row(), JSON.stringify(edited)).toEqual(before);
    }
  });

  it("a row that is already moved and then edited by hand is not put back", async () => {
    await put({ requestedBy: ["level:3", "level:11"], firstApprovers: ["dept_head+level:11"], finalApprovers: ["md"] });
    await run();
    expect(await row()).toMatchObject({ requestedBy: ["level:3", "level:11"], firstApprovers: ["dept_head+level:11"], finalApprovers: ["md"] });
  });
});
