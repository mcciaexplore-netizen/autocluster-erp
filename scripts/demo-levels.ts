/**
 * Demo people for ACDRI's 13 authority levels (Issue #81): one made-up person for each level, every one called "Demo ...", each holding
 * ONLY that level's role (plus "Demo HR" with the HR role). They are what "Try it as..." and the Switch role menu sign in as.
 * Run from loadModuleDemos (scripts/demo-modules.ts): db:reset and db:seed already have them (db/demo-users.ts adds them with the other demo
 * users), and demo:load tops them up on a database that already holds data, such as the shared Preview test database.
 *
 * It ONLY ADDS (rules in scripts/demo-kit.ts). A person is found by name: one who is already there is left exactly as they are (name,
 * roles, departments, sign-in, nothing is updated); one who is missing is made, with the level's role and nothing else. No existing person,
 * role assignment, department or Organisation place is changed or removed. The heads of departments are not touched either (a department has
 * one head, so making "Demo HOD" a head would replace the head who is there: that is done in Settings > Organisation, by a person).
 * Two Organisation places are ADDED where there is room: the AGM and the MD places take up to three people each, so "Demo AGM" and
 * "Demo MD" are added beside whoever is there, and "Demo Assistant Manager" is added as an Assistant Manager of RPL and ENV.
 */
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { demoEmail, LEVEL_DEMO_USERS } from "../db/demo-users";
import { MAX_LEADERS } from "../db/org-writer";
import { setUserRoles } from "../db/role-writer";
import { appUsers, departments, deptPeople, orgLeaders, roles, teamMembers, userDepartments } from "../db/schema";
import { createSignInUser } from "../db/user-writer";
import { createAuth } from "../lib/auth/better-auth";
import { isDemoMode } from "../lib/auth/demo-mode";
import { DemoRun, runFor } from "./demo-kit";

const key = (name: string) => `levels:person:${name}`;

export async function loadLevelDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  if (!isDemoMode()) return void kit.skip("levels:all", "Demo people for the 13 levels", "DEMO_MODE is not true on this site");

  const roleRows = await db.select({ id: roles.id, name: roles.name }).from(roles).where(inArray(roles.name, LEVEL_DEMO_USERS.flatMap((u) => u.roles)));
  const roleId = new Map(roleRows.map((r) => [r.name, r.id]));
  const deptCodes = new Set((await db.select({ code: departments.code }).from(departments)).map((d) => d.code));
  const byName = async (name: string) => (await db.select({ id: teamMembers.id }).from(teamMembers).where(sql`lower(${teamMembers.name}) = lower(${name})`))[0];

  for (const u of LEVEL_DEMO_USERS) {
    const missingRole = u.roles.find((r) => !roleId.has(r));
    if (missingRole) {
      kit.skip(key(u.name), `Demo person ${u.name}`, `the role "${missingRole}" is not in this database yet`);
      continue;
    }
    await kit.piece(
      key(u.name),
      `Demo person ${u.name} (${u.roles.join(", ")})`,
      async () => !!(await byName(u.name)), // anyone with this name, however they were made, is left alone
      async () => {
        await db.transaction(async (tx) => {
          const made = await createSignInUser(tx, createAuth(tx), {
            name: u.name,
            email: demoEmail(u.name),
            password: randomBytes(24).toString("base64url"), // never shown, never used: "Try it as" signs in without it
            isDemo: true,
          });
          await tx.update(appUsers).set({ allDepartments: u.depts === "all" }).where(eq(appUsers.id, made.id));
          if (u.depts !== "all") {
            const own = u.depts.filter((d) => deptCodes.has(d));
            if (own.length) await tx.insert(userDepartments).values(own.map((deptCode) => ({ userId: made.id, deptCode })));
          }
          await setUserRoles(tx, made.id, u.roles.map((r) => roleId.get(r)!));
        });
      },
    );
  }

  // Organisation places, added only where there is room, beside whoever is already there.
  const idOf = async (name: string) => (await db.select({ id: appUsers.id }).from(appUsers).where(sql`lower(${appUsers.fullName}) = lower(${name})`))[0]?.id;
  for (const [name, position] of [["Demo AGM", "AGM"], ["Demo MD", "MD"]] as const) {
    await kit.piece(
      `levels:place:${position}`,
      `${name} as one of the ${position} places (added only while fewer than ${MAX_LEADERS} are filled)`,
      async () => {
        const id = await idOf(name);
        const there = await db.select({ userId: orgLeaders.userId }).from(orgLeaders).where(eq(orgLeaders.position, position));
        return there.length >= MAX_LEADERS || (!!id && there.some((t) => t.userId === id));
      },
      async () => {
        const id = (await idOf(name))!;
        await db.insert(orgLeaders).values({ position, userId: id }).onConflictDoNothing();
      },
      [key(name)],
    );
  }
  await kit.piece(
    "levels:place:assistant",
    "Demo Assistant Manager as an Assistant Manager of RPL and ENV",
    async () => {
      const id = await idOf("Demo Assistant Manager");
      const have = id ? await db.select({ d: deptPeople.deptCode }).from(deptPeople).where(and(eq(deptPeople.userId, id), eq(deptPeople.position, "ASSISTANT"))) : [];
      return ["RPL", "ENV"].filter((d) => deptCodes.has(d)).every((d) => have.some((h) => h.d === d));
    },
    async () => {
      const id = (await idOf("Demo Assistant Manager"))!;
      const rows = ["RPL", "ENV"].filter((d) => deptCodes.has(d)).map((deptCode) => ({ deptCode, userId: id, position: "ASSISTANT" }));
      if (rows.length) await db.insert(deptPeople).values(rows).onConflictDoNothing();
    },
    [key("Demo Assistant Manager")],
  );

  log(kit.summary("Demo people for the 13 levels", from));
}
