/** Who may open the bill in the register of housekeeping and security bills (Admin A5), through the real download address. Made-up data only; no file storage is set up, so "allowed" answers 503. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/files/[id]/route";
import { addVendorBill, reviseVendorBill, saveBillService } from "@/db/admin-vendor-bill-writer";
import * as s from "@/db/schema";
import { admVendorBills } from "@/db/schema-admin";
import type { CurrentUser } from "@/lib/auth/current-user";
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
const monthStart = (): string => `${new Date().toISOString().slice(0, 7)}-01`;

describe.skipIf(!!process.env.SKIP_DB_TESTS)("the bill of a housekeeping or security vendor (database)", () => {
  let id: Record<Person, string>;
  let billFile = "", loose = "", billId = "", vendorId = "", serviceId = "";

  beforeAll(async () => {
    id = await setUpFilePeople(db);
    await setOff([]);
    vendorId = (await db.insert(s.vendors).values({ name: "Demo Cleaners" }).returning())[0].id;
    serviceId = (await saveBillService(db, id.admin, { name: "Demo Housekeeping", isActive: true })).id;
    billFile = await demoFile(db, "vendor-bill");
    loose = await demoFile(db, "loose");
    billId = (await addVendorBill(db, id.admin, { vendorId, serviceId, month: monthStart(), billNo: "DEMO-FILE-001", billDate: monthStart(), amount: "12,500", narration: "Demo bill", fileId: billFile, adviceNo: "" })).id;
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

  it("is refused to everyone while Admin is switched off, and a file no bill keeps never opens", async () => {
    await setOff(["admin"]);
    for (const k of ["admin", "accounts", "md"] as const) expect(await download(id[k], billFile), k).toBe(REFUSED);
    await setOff([]);
    for (const k of ["admin", "accounts"] as const) expect(await download(id[k], loose), k).toBe(REFUSED);
  });

  it("follows the bill: once the bill is replaced in a revision, the old file stays in History and opens with the same right (Issue #190)", async () => {
    const [b] = await db.select().from(admVendorBills).where(eq(admVendorBills.id, billId));
    const next = await demoFile(db, "vendor-bill-2");
    await reviseVendorBill(db, id.admin, billId, { vendorId: b.vendorId, serviceId: b.serviceId, month: b.month, billNo: b.billNo, billDate: b.billDate, amount: "12,500", narration: b.narration, fileId: next, adviceNo: "" }, "Demo: the right bill");
    expect(await download(id.admin, next)).toBe(ALLOWED);
    for (const k of ["admin", "adminHead", "accounts", "agm", "md"] as const) expect(await download(id[k], billFile), k).toBe(ALLOWED);
    for (const k of ["envHead", "envAssistant", "worker", "nobody"] as const) expect(await download(id[k], billFile), k).toBe(REFUSED);
    expect(await download(null, billFile)).toBe(SIGN_IN);
    await setOff(["admin"]);
    expect(await download(id.admin, billFile)).toBe(REFUSED);
    await setOff([]);
  });
});
