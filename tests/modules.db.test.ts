/**
 * Settings > Modules (database): a switched-off module takes its permissions out of everyone's access (so its menu, pages, actions
 * and set-up go), its website calls answer 404, and switching it back on restores everything; nothing is deleted.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { readAccess } from "@/lib/auth/access";
import { can } from "@/lib/auth/can";
import { navFor } from "@/components/layout/nav";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { AUTOCLUSTER_GO_LIVE_ON, MODULE_KEYS, offFor, PRESETS } from "@/lib/modules";
import { handlePublicRequest, ok } from "@/lib/public-api/server";
import { signedHeaders } from "@/lib/public-api/signing";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
// The routes below use the app's own database and request helpers: point them at the test database.
vi.mock("@/db", () => ({ get db() { return db; } }));
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
const KEY = { keyId: "website-test", secret: "y".repeat(48) };

function signed(path: string, at: Date) {
  const headers = signedHeaders(KEY.keyId, KEY.secret, { method: "GET", path, timestamp: Math.floor(at.getTime() / 1000), visitorIp: "10.9.0.1", idempotencyKey: "", body: "" });
  return new Request(`http://erp.test${path}`, { method: "GET", headers });
}

/** Everything on that can be on together: Invoicing replaces Orders & Billing, so that one stays off (the "Everything on" set). */
const EVERYTHING = MODULE_KEYS.filter((k) => k !== "orders");
/** An Admin signed in, for the Settings > Modules actions. */
function modulesAdmin(): CurrentUser {
  const admin = DEFAULT_ROLES.find((r) => r.name === "Admin")!;
  return {
    id: "00000000-0000-4000-8000-0000000000cc", authUserId: "x", sessionId: "x", name: "Modules Test Admin", email: "modules.admin@example.com", mobile: null,
    teamMemberId: "00000000-0000-4000-8000-0000000000dd", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [],
    grants: buildGrants([{ scopeOwnDepartments: false, permissions: admin.permissions }], { allDepartments: true, departments: [] }),
  } as CurrentUser;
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
    await db.update(s.settings).set({ disabledModules: [], knownModules: [] }).where(eq(s.settings.id, 1));
    delete process.env.APP_ENV;
    await pool.end();
  });

  it("AutoCluster go-live: only its modules stay in the menu; switching back on restores them", async () => {
    await db.update(s.settings).set({ disabledModules: offFor(AUTOCLUSTER_GO_LIVE_ON) }).where(eq(s.settings.id, 1));
    const a = (await readAccess(db, authUserId))!;
    expect(navFor(a.grants)).toEqual(["/", "/crm", "/venues", "/payment-desk", "/approvals", "/hr", "/meals", "/settings"]);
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

  it("on the real ERP (APP_ENV=live) a module never switched on there is off; saving Settings > Modules records every module", async () => {
    const known = MODULE_KEYS.filter((k) => k !== "meals"); // as if Meals were new in this version
    await db.update(s.settings).set({ disabledModules: ["audio"], knownModules: known }).where(eq(s.settings.id, 1));
    process.env.APP_ENV = "live";
    try {
      const a = (await readAccess(db, authUserId))!;
      expect(navFor(a.grants)).not.toContain("/meals");
      expect(navFor(a.grants)).toContain("/venues");
      // The same database on the Vercel demo (not live): Meals is on there.
      delete process.env.APP_ENV;
      expect(navFor((await readAccess(db, authUserId))!.grants)).toContain("/meals");
    } finally {
      delete process.env.APP_ENV;
      await db.update(s.settings).set({ disabledModules: [], knownModules: [] }).where(eq(s.settings.id, 1));
    }
  });

  it("website uploads serve enquiries and job applications: refused only when CRM and Job openings are both off", async () => {
    const at = new Date();
    const handler = async () => ok({ fine: true });
    const opts = { endpoint: "GET /uploads", limit: "read" as const };
    await db.update(s.settings).set({ disabledModules: ["crm"] }).where(eq(s.settings.id, 1));
    expect((await handlePublicRequest(db, opts, handler, signed("/api/public/v1/uploads", at), {}, at, KEY)).status).toBe(200);
    await db.update(s.settings).set({ disabledModules: ["crm", "openings"] }).where(eq(s.settings.id, 1));
    expect((await handlePublicRequest(db, opts, handler, signed("/api/public/v1/uploads?x=2", at), {}, at, KEY)).status).toBe(404);
    await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
  });

  it("Settings > Modules refuses Quotations on while Organisation is off, and Organisation off while Quotations is on; the ready-made sets pass (issue #30)", async () => {
    const { saveModulesAction } = await import("@/lib/actions/modules");
    current = modulesAdmin();
    const without = (...off: string[]) => EVERYTHING.filter((k) => !off.includes(k));
    const saved = async () => (await db.select({ off: s.settings.disabledModules }).from(s.settings).where(eq(s.settings.id, 1)))[0].off;
    try {
      expect(await saveModulesAction(EVERYTHING)).toEqual({ ok: true });
      // Organisation off while Quotations is on: refused, and nothing is saved.
      const a = await saveModulesAction(without("organisation"));
      expect(a).toMatchObject({ ok: false });
      expect(!a.ok && a.message).toMatch(/Organisation can't be switched off while Quotations is on/);
      expect(await saved()).toEqual(["orders"]); // everything that can be on together is on; Orders & Billing is replaced by Invoicing
      // Quotations off while Invoicing is on: refused too (a sales order is made from an accepted quotation), and nothing is saved.
      const inv = await saveModulesAction(without("quotations"));
      expect(inv).toMatchObject({ ok: false });
      expect(!inv.ok && inv.message).toMatch(/Quotations can't be switched off while Invoicing is on/);
      expect(await saved()).toEqual(["orders"]); // everything that can be on together is on; Orders & Billing is replaced by Invoicing
      // Invoicing off first, then Quotations off, then Organisation off: fine (Purchase asks for approvals too, so it goes off with them).
      expect(await saveModulesAction(without("quotations", "invoicing"))).toEqual({ ok: true });
      expect(await saveModulesAction(without("quotations", "invoicing", "organisation"))).toMatchObject({ ok: false, message: expect.stringMatching(/Organisation can't be switched off while Purchase is on/) });
      expect(await saveModulesAction(without("quotations", "invoicing", "organisation", "purchase"))).toEqual({ ok: true });
      // Quotations on while Organisation is off: refused, and still off.
      const b = await saveModulesAction(without("organisation"));
      expect(b).toMatchObject({ ok: false });
      expect(!b.ok && b.message).toMatch(/Quotations can't be switched on while Organisation is off/);
      expect(await saved()).toEqual(expect.arrayContaining(["quotations", "organisation"]));
      // Both off, both switched on in ONE save: fine (the rule looks at the set being saved, not at what was saved before; Pratham's catch).
      expect(await saveModulesAction(EVERYTHING)).toEqual({ ok: true });
      expect(await saved()).toEqual(["orders"]); // everything that can be on together is on; Orders & Billing is replaced by Invoicing
      // Organisation on, then Quotations on: fine. Every ready-made set is accepted.
      expect(await saveModulesAction(without("quotations", "invoicing"))).toEqual({ ok: true });
      expect(await saveModulesAction(EVERYTHING)).toEqual({ ok: true });
      for (const p of PRESETS) expect(await saveModulesAction(p.on), p.key).toEqual({ ok: true });
    } finally {
      current = null;
      await db.update(s.settings).set({ disabledModules: [], knownModules: [] }).where(eq(s.settings.id, 1));
    }
  });

  it("Settings > Modules refuses Invoicing and Orders & Billing both on; either one alone is fine, and a refused save changes nothing", async () => {
    const { saveModulesAction } = await import("@/lib/actions/modules");
    current = modulesAdmin();
    const saved = async () => (await db.select({ off: s.settings.disabledModules }).from(s.settings).where(eq(s.settings.id, 1)))[0].off;
    const refused = async (on: readonly (typeof MODULE_KEYS)[number][]) => {
      const r = await saveModulesAction([...on]);
      expect(r).toMatchObject({ ok: false });
      return r.ok ? "" : r.message;
    };
    try {
      // How ACDRI runs: Invoicing on, Orders & Billing off.
      expect(await saveModulesAction(EVERYTHING)).toEqual({ ok: true });
      expect(await saved()).toEqual(["orders"]);
      // Orders & Billing switched on while Invoicing is on: refused, in plain words, and nothing is saved.
      expect(await refused(MODULE_KEYS)).toBe("Orders & Billing can't be switched on while Invoicing is on. Invoicing replaces Orders & Billing, so they can't both be on. Switch Invoicing off first, or leave Orders & Billing off.");
      expect(await saved()).toEqual(["orders"]);
      // The swap in ONE save is fine: the rule looks at the set being saved. Quotations stays on, Orders & Billing is on, Invoicing is off.
      expect(await saveModulesAction(MODULE_KEYS.filter((k) => k !== "invoicing"))).toEqual({ ok: true });
      expect(await saved()).toEqual(["invoicing"]);
      // Invoicing switched on while Orders & Billing is on: refused the same way round.
      expect(await refused(MODULE_KEYS)).toBe("Invoicing can't be switched on while Orders & Billing is on. Invoicing replaces Orders & Billing, so they can't both be on. Switch Orders & Billing off first, or leave Invoicing off.");
      expect(await saved()).toEqual(["invoicing"]);
      // Both off is fine.
      expect(await saveModulesAction(MODULE_KEYS.filter((k) => k !== "invoicing" && k !== "orders"))).toEqual({ ok: true });
      expect(await saved()).toEqual(["invoicing", "orders"]);
      // A database that already has both on (a Preview that has never been through Settings > Modules): any save that keeps both on is
      // refused until one goes off, and nothing is changed. Saving with one off goes through.
      await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      expect(await refused(MODULE_KEYS)).toBe("Invoicing and Orders & Billing can't both be on. Invoicing replaces Orders & Billing, so they can't both be on. Switch one of them off.");
      expect(await refused(MODULE_KEYS.filter((k) => k !== "audio"))).toMatch(/^Invoicing and Orders & Billing can't both be on/);
      expect(await saved()).toEqual([]);
      expect(await saveModulesAction(EVERYTHING)).toEqual({ ok: true });
      // Orders & Billing is not removed, only off: its permissions come back the moment it is switched on (with Invoicing off).
      await db.update(s.settings).set({ disabledModules: ["invoicing"] }).where(eq(s.settings.id, 1));
      const a = (await readAccess(db, authUserId))!;
      expect(can(a, "orders.view")).toBe(true);
      await db.update(s.settings).set({ disabledModules: ["orders"] }).where(eq(s.settings.id, 1));
      expect(can((await readAccess(db, authUserId))!, "orders.view")).toBe(false);
    } finally {
      current = null;
      await db.update(s.settings).set({ disabledModules: [], knownModules: [] }).where(eq(s.settings.id, 1));
    }
  });

  it("the nightly job makes the certificate expiry notices (Issue #25) while the CRM is on", async () => {
    const secret = "c".repeat(32);
    process.env.CRON_SECRET = secret;
    try {
      const nightly = await (await import("@/app/api/cron/clean-up/route")).GET(new Request("http://erp.test/api/cron/clean-up", { headers: { authorization: `Bearer ${secret}` } }));
      expect(await nightly.json()).toMatchObject({ ok: true, certificateNotices: { certificates: expect.any(Number), notices: expect.any(Number) } });
    } finally {
      delete process.env.CRON_SECRET;
    }
  });

  it("a switched-off module's scheduled jobs, emailed Payment Desk links and payment webhook don't run", async () => {
    const secret = "c".repeat(32);
    process.env.CRON_SECRET = secret;
    await db.update(s.settings).set({ disabledModules: ["crm", "venues", "payment-desk", "approvals", "openings"] }).where(eq(s.settings.id, 1));
    try {
      const cron = { headers: { authorization: `Bearer ${secret}` } };
      const every15 = await (await import("@/app/api/cron/every-15-minutes/route")).GET(new Request("http://erp.test/api/cron/every-15-minutes", cron));
      expect(await every15.json()).toMatchObject({ ok: true, websiteReminders: 0, venues: "skipped: Venues is switched off" });
      const nightly = await (await import("@/app/api/cron/clean-up/route")).GET(new Request("http://erp.test/api/cron/clean-up", cron));
      expect(await nightly.json()).toMatchObject({ ok: true, venues: "skipped: Venues is switched off", certificateNotices: "skipped: CRM is switched off", approvalsUploads: "skipped: Approvals is switched off", websiteUploads: "skipped: CRM and Job openings are switched off" });
      const approvals = await (await import("@/app/api/cron/approvals-cleanup-uploads/route")).GET(new Request("http://erp.test/x", cron));
      expect(await approvals.json()).toMatchObject({ skipped: "Approvals is switched off" });
      const link = { params: Promise.resolve({ token: "any-link-token" }) };
      const approve = await (await import("@/app/api/pd-token/authority/[token]/approve/route")).POST(new Request("http://erp.test/x", { method: "POST" }), link);
      expect(approve.status).toBe(404);
      const hook = await (await import("@/app/api/webhooks/razorpay/route")).POST(new Request("http://erp.test/x", { method: "POST", body: "{}" }));
      expect(hook.status).toBe(404);
    } finally {
      delete process.env.CRON_SECRET;
      await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
    }
  });
});
