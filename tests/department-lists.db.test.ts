/**
 * Departments in choices follow Settings > Organisation: a department switched off there leaves the new-record dropdowns, filters, boards and
 * dashboard rows, is never deleted, and stays on a record that already uses it.
 * Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_department_lists npx vitest run --project db tests/department-lists.db.test.ts
 */
import { asc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import { saveFigure } from "@/db/dashboard-figures-writer";
import * as s from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ALL_CARDS } from "@/lib/dashboard/cards";
import type { CardContext } from "@/lib/dashboard/types";
import { dashboardDepartments } from "@/lib/dashboard/scope";
import { rangeFor } from "@/lib/date-ranges";
import { ensureWebsiteRoutes, listWebsiteRoutes } from "@/lib/crm/website-routing";
import { giveRole, person, userFor } from "./maintenance-helpers";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));

const TODAY = "2026-12-20";

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("departments in choices follow Settings > Organisation", () => {
  let on = ""; // a lab department that stays on
  let off = ""; // a lab department the tests switch off
  let adminId = "";
  const setActive = (code: string, v: boolean) => db.update(s.departments).set({ isActive: v }).where(eq(s.departments.code, code));

  beforeAll(async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    await freshDemoData(db);
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const admin = await person(db, "Admin Role Tester");
    await giveRole(db, admin, "Admin");
    adminId = admin;
    current = await userFor(db, admin);
    const labs = await db.select().from(s.departments).where(eq(s.departments.isLab, true)).orderBy(asc(s.departments.sortOrder));
    expect(labs.length).toBeGreaterThan(1);
    on = labs[0].code;
    off = labs[1].code;
  }, 300_000);
  afterEach(async () => {
    await db.update(s.departments).set({ isActive: true });
  });

  it("the inventory item form leaves a switched-off department out, unless the item being edited already holds it", async () => {
    const { getItemFormOptions, getInvLists } = await import("@/lib/inventory-data");
    await setActive(off, false);
    const codes = (o: { departments: { code: string }[] }) => o.departments.map((d) => d.code);
    expect(codes(await getInvLists())).toContain(on);
    expect(codes(await getInvLists())).not.toContain(off); // the filters on the item, movement, count and insight pages
    expect(codes(await getItemFormOptions())).toEqual(expect.arrayContaining([on]));
    expect(codes(await getItemFormOptions())).not.toContain(off); // a new item
    expect(codes(await getItemFormOptions([off]))).toContain(off); // an item that already holds it
    expect(codes(await getItemFormOptions([off]))).toContain(on);
    await setActive(off, true);
    expect(codes(await getItemFormOptions())).toContain(off); // switched back on: offered again
  });

  it("planning lists leave a switched-off department out; the machine form carries the on/off flag for its page to use", async () => {
    const { listDepartments, getMachineFormOptions } = await import("@/lib/planning-data");
    await setActive(off, false);
    const codes = (await listDepartments()).map((d) => d.code);
    expect(codes).toContain(on);
    expect(codes).not.toContain(off);
    const form = await getMachineFormOptions();
    expect(form.departments.find((d) => d.code === off)).toMatchObject({ isActive: false });
    expect(form.departments.find((d) => d.code === on)).toMatchObject({ isActive: true });
  });

  it("Settings > Website: a route's department dropdown leaves out a switched-off department unless a route already uses it; a route can't be moved onto one", async () => {
    const { getWebsiteSettings } = await import("@/lib/website-settings-data");
    const { saveWebsiteRoutesAction } = await import("@/lib/actions/website-settings");
    await ensureWebsiteRoutes(db);
    const routes = await listWebsiteRoutes(db);
    expect(routes.length).toBeGreaterThan(1);
    const rows = () => routes.map((r) => ({ serviceId: r.serviceId, deptCode: r.deptCode, assigneeId: r.assigneeId, notifyEmail: r.notifyEmail ?? "" }));
    const first = routes[0].serviceId;
    const codes = async () => (await getWebsiteSettings()).departments.map((d) => d.code);
    // Nothing points at `off` yet: switched off, it is not offered.
    await db.update(s.websiteRoutes).set({ deptCode: null });
    await setActive(off, false);
    expect(await codes()).not.toContain(off);
    // Moving a route onto it is refused, in plain words, and nothing is written.
    const moved = rows().map((r) => (r.serviceId === first ? { ...r, deptCode: off } : { ...r, deptCode: null }));
    const refused = await saveWebsiteRoutesAction(moved);
    expect(refused).toMatchObject({ ok: false });
    expect(!refused.ok && refused.message).toMatch(/switched off in Settings > Organisation/);
    expect((await db.select().from(s.websiteRoutes).where(eq(s.websiteRoutes.serviceId, first)))[0].deptCode).toBeNull();
    // Moved while it was on: it stays offered on that route after it is switched off, and saving the unchanged map still works.
    await setActive(off, true);
    expect(await saveWebsiteRoutesAction(moved)).toEqual({ ok: true });
    await setActive(off, false);
    expect(await codes()).toContain(off);
    const again = (await listWebsiteRoutes(db)).map((r) => ({ serviceId: r.serviceId, deptCode: r.deptCode, assigneeId: r.assigneeId, notifyEmail: r.notifyEmail ?? "" }));
    expect(await saveWebsiteRoutesAction(again)).toEqual({ ok: true });
    // Moved off it, it is not offered any more.
    expect(await saveWebsiteRoutesAction(again.map((r) => (r.serviceId === first ? { ...r, deptCode: on } : r)))).toEqual({ ok: true });
    expect(await codes()).not.toContain(off);
  });

  it("new website routes are made only for departments that are on", async () => {
    await db.delete(s.websiteRoutes);
    await setActive("RPT", false);
    await ensureWebsiteRoutes(db);
    expect((await db.select().from(s.websiteRoutes).where(eq(s.websiteRoutes.serviceId, "rapid-prototyping")))[0].deptCode).toBeNull(); // RPT is off
    expect((await db.select().from(s.websiteRoutes).where(eq(s.websiteRoutes.serviceId, "environmental-testing")))[0].deptCode).toBe("ENV");
    await setActive("RPT", true);
    await db.delete(s.websiteRoutes);
    await ensureWebsiteRoutes(db);
    expect((await db.select().from(s.websiteRoutes).where(eq(s.websiteRoutes.serviceId, "rapid-prototyping")))[0].deptCode).toBe("RPT");
  });

  it("the Purchase spend card shows a switched-off department only when money moved: a budget left from before is not enough", async () => {
    const card = ALL_CARDS.find((c) => c.key === "spend")!;
    const ctx = (): CardContext => ({ me: current!, range: rangeFor("month", TODAY), today: TODAY, depts: dashboardDepartments(current!), fyStartMonth: 4 });
    const names = await db.select({ code: s.departments.code, name: s.departments.name }).from(s.departments);
    const nameOf = (c: string) => names.find((d) => d.code === c)!.name;
    for (const code of [on, off]) await saveFigure(db, { kind: "BUDGET", deptCode: code, periodKind: "MONTH", periodStart: "2026-12-01", amount: 100000, reason: "test budget" }, adminId);
    const labels = async () => ((await card.load(ctx())).compares ?? []).flatMap((c) => c.rows.map((r) => r.label));
    expect(await labels()).toEqual(expect.arrayContaining([nameOf(on), nameOf(off)])); // both on: both have a budget
    await setActive(off, false);
    const after = await labels();
    expect(after).toContain(nameOf(on));
    expect(after).not.toContain(nameOf(off));
  });
});
