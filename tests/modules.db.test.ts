/**
 * Settings > Modules (database): a switched-off module takes its permissions out of everyone's access (so its menu, pages, actions
 * and set-up go), its website calls answer 404, and switching it back on restores everything; nothing is deleted.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { readAccess } from "@/lib/auth/access";
import { can } from "@/lib/auth/can";
import { navFor } from "@/components/layout/nav";
import { AUTOCLUSTER_GO_LIVE_ON, offFor } from "@/lib/modules";
import { handlePublicRequest, ok } from "@/lib/public-api/server";
import { signedHeaders } from "@/lib/public-api/signing";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const KEY = { keyId: "website-test", secret: "y".repeat(48) };

function signed(path: string, at: Date) {
  const headers = signedHeaders(KEY.keyId, KEY.secret, { method: "GET", path, timestamp: Math.floor(at.getTime() / 1000), visitorIp: "10.9.0.1", idempotencyKey: "", body: "" });
  return new Request(`http://erp.test${path}`, { method: "GET", headers });
}

describe.skipIf(skip)("module switches (database)", () => {
  let authUserId = "";
  beforeAll(async () => {
    await freshDemoData(db);
    const [tm] = await db.insert(s.teamMembers).values({ name: "Module Admin" }).returning();
    authUserId = "auth-modules-test";
    await db.insert(s.authUsers).values({ id: authUserId, name: "Module Admin", email: "modules@test.example" });
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, authUserId, fullName: "Module Admin", email: "modules@test.example", canSignIn: true }).returning();
    const [admin] = await db.select().from(s.roles).where(eq(s.roles.name, "Admin"));
    await db.insert(s.userRoles).values({ userId: u.id, roleId: admin.id });
  });
  afterAll(async () => {
    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    await pool.end();
  });

  it("AutoCluster go-live: only its modules stay in the menu; switching back on restores them", async () => {
    await db.update(s.settings).set({ disabledModules: offFor(AUTOCLUSTER_GO_LIVE_ON) }).where(eq(s.settings.id, 1));
    const a = (await readAccess(db, authUserId))!;
    expect(navFor(a.grants)).toEqual(["/", "/crm", "/venues", "/payment-desk", "/approvals", "/hr", "/attendance", "/meals", "/events", "/settings"]);
    expect(can(a, "quotes.view")).toBe(false);
    expect(can(a, "insights.orders")).toBe(false);
    expect(can(a, "openings.manage")).toBe(true);
    expect(can(a, "settings.edit")).toBe(true);

    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    const b = (await readAccess(db, authUserId))!;
    expect(can(b, "quotes.view")).toBe(true);
    expect(navFor(b.grants)).toContain("/inventory");
    // Nothing was deleted: the Admin role still holds every permission it had.
    const kept = await db.select().from(s.rolePermissions).innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId)).where(eq(s.roles.name, "Admin"));
    expect(kept.some((r) => r.role_permissions.permission === "quotes.view")).toBe(true);
  });

  it("the website's calls for a switched-off module answer 404; other calls still work", async () => {
    const at = new Date();
    const handler = async () => ok({ fine: true });
    const opts = { endpoint: "GET /halls", limit: "read" as const };
    await db.update(s.settings).set({ disabledModules: ["venues"] }).where(eq(s.settings.id, 1));
    expect((await handlePublicRequest(db, opts, handler, signed("/api/public/v1/halls", at), {}, at, KEY)).status).toBe(404);
    expect((await handlePublicRequest(db, { endpoint: "GET /openings", limit: "read" }, handler, signed("/api/public/v1/openings", at), {}, at, KEY)).status).toBe(200);
    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    expect((await handlePublicRequest(db, opts, handler, signed("/api/public/v1/halls?x=1", at), {}, at, KEY)).status).toBe(200);
  });
});
