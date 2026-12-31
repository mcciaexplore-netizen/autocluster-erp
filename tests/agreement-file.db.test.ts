/** Who may download a tenant's signed agreement (related to #165), through the real download address. Made-up data only; no file storage is set up, so "allowed" answers 503. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/files/[id]/route";
import { addAgreement, saveSpace, saveTenant } from "@/db/admin-tenant-writer";
import { saveIncubatee } from "@/db/incubation-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/current-user";
import { addDays, todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";

const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("@/lib/blob", () => ({ blobConfigured: () => false, blobAuth: () => ({}) }));
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), connection: async () => {} }));

const [ALLOWED, REFUSED, SIGN_IN] = [503, 403, 303];
const today = todayInIndia();
const id = { admin: "", adminHead: "", accounts: "", incHead: "", envHead: "", worker: "", nobody: "" };
const setOff = (off: string[]) => db.update(s.settings).set({ disabledModules: off }).where(eq(s.settings.id, 1));
const download = async (who: string | null, fileId: string) => {
  current = who ? await userFor(db, who) : null;
  return (await GET(new Request(`http://localhost/api/files/${fileId}`), { params: Promise.resolve({ id: fileId }) } as never)).status;
};

describe.skipIf(!!process.env.SKIP_DB_TESTS)("a tenant's signed agreement (database)", () => {
  let tenantFile = "", incubateeFile = "", loose = "";
  const file = async (n: string) => (await db.insert(s.files).values({ kind: "CRM", blobPath: `demo/${n}.pdf`, fileName: `${n}.pdf`, mime: "application/pdf", size: 10 }).returning({ id: s.files.id }))[0].id;
  const agreement = async (tenantId: string, name: string, fileId: string) => addAgreement(db, id.admin, { tenantId, spaceId: (await saveSpace(db, id.admin, { name, areaSqFt: "", location: "", notes: "", isActive: true })).id, agreementNo: "", startsOn: today, endsOn: addDays(today, 200), areaSqFt: "", monthlyRent: "10000", fileId, notes: "" });

  beforeAll(async () => {
    await db.transaction(async (tx) => { await wipe(tx); await loadDemoData(tx, { quiet: true }); });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    await setOff([]);
    for (const k of Object.keys(id) as (keyof typeof id)[]) id[k] = await person(db, `Demo File ${k}`);
    await giveRole(db, id.admin, "Admin");
    const [d] = (await db.select({ code: s.departments.code }).from(s.departments)).filter((x) => ["ADMIN", "ADM"].includes(x.code));
    for (const [who, level, dept] of [[id.adminHead, 4, d.code], [id.incHead, 4, "INC"], [id.envHead, 4, "ENV"], [id.worker, 6, d.code]] as const) { await giveLevel(db, who, level); await inDepartment(db, who, dept); }
    await giveLevel(db, id.accounts, 11);
    [tenantFile, incubateeFile, loose] = [await file("tenant"), await file("incubatee"), await file("loose")];
    const t = (await saveTenant(db, id.admin, { name: "Demo File Shop", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "" })).id;
    await agreement(t, "Demo File Room 1", tenantFile);
    const i = await saveIncubatee(db, await userFor(db, id.admin), null, { name: "Demo File Startup", contactName: "", phone: "", email: "", pan: "", gstin: "", address: "", founders: "", sector: "", stage: "", startupNo: "", about: "", seats: "", joinedOn: today });
    await agreement(i, "Demo File Room 2", incubateeFile);
  }, 240_000);
  afterAll(async () => { current = null; await setOff([]); await pool.end(); });

  it("opens for those who may see Admin's pages, and for nobody else", async () => {
    for (const k of ["admin", "adminHead", "accounts"] as const) expect(await download(id[k], tenantFile), k).toBe(ALLOWED);
    for (const k of ["envHead", "incHead", "worker", "nobody"] as const) expect(await download(id[k], tenantFile), k).toBe(REFUSED);
    expect(await download(null, tenantFile)).toBe(SIGN_IN);
  });

  it("an incubatee's agreement opens for Incubation too, not for another department", async () => {
    for (const k of ["adminHead", "incHead"] as const) expect(await download(id[k], incubateeFile), k).toBe(ALLOWED);
    for (const k of ["envHead", "worker", "nobody"] as const) expect(await download(id[k], incubateeFile), k).toBe(REFUSED);
  });

  it("refuses everyone while Admin is switched off, and never opens a file no agreement keeps", async () => {
    await setOff(["admin"]);
    for (const k of ["admin", "adminHead", "accounts"] as const) expect(await download(id[k], tenantFile), k).toBe(REFUSED);
    await setOff([]);
    for (const k of ["admin", "adminHead"] as const) expect(await download(id[k], loose), k).toBe(REFUSED);
  });
});
