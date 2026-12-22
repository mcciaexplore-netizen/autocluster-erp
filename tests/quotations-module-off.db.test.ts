/**
 * Issue #103: with Quotations switched off (Settings > Modules) nobody gets a "Create quotation" button, and the page and the actions refuse in plain
 * words. Hiding the button alone is not enough, so this checks all three: the right the button waits for, every quotation action, and the page's data.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_quotations_off npx vitest run --project db tests/quotations-module-off.db.test.ts
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { moduleOffMessage } from "@/lib/auth/guard";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, person, userFor } from "./maintenance-helpers";
import { clearWipeLeftovers, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const someId = "00000000-0000-4000-8000-000000000001";
let quoter = ""; // Level 2
let admin = "";
const quotationCount = async () => (await db.select().from(s.quotations)).length;
const setOff = (off: string[]) => db.update(s.settings).set({ disabledModules: off }).where(eq(s.settings.id, 1));

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Quotations switched off: no button, and the page and the actions refuse (Issue #103)", () => {
  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await db.transaction(async (tx) => {
      await wipe(tx);
      await clearWipeLeftovers(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    quoter = await person(db, "Quotation Role Tester");
    await giveLevel(db, quoter, 2);
    admin = await person(db, "Admin Role Tester");
    await giveRole(db, admin, "Admin");
  }, 300_000);

  it("the button waits for the right to make quotations: Level 2 and Admin have it while Quotations is on, and nobody has it once it is off", async () => {
    await setOff([]);
    const support = await person(db, "Support Role Tester");
    await giveLevel(db, support, 1);
    expect(can(await userFor(db, quoter), "quotes.edit")).toBe(true);
    expect(can(await userFor(db, admin), "quotes.edit")).toBe(true);
    expect(can(await userFor(db, support), "quotes.edit")).toBe(false);
    await setOff(["quotations"]);
    for (const id of [quoter, admin, support]) expect(can(await userFor(db, id), "quotes.edit"), id).toBe(false);
    await setOff([]);
  });

  it("every quotation action refuses in plain words and writes nothing while Quotations is off", async () => {
    const q = await import("@/lib/actions/quotes-acdri");
    const trf = await import("@/lib/actions/trf");
    await setOff(["quotations"]);
    try {
      const before = await quotationCount();
      for (const who of [quoter, admin]) {
        current = await userFor(db, who);
        const answers = [
          await q.createQuotationAction({} as never),
          await q.updateQuotationAction(someId, {} as never, "A reason."),
          await q.cancelQuotationAction(someId, "A reason."),
          await q.setQuotationStatusAction(someId, "SENT"),
          await q.askQuotationApprovalAction(someId, "A reason."),
          await trf.buildTrfAction(someId),
          await trf.sendOutboxAction(someId),
        ];
        for (const a of answers) expect(a, who).toEqual({ ok: false, message: moduleOffMessage("quotations") });
      }
      expect(await quotationCount()).toBe(before);
    } finally {
      await setOff([]);
    }
  });

  it("with Quotations on, the same person is NOT told it is switched off (the answer is about the quotation instead)", async () => {
    const q = await import("@/lib/actions/quotes-acdri");
    await setOff([]);
    current = await userFor(db, quoter);
    const a = await q.cancelQuotationAction(someId, "A reason that is long enough.");
    expect(a.ok).toBe(false);
    expect(a.ok ? "" : a.message).not.toMatch(/switched off|permission/);
  });

  it("the page's data refuses while Quotations is off: the new-quotation sheet and the list of enquiries to quote", async () => {
    const { getBuilderData, listQuotableEnquiries } = await import("@/lib/quotes-data");
    await setOff(["quotations"]);
    try {
      current = await userFor(db, quoter);
      await expect(getBuilderData({ mode: "new", leadId: null, uploadEnv: "local" as never })).rejects.toMatchObject({ digest: expect.stringContaining("403") });
      await expect(listQuotableEnquiries()).rejects.toMatchObject({ digest: expect.stringContaining("403") });
    } finally {
      await setOff([]);
    }
  });

  it("another module says the same in plain words (Lab work), and the buttons check the right", async () => {
    const lab = await import("@/lib/actions/lab-report");
    await setOff(["lab"]);
    try {
      current = await userFor(db, admin);
      expect(await lab.issueReportAction(someId)).toEqual({ ok: false, message: moduleOffMessage("lab") });
    } finally {
      await setOff([]);
    }
    const read = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
    expect(read("components/crm/lead-detail.tsx")).toContain('{can("quotes.edit") ? (\n          <Button size="sm" variant="outline" onClick={createQuotation}>');
    expect(read("components/customers/customer-wizard.tsx")).toContain('useCan()("quotes.edit")');
  });
});
