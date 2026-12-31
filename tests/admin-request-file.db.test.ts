/** Who may open the photo of a request to Admin (Admin A6), through the real download address. Made-up data only; no file storage is set up, so "allowed" answers 503. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/files/[id]/route";
import { ensureRequestCategories, raiseRequest } from "@/db/admin-request-writer";
import * as s from "@/db/schema";
import { admRequestLists } from "@/db/schema-admin";
import type { CurrentUser } from "@/lib/auth/current-user";
import { testDb } from "./helpers";
import { giveLevel, inDepartment, person, userFor } from "./maintenance-helpers";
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

describe.skipIf(!!process.env.SKIP_DB_TESTS)("the photo of a request to Admin (database)", () => {
  let id: Record<Person, string>;
  let otherHead = "", photo = "", loose = "";

  beforeAll(async () => {
    id = await setUpFilePeople(db);
    await setOff([]);
    otherHead = await person(db, "Demo File otherHead");
    await giveLevel(db, otherHead, 4);
    await inDepartment(db, otherHead, "RPL");
    await ensureRequestCategories(db);
    const [category] = await db.select().from(admRequestLists).where(eq(admRequestLists.kind, "CATEGORY"));
    photo = await demoFile(db, "request-photo");
    loose = await demoFile(db, "loose");
    // The head of another department raised it (the person who may raise a request is a Level 4 head).
    await raiseRequest(db, id.envHead, { categoryId: category.id, placeId: null, whereText: "", title: "Demo request: light not working", description: "", fileId: photo });
  }, 240_000);
  afterAll(async () => {
    current = null;
    await setOff([]);
    await pool.end();
  });

  it("opens for the person who raised it, the Admin people, the AGM and the MD", async () => {
    for (const k of ["envHead", "admin", "adminHead", "level10", "agm", "md"] as const) expect(await download(id[k], photo), k).toBe(ALLOWED);
  });

  it("is refused to Accounts, another head, an Assistant Manager, an execution-level login and anyone with no role; a signed-out visitor is sent to sign in", async () => {
    for (const k of ["accounts", "envAssistant", "worker", "nobody"] as const) expect(await download(id[k], photo), k).toBe(REFUSED);
    expect(await download(otherHead, photo), "another head").toBe(REFUSED);
    expect(await download(null, photo)).toBe(SIGN_IN);
  });

  it("is refused to everyone, the person who raised it too, while Admin is switched off, and a file no request keeps never opens", async () => {
    await setOff(["admin"]);
    for (const k of ["envHead", "admin", "md"] as const) expect(await download(id[k], photo), k).toBe(REFUSED);
    await setOff([]);
    for (const k of ["envHead", "admin"] as const) expect(await download(id[k], loose), k).toBe(REFUSED);
  });
});
