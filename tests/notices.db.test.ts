/**
 * The bell on every page (Issue #125), against a real database: everyone who is signed in sees their own notices and nobody else's, whatever they
 * may open and whichever modules are switched off; a notice about a switched-off module does not open.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendNotices } from "@/db/notice-writer";
import * as s from "@/db/schema";
import { aprNotifications } from "@/db/schema-approvals";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, forbidden: () => { throw new Error("forbidden"); }, notFound: () => { throw new Error("not found"); } }));

describe.skipIf(skip)("the notice bell (database)", () => {
  let asha: string;
  let ravi: string;
  /** Signed in with no rights at all: no Attendance, nothing. */
  const as = (id: string | null, over: Partial<CurrentUser> = {}) => {
    current = id ? ({ id, name: "Demo Person", email: null, roles: [], grants: {}, mustChangePassword: false, ...over } as unknown as CurrentUser) : null;
  };
  const off = (keys: string[]) => db.update(s.settings).set({ disabledModules: keys }).where(eq(s.settings.id, 1));
  const page = async () => (await import("@/lib/notices-data")).getMyNotices();
  const count = async () => (await import("@/app/api/notices/unread/route")).GET();
  const mark = async (id?: string) => (await import("@/lib/actions/notices")).markNoticesReadAction(id);

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    const add = async (name: string) => {
      const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
      const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.test`, canSignIn: true }).returning({ id: s.appUsers.id });
      return u.id;
    };
    asha = await add("Asha Bell-Test");
    ravi = await add("Ravi Bell-Test");
  }, 240_000);
  beforeEach(async () => {
    await off([]);
    await db.delete(hrNotifications);
    await db.delete(aprNotifications);
    await sendNotices(db, "demo", [
      { userId: asha, title: "A purchase request waits for you", link: "/purchase/requests/1", key: "a1" },
      { userId: asha, title: "Your leave was approved", link: "/attendance/leave", key: "a2" },
      { userId: ravi, title: "Only for Ravi", link: "/crm/enquiries/1", key: "r1" },
    ]);
  });
  afterAll(() => pool.end());

  it("shows a person their own notices and count, with no right to Attendance and with Attendance switched off", async () => {
    as(asha);
    await off(["attendance"]);
    expect(await (await count()).json()).toEqual({ count: 2 });
    const rows = await page();
    expect(rows.map((n) => n.title).sort()).toEqual(["A purchase request waits for you", "Your leave was approved"]);
    // the module that is on opens; the one that is off does not, and says so
    expect(rows.find((n) => n.title.startsWith("A purchase"))).toMatchObject({ link: "/purchase/requests/1", offModule: null });
    expect(rows.find((n) => n.title.startsWith("Your leave"))).toMatchObject({ link: null, offModule: "Attendance" });
  });

  it("the Approval System's notices are in the same bell: listed by date, counted, opened and marked with the rest", async () => {
    await db.insert(aprNotifications).values([
      { userId: asha, title: "Your request was approved", body: "Demo", link: "/approvals/requests/1", createdAt: new Date(Date.now() + 60_000) },
      { userId: ravi, title: "Approval for Ravi", link: "/approvals/requests/2" },
    ]);
    as(asha);
    expect(await (await count()).json()).toEqual({ count: 3 });
    const rows = await page();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ title: "Your request was approved", link: "/approvals/requests/1", read: false });
    expect(await mark(rows[0].id)).toEqual({ ok: true });
    expect(await (await count()).json()).toEqual({ count: 2 });
    expect(await mark()).toEqual({ ok: true });
    expect(await (await count()).json()).toEqual({ count: 0 });
    as(ravi);
    expect(await (await count()).json()).toEqual({ count: 2 }); // his own two are untouched
  });

  it("marks one, then all, as read; never another person's, even by its id", async () => {
    as(asha);
    const ravis = (await db.select().from(hrNotifications).where(eq(hrNotifications.userId, ravi)))[0];
    expect(await mark(ravis.id)).toEqual({ ok: true });
    expect((await db.select().from(hrNotifications).where(eq(hrNotifications.id, ravis.id)))[0].readAt).toBeNull();
    await mark((await page())[0].id);
    expect(await (await count()).json()).toEqual({ count: 1 });
    await mark();
    expect(await (await count()).json()).toEqual({ count: 0 });
    as(ravi);
    expect(await (await count()).json()).toEqual({ count: 1 });
    expect((await page()).map((n) => n.title)).toEqual(["Only for Ravi"]);
  });

  it("refuses someone who is not signed in, still on a temporary password, or on a shop-floor PIN", async () => {
    as(null);
    expect((await count()).status).toBe(401);
    expect((await mark()).ok).toBe(false);
    await expect(page()).rejects.toThrow("redirect /sign-in");
    as(asha, { mustChangePassword: true });
    expect((await count()).status).toBe(401);
    expect((await mark()).ok).toBe(false);
    await expect(page()).rejects.toThrow("redirect /change-password");
    as(asha, { floor: { deviceId: "d", deviceName: "Demo tablet", expires: 0 } });
    expect((await count()).status).toBe(401);
    expect((await mark()).ok).toBe(false);
    await expect(page()).rejects.toThrow("forbidden");
    as(asha);
    expect(await (await count()).json()).toEqual({ count: 2 });
  });
});
