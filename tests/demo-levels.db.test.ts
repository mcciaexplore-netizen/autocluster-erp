/**
 * Issue #81: the demo people for ACDRI's 13 authority levels (scripts/demo-levels.ts).
 *  - on a database that looks like the shared Preview one (older demo people already there, with generic roles and Organisation places), the
 *    loader only ADDS: 13 level people + Demo HR, each with only its role; every older row is byte-for-byte what it was;
 *  - a person who is already there under one of the new names is left exactly as they are (roles, departments, sign-in);
 *  - a dry run writes nothing (read-only session) and says it would add 14 people;
 *  - run again: it adds nothing and changes not one row;
 *  - the AGM and MD places take the new person only while fewer than three are filled.
 * Runs on the local test database only; use your own TEST_DATABASE_URL name (acdri_test_levels) when other work shares acdri_test.
 */
import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type DB } from "@/db/client";
import { demoEmail, LEVEL_DEMO_USERS } from "@/db/demo-users";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles, setUserRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { createSignInUser } from "@/db/user-writer";
import { createAuth } from "@/lib/auth/better-auth";
import { AUTHORITY_LEVELS } from "@/lib/org/authority-levels";
import { wipe } from "@/scripts/demo-data";
import { DemoRun } from "@/scripts/demo-kit";
import { loadLevelDemo } from "@/scripts/demo-levels";
import { clearWipeLeftovers, TEST_DB_URL, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
vi.mock("@/db", () => ({ db }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: {} } }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => null }));

const roPool = createPool(TEST_DB_URL, 2);
roPool.on("connect", (client) => void client.query("set default_transaction_read_only = on"));
const roDb: DB = createDb(roPool);

const quiet = () => {};
const levelNames = LEVEL_DEMO_USERS.map((u) => u.name);
const auth = createAuth(db);

/** Every row about people who are NOT among the new ones, as text: equal before and after means none of them changed. */
async function olderRows() {
  const names = sql.join(levelNames.map((n) => sql`${n}`), sql`, `);
  const q = async (text: ReturnType<typeof sql>) => (await db.execute<{ r: string }>(text)).rows.map((x) => x.r).sort();
  return {
    people: await q(sql`select a::text as r from app_users a where a.full_name not in (${names})`),
    roles: await q(sql`select ur::text as r from user_roles ur join app_users a on a.id = ur.user_id where a.full_name not in (${names})`),
    depts: await q(sql`select ud::text as r from user_departments ud join app_users a on a.id = ud.user_id where a.full_name not in (${names})`),
    team: await q(sql`select t::text as r from team_members t where t.name not in (${names})`),
    roleDefs: await q(sql`select r::text as r from roles r`),
  };
}
const rolesOf = async (name: string) =>
  (await db.select({ n: s.roles.name }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).innerJoin(s.appUsers, eq(s.appUsers.id, s.userRoles.userId)).where(eq(s.appUsers.fullName, name))).map((r) => r.n).sort();
const deptsOf = async (name: string) =>
  (await db.select({ d: s.userDepartments.deptCode }).from(s.userDepartments).innerJoin(s.appUsers, eq(s.appUsers.id, s.userDepartments.userId)).where(eq(s.appUsers.fullName, name))).map((r) => r.d).sort();

async function oldPerson(name: string, roleNames: string[], depts: string[] | "all") {
  const roles = await ensureDefaultRoles(db);
  const made = await createSignInUser(db, auth, { name, email: demoEmail(name), password: randomBytes(24).toString("base64url"), isDemo: true });
  await db.update(s.appUsers).set({ allDepartments: depts === "all" }).where(eq(s.appUsers.id, made.id));
  if (depts !== "all") await db.insert(s.userDepartments).values(depts.map((deptCode) => ({ userId: made.id, deptCode })));
  await setUserRoles(db, made.id, roleNames.map((r) => roles[r]));
  return made.id;
}

let agmId = "";
let oldAgm2 = "";
beforeAll(async () => {
  if (skip) return;
  process.env.DEMO_MODE = "true";
  await db.transaction(async (tx) => {
    await wipe(tx);
    await clearWipeLeftovers(tx);
  });
  await ensureFoundation(db);
  await ensureDefaultRoles(db);
  // What the shared Preview database looks like: older demo people with generic roles, and Organisation places already filled.
  agmId = await oldPerson("Older Person AGM", ["Manager", "Level 12: AGM"], "all");
  oldAgm2 = await oldPerson("Older Person Second AGM", ["Viewer", "Level 12: AGM"], "all");
  const headId = await oldPerson("Older Person Head", ["HOD", "Level 4: HOD"], ["RPL", "ENV"]);
  await db.insert(s.orgLeaders).values([{ position: "AGM", userId: agmId }, { position: "AGM", userId: oldAgm2 }, { position: "MD", userId: agmId }]);
  await db.delete(s.deptPeople).where(sql`dept_code in ('RPL', 'ENV')`);
  await db.insert(s.deptPeople).values([{ deptCode: "RPL", userId: headId, position: "HEAD" }, { deptCode: "ENV", userId: headId, position: "HEAD" }]);
  // Someone who already has one of the new names, with other roles: they must be left exactly as they are.
  await oldPerson("Demo Store", ["Viewer"], ["RPT"]);
}, 120_000);
afterAll(async () => {
  delete process.env.DEMO_MODE;
  await roPool.end();
  await pool.end();
});

describe.skipIf(skip)("demo people for the 13 authority levels (database)", () => {
  it("a dry run writes nothing and says it would add the new people (the one already there is left alone)", async () => {
    const before = await olderRows();
    const lines: string[] = [];
    const run = new DemoRun(roDb, (m) => lines.push(m), { dryRun: true });
    await loadLevelDemo(roDb, quiet, run);
    const text = lines.join("\n");
    expect(text).toMatch(/WOULD ADD\s+Demo person Demo Customer Support/);
    expect(text).toMatch(/there\s+Demo person Demo Store/);
    expect(run.counts.wouldAdd).toBeGreaterThanOrEqual(13); // 13 people (14 less the one already there) plus the places that follow
    expect((await db.select().from(s.appUsers).where(eq(s.appUsers.fullName, "Demo Customer Support"))).length).toBe(0);
    expect(await olderRows()).toEqual(before);
  });

  it("adds each level person with ONLY that level's role, a Demo name and a .example address, and changes no older row", async () => {
    const before = await olderRows();
    const run = new DemoRun(db, quiet);
    await loadLevelDemo(db, quiet, run);
    // 14 people in the list, 13 made (Demo Store was there already) and 2 + 1 places added.
    expect(run.counts.added).toBe(13 + 3);
    for (const l of AUTHORITY_LEVELS) {
      const person = LEVEL_DEMO_USERS.find((u) => u.roles.includes(l.roleName))!;
      if (person.name === "Demo Store") continue; // checked below
      expect(await rolesOf(person.name), person.name).toEqual([l.roleName]);
      const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.fullName, person.name));
      expect(u.isDemo).toBe(true);
      expect(u.canSignIn).toBe(true);
      expect(u.email).toMatch(/^demo\.[a-z.]+@demo\.erpone\.example$/);
      expect(u.allDepartments).toBe(person.depts === "all");
      if (person.depts !== "all") expect(await deptsOf(person.name)).toEqual([...person.depts].sort());
    }
    expect(await rolesOf("Demo HR")).toEqual(["HR"]);
    // The older rows (people, their roles, their departments, the role definitions) are exactly what they were.
    expect(await olderRows()).toEqual(before);
  });

  it("leaves a person who already has one of the new names exactly as they are", async () => {
    expect(await rolesOf("Demo Store")).toEqual(["Viewer"]);
    expect(await deptsOf("Demo Store")).toEqual(["RPT"]);
    const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.fullName, "Demo Store"));
    expect(u.allDepartments).toBe(false);
  });

  it("adds Demo AGM beside the AGM places (room for a third), but not to the MD or head places already filled by others", async () => {
    const places = async (position: string) => (await db.select({ n: s.appUsers.fullName }).from(s.orgLeaders).innerJoin(s.appUsers, eq(s.appUsers.id, s.orgLeaders.userId)).where(eq(s.orgLeaders.position, position))).map((r) => r.n).sort();
    expect(await places("AGM")).toEqual(["Demo AGM", "Older Person AGM", "Older Person Second AGM"]);
    expect(await places("MD")).toEqual(["Demo MD", "Older Person AGM"]);
    // Department heads are not touched: the older head is still the head of RPL and ENV, and Demo HOD is not one.
    const heads = (await db.select({ n: s.appUsers.fullName, d: s.deptPeople.deptCode }).from(s.deptPeople).innerJoin(s.appUsers, eq(s.appUsers.id, s.deptPeople.userId)).where(eq(s.deptPeople.position, "HEAD"))).filter((h) => ["RPL", "ENV"].includes(h.d));
    expect(heads.map((h) => h.n).sort()).toEqual(["Older Person Head", "Older Person Head"]);
    const assistants = (await db.select({ d: s.deptPeople.deptCode }).from(s.deptPeople).innerJoin(s.appUsers, eq(s.appUsers.id, s.deptPeople.userId)).where(eq(s.appUsers.fullName, "Demo Assistant Manager"))).map((r) => r.d).sort();
    expect(assistants).toEqual(["ENV", "RPL"]);
  });

  it("run again: it adds nothing and changes not one row", async () => {
    const fp = async () => (await db.execute<{ t: string; h: string }>(sql`
      select t.tablename as t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I', t.tablename), false, true, '')))[1]::text as h
      from pg_tables t where t.schemaname = 'public' order by 1`)).rows;
    const rows = async () => {
      const out: string[] = [];
      for (const t of ["app_users", "team_members", "user_roles", "user_departments", "org_leaders", "dept_people", "roles", "auth_users", "auth_accounts"]) {
        out.push(...(await db.execute<{ r: string }>(sql.raw(`select x::text as r from "${t}" x`))).rows.map((x) => `${t}|${x.r}`));
      }
      return out.sort();
    };
    const a = await rows();
    const countsBefore = await fp();
    const run = new DemoRun(db, quiet);
    await loadLevelDemo(db, quiet, run);
    expect(run.counts.added).toBe(0);
    expect(run.counts.wouldAdd).toBe(0);
    expect(await rows()).toEqual(a);
    expect(await fp()).toEqual(countsBefore);
  });

  it("does nothing, and says so, unless DEMO_MODE is true", async () => {
    delete process.env.DEMO_MODE;
    const lines: string[] = [];
    const run = new DemoRun(db, (m) => lines.push(m), { dryRun: true });
    await loadLevelDemo(db, quiet, run);
    expect(lines.join("\n")).toMatch(/DEMO_MODE is not true/);
    expect(run.counts.added + run.counts.wouldAdd).toBe(0);
    process.env.DEMO_MODE = "true";
  });
});
