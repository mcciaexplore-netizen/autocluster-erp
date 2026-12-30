/**
 * Settings > Modules: Attendance switched off (database). Its pages are "not found", every one of its server actions and API routes
 * refuses, the reminder job sends nothing, the ERP modules tab and its "Add to HR Studio" refuse, and its menu entry goes, for the ERP
 * Admin too (users.manage is not an Attendance permission, so it is checked here on purpose). Switched back on, the Admin gets in again.
 */
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const admin = (): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === "Admin")!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
  return { id: "00000000-0000-4000-8000-0000000000aa", authUserId: "t", sessionId: "t", name: "Test Admin", email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: "Admin" }], grants };
};
const setOff = (off: string[]) => db.update(s.settings).set({ disabledModules: off as never }).where(eq(s.settings.id, 1));
const OFF = "Attendance is switched off.";
const routesDir = path.resolve(__dirname, "../app/api/attendance");
const routeFiles = (dir: string, base = ""): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routeFiles(path.join(dir, e.name), base ? `${base}/${e.name}` : e.name) : e.name === "route.ts" ? [base] : []));

describe.skipIf(skip)("Attendance switched off in Settings > Modules (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    current = admin();
  });
  afterAll(async () => {
    await setOff([]);
    current = null;
    await pool.end();
  });

  it("every Attendance server action refuses, even for the ERP Admin, and works again once it is switched on", async () => {
    await setOff(["attendance"]);
    const wrong: string[] = [];
    let n = 0;
    for (const file of ["admin", "staff"]) {
      const mod = (await import(`@/lib/attendance/actions/${file}`)) as Record<string, unknown>;
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        n++;
        const r = (await (fn as () => Promise<{ ok: boolean; error?: string }>)()) as { ok: boolean; error?: string };
        if (r.ok || r.error !== OFF) wrong.push(`${file}.${name}: ${JSON.stringify(r)}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(n).toBeGreaterThanOrEqual(30);
    // Switched on: the same Admin gets past the door (a missing argument is then the action's own problem, never "switched off").
    await setOff([]);
    const { saveSettingsAction } = await import("@/lib/attendance/actions/admin");
    const r = await saveSettingsAction(undefined);
    expect(r.ok ? "" : r.error).not.toBe(OFF);
  });

  it("its pages are not found and its API routes answer 404", async () => {
    await setOff(["attendance"]);
    const { requireMember, requireAdmin } = await import("@/lib/attendance/dal");
    for (const page of [requireMember, requireAdmin]) {
      const thrown = await page().then(() => null, (e: { digest?: string }) => e);
      expect(thrown?.digest, "notFound()").toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    }
    const { NextRequest } = await import("next/server");
    const wrong: string[] = [];
    let n = 0;
    for (const r of routeFiles(routesDir)) {
      const mod = (await import(/* @vite-ignore */ path.join(routesDir, r, "route.ts"))) as Record<string, unknown>;
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        const fn = mod[method];
        if (typeof fn !== "function") continue;
        n++;
        const id = "00000000-0000-4000-8000-000000000000";
        const req = new NextRequest(`http://localhost/api/attendance/${r.replace("[id]", id)}`, method === "GET" ? {} : { method, body: "{}", headers: { "content-type": "application/json" } });
        const res = (await (fn as (req: Request, ctx: unknown) => Promise<Response>)(req, { params: Promise.resolve({ id }) })) as Response;
        if (res.status !== 404) wrong.push(`attendance/${r}:${method} answered ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(n).toBeGreaterThanOrEqual(5); // the bell's count is the ERP's own route now (Issue #125)
  });

  it("the reminder job sends nothing, and the ERP modules tab's Add to HR Studio and Give ERP access refuse", async () => {
    await setOff(["attendance"]);
    const saved = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "a-secret-of-at-least-16-chars";
    try {
      const { GET } = (await import("@/app/api/cron/attendance-reminders/route")) as { GET: (req: Request) => Promise<Response> };
      const res = await GET(new Request("http://localhost/api/cron/attendance-reminders", { headers: { authorization: "Bearer a-secret-of-at-least-16-chars" } }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, skipped: "Attendance is switched off" });
    } finally {
      if (saved === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = saved;
    }
    const { addErpPersonToHrStudioAction } = await import("@/lib/hr-link/hub-actions");
    expect(await addErpPersonToHrStudioAction({ name: "X", phone: "1", designation: "Y", department: "Z", joiningDate: "" })).toEqual({ ok: false, error: "HR or Attendance is switched off." });
    const { giveErpAccessAction } = await import("@/lib/hr-link/access-actions");
    expect(await giveErpAccessAction()).toEqual({ ok: false, message: "HR or Attendance is switched off." });
  });

  it("its permissions leave everyone's access, so the menu has no Attendance; switched on, the Admin has it again", async () => {
    const { readAccess } = await import("@/lib/auth/access");
    const { can } = await import("@/lib/auth/can");
    const { navFor } = await import("@/components/layout/nav");
    const [tm] = await db.insert(s.teamMembers).values({ name: "Switch Admin" }).returning();
    const authUserId = `auth-att-switch-${Date.now()}`;
    await db.insert(s.authUsers).values({ id: authUserId, name: "Switch Admin", email: `${authUserId}@test.example` });
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, authUserId, fullName: "Switch Admin", email: `${authUserId}@test.example`, canSignIn: true }).returning();
    const [role] = await db.select().from(s.roles).where(eq(s.roles.name, "Admin"));
    expect(role, "the default Admin role exists").toBeTruthy();
    await db.insert(s.userRoles).values({ userId: u.id, roleId: role.id });
    try {
      await setOff(["attendance"]);
      const off = (await readAccess(db, authUserId))!;
      expect(can(off, "attendance.use")).toBe(false);
      expect(can(off, "attendance.admin")).toBe(false);
      expect(navFor(off.grants)).not.toContain("/attendance");
      await setOff([]);
      const on = (await readAccess(db, authUserId))!;
      expect(can(on, "attendance.admin")).toBe(true);
      expect(navFor(on.grants)).toContain("/attendance");
    } finally {
      await db.delete(s.userRoles).where(eq(s.userRoles.userId, u.id));
      await db.delete(s.appUsers).where(eq(s.appUsers.id, u.id));
      await db.delete(s.authUsers).where(eq(s.authUsers.id, authUserId));
      await db.delete(s.teamMembers).where(eq(s.teamMembers.id, tm.id));
    }
  });
});
