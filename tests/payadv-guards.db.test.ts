/**
 * Payment Desk guards: the things every Payment Desk server action, loader and route must do before it
 * touches data. These tests read the real files, so a NEW action, loader or route is covered the moment
 * it exists (nothing has to be listed by hand):
 *
 *  - every exported server action in lib/payadv/actions refuses a signed-out person, a person without
 *    the ERP "Payment Desk" access, and a person with access who belongs to no organisation;
 *  - every platform action (creating organisations) also refuses an organisation's own administrator;
 *  - "use server" files export only async functions (Next.js refuses anything else at build time);
 *  - every page loader in lib/payadv/data starts with `await connection()` and then asks the access layer;
 *  - every route under app/api/payment-desk asks the access layer before doing anything.
 *
 * What a person may do INSIDE an organisation, and that one organisation never sees another's data, is
 * tested next to each feature (tests/payadv-*.db.test.ts); here it is only the front door.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { Permission } from "@/lib/auth/permissions";

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", async () => {
  const { testDb } = await import("./helpers");
  return { db: testDb().db };
});
vi.mock("@/lib/auth/server", async () => {
  const { db } = await import("@/db");
  const { createAuth } = await import("@/lib/auth/better-auth");
  return { auth: createAuth(db) };
});
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const skip = !!process.env.SKIP_DB_TESTS;
const root = path.resolve(__dirname, "..");
const files = (dir: string, ext = ".ts") =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(ext) && !f.endsWith(".test.ts")).map((f) => path.join(dir, f)) : [];
const routeFiles = (dir: string): string[] =>
  fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routeFiles(path.join(dir, e.name)) : e.name === "route.ts" ? [path.join(dir, e.name)] : [])) : [];
// Line endings differ between a Windows and a Linux checkout; compare text without caring.
const read = (f: string) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");

const actionFiles = files(path.join(root, "lib/payadv/actions"));
const loaderFiles = files(path.join(root, "lib/payadv/data"));
const apiRoutes = [...routeFiles(path.join(root, "app/api/payment-desk")), ...routeFiles(path.join(root, "app/api/pd-token"))];

const person = (permissions: Permission[], id = "00000000-0000-4000-8000-00000000f0f0"): CurrentUser => ({
  id,
  authUserId: "t",
  sessionId: "t",
  name: "Test person",
  email: "guard-test@example.test",
  mobile: null,
  teamMemberId: "00000000-0000-4000-8000-00000000f0f1",
  mustChangePassword: false,
  isDemo: false,
  allDepartments: true,
  departments: [],
  roles: [{ id: 1, name: "Test" }],
  grants: buildGrants([{ scopeOwnDepartments: false, permissions }], { allDepartments: true, departments: [] }),
});

/** An action or loader must be refused: it answers { ok: false }, or it is forbidden / sent to sign in. */
async function isRefused(call: () => Promise<unknown>): Promise<boolean> {
  try {
    const r = (await call()) as { ok?: boolean } | null | undefined;
    return r?.ok === false;
  } catch (e) {
    return /403|404|NEXT_REDIRECT|UNAUTHORIZED/.test(String((e as { digest?: string })?.digest ?? e));
  }
}

describe("Payment Desk files are laid out the way the guards rely on", () => {
  it("there is something to check", () => {
    expect(actionFiles.length).toBeGreaterThan(5);
    expect(loaderFiles.length).toBeGreaterThan(3);
    expect(apiRoutes.length).toBeGreaterThan(3);
  });

  it('every action file starts with "use server" and exports only async functions (and types)', () => {
    const bad: string[] = [];
    for (const f of actionFiles) {
      const src = read(f);
      if (!/^\s*(\/\*[\s\S]*?\*\/\s*)?["']use server["'];?/.test(src)) bad.push(`${path.basename(f)}: missing "use server"`);
      for (const m of src.matchAll(/^export\s+(?!async function|type |interface |\{)(.*)$/gm)) bad.push(`${path.basename(f)}: ${m[0].slice(0, 60)}`);
    }
    expect(bad).toEqual([]);
  });

  it("the demo reset (wipe) clears every Payment Desk table, so no organisation outlives its people", () => {
    const tables = [...read(path.join(root, "db/schema-payadv.ts")).matchAll(/pgTable\(\s*"(pa_[a-z_]+)"/g)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThanOrEqual(28);
    const wipeSql = read(path.join(root, "scripts/demo-data.ts"));
    expect(tables.filter((t) => !new RegExp(`\\b${t}\\b`).test(wipeSql))).toEqual([]);
  });

  it("every page loader starts with await connection() and then asks the access layer", () => {
    const bad: string[] = [];
    for (const f of loaderFiles) {
      const src = read(f);
      for (const m of src.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{\n([\s\S]*?)\n\}/g)) {
        const body = m[2].replace(/^\s*(\/\/.*\n\s*)*/, "");
        if (!body.startsWith("await connection();")) bad.push(`${path.basename(f)}: ${m[1]} must start with await connection()`);
        else if (!/\b(needPa|needPlatform|need)\(/.test(body)) bad.push(`${path.basename(f)}: ${m[1]} must call needPa / need`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("every Payment Desk route asks the access layer (routeAllowPa or routeAllow) or checks a token before doing anything", () => {
    const bad: string[] = [];
    for (const f of apiRoutes) {
      const src = read(f);
      const isTokenRoute = f.includes(`${path.sep}pd-token${path.sep}`);
      const guarded = isTokenRoute ? /(Token|token)/.test(src) : /\b(routeAllowPa|routeAllow)\(/.test(src);
      if (!guarded) bad.push(path.relative(root, f));
    }
    expect(bad).toEqual([]);
  });
});

describe.skipIf(skip)("every Payment Desk server action refuses people who must not get in", () => {
  const signedOut = null;
  const noPayDesk = person(["crm.view", "customers.view", "quotes.view"]);
  const noOrganisation = person(["payadv.access"], "00000000-0000-4000-8000-00000000f0f2");

  it("signed out, without Payment Desk access, and with access but no organisation", async () => {
    const wrong: string[] = [];
    let calls = 0;
    for (const f of actionFiles) {
      const mod = (await import(/* @vite-ignore */ f)) as Record<string, unknown>;
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        for (const [who, user] of [["signed out", signedOut], ["no Payment Desk access", noPayDesk], ["no organisation", noOrganisation]] as const) {
          current = user;
          calls++;
          if (!(await isRefused(() => (fn as () => Promise<unknown>)()))) wrong.push(`${path.basename(f)}: ${name} was NOT refused for: ${who}`);
        }
      }
    }
    current = null;
    expect(wrong).toEqual([]);
    expect(calls).toBeGreaterThan(60);
  }, 120_000);

  it("platform actions (organisations) refuse a person who only has Payment Desk access", async () => {
    const mod = (await import(/* @vite-ignore */ path.join(root, "lib/payadv/actions/platform"))) as Record<string, unknown>;
    const wrong: string[] = [];
    // ensureAdminPlatformAccessAction and the others all need payadv.platform, which only ERP1's Admin role carries.
    current = person(["payadv.access"]);
    for (const [name, fn] of Object.entries(mod)) {
      if (typeof fn !== "function") continue;
      if (!(await isRefused(() => (fn as () => Promise<unknown>)()))) wrong.push(name);
    }
    current = null;
    expect(wrong).toEqual([]);
  });
});
