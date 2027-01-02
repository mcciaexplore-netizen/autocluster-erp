/** Who may open the bill of an expense (Admin A4), through the real download address. Made-up data only; no file storage is set up, so "allowed" answers 503. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/files/[id]/route";
import { addExpense, changeExpense, saveExpenseHead } from "@/db/admin-expense-writer";
import * as s from "@/db/schema";
import { admExpenses } from "@/db/schema-admin";
import type { CurrentUser } from "@/lib/auth/current-user";
import { todayInIndia } from "@/lib/tickets";
import { testDb } from "./helpers";
import { userFor } from "./maintenance-helpers";
import { ALLOWED, demoFile, type Person, REFUSED, setUpFilePeople, SIGN_IN } from "./admin-file-helpers";

const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("@/lib/blob", () => ({ blobConfigured: () => false, blobAuth: () => ({}) }));
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), connection: async () => {} }));

const setOff = (off: string[]) => db.update(s.settings).set({ disabledModules: off }).where(eq(s.settings.id, 1));
const download = async (who: string | null, fileId: string) => {
  current = who ? await userFor(db, who) : null;
  return (await GET(new Request(`http://localhost/api/files/${fileId}`), { params: Promise.resolve({ id: fileId }) } as never)).status;
};

describe.skipIf(!!process.env.SKIP_DB_TESTS)("the bill of an expense (database)", () => {
  let id: Record<Person, string>;
  let billFile = "", loose = "", expenseId = "";

  beforeAll(async () => {
    id = await setUpFilePeople(db);
    await setOff([]);
    const head = (await saveExpenseHead(db, id.admin, { name: "Demo Repairs", isActive: true })).id;
    billFile = await demoFile(db, "expense-bill");
    loose = await demoFile(db, "loose");
    expenseId = (await addExpense(db, id.admin, { spaceId: null, headId: head, spentOn: todayInIndia(), amount: "1,250.00", narration: "Demo expense", fileId: billFile })).id;
  }, 240_000);
  afterAll(async () => {
    current = null;
    await setOff([]);
    await pool.end();
  });

  it("opens for whoever may see Admin's pages: the Admin department, Accounts, the AGM and the MD", async () => {
    for (const k of ["admin", "adminHead", "level10", "accounts", "agm", "md"] as const) expect(await download(id[k], billFile), k).toBe(ALLOWED);
  });

  it("is refused to another department's head and Assistant Manager, an execution-level login and anyone with no role; a signed-out visitor is sent to sign in", async () => {
    for (const k of ["envHead", "envAssistant", "worker", "nobody"] as const) expect(await download(id[k], billFile), k).toBe(REFUSED);
    expect(await download(null, billFile)).toBe(SIGN_IN);
  });

  it("is refused to everyone while Admin is switched off, and a file no expense keeps never opens", async () => {
    await setOff(["admin"]);
    for (const k of ["admin", "accounts", "md"] as const) expect(await download(id[k], billFile), k).toBe(REFUSED);
    await setOff([]);
    for (const k of ["admin", "accounts"] as const) expect(await download(id[k], loose), k).toBe(REFUSED);
  });

  it("follows the expense: once the bill is replaced, the old file stays in History and opens with the same right (Issue #189)", async () => {
    const [e] = await db.select().from(admExpenses).where(eq(admExpenses.id, expenseId));
    const next = await demoFile(db, "expense-bill-2");
    await changeExpense(db, id.admin, expenseId, { spaceId: e.spaceId, headId: e.headId, spentOn: e.spentOn, amount: "1,250.00", narration: e.narration, fileId: next }, "Demo: the right bill");
    expect(await download(id.admin, next)).toBe(ALLOWED);
    for (const k of ["admin", "adminHead", "accounts", "agm", "md"] as const) expect(await download(id[k], billFile), k).toBe(ALLOWED);
    for (const k of ["envHead", "envAssistant", "worker", "nobody"] as const) expect(await download(id[k], billFile), k).toBe(REFUSED);
    expect(await download(null, billFile)).toBe(SIGN_IN);
    await setOff(["admin"]);
    expect(await download(id.admin, billFile)).toBe(REFUSED);
    await setOff([]);
  });
});
