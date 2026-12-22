/**
 * Issue #79: db/manual/2026-12-hr-no-crm.sql takes crm.view, crm.edit and customers.view away from the app's own role named HR in an existing
 * database, and nothing else. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_hrcrm npx vitest run --project db tests/hr-no-crm.db.test.ts
 */
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const FILE = readFileSync("db/manual/2026-12-hr-no-crm.sql", "utf8");

const holds = async (roleName: string) => (await db.select({ p: s.rolePermissions.permission }).from(s.rolePermissions).innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId)).where(eq(s.roles.name, roleName))).map((r) => r.p).sort();
const everything = async () => (await db.select({ r: s.rolePermissions.roleId, p: s.rolePermissions.permission }).from(s.rolePermissions)).map((x) => `${x.r}|${x.p}`).sort();
const run = () => pool.query(FILE);

describe.skipIf(skip)("Issue #79: the SQL that takes the CRM away from HR (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
    });
    await ensureDefaultRoles(db);
    // An existing database as 2026-12-go-live-halls.sql made it: HR holds the CRM and Customers.
    const [hr] = await db.select({ id: s.roles.id }).from(s.roles).where(eq(s.roles.name, "HR"));
    await db.insert(s.rolePermissions).values(["crm.view", "crm.edit", "customers.view"].map((permission) => ({ roleId: hr.id, permission }))).onConflictDoNothing();
  }, 120_000);
  afterAll(() => pool.end());

  it("the starting point is the old grants", async () => {
    expect(await holds("HR")).toEqual(expect.arrayContaining(["crm.edit", "crm.view", "customers.view"]));
  });

  it("an HR role an admin made by hand (not one of the app's own) is left alone", async () => {
    await db.update(s.roles).set({ isSystem: false }).where(eq(s.roles.name, "HR"));
    const before = await everything();
    await run();
    expect(await everything()).toEqual(before);
    await db.update(s.roles).set({ isSystem: true }).where(eq(s.roles.name, "HR"));
  });

  it("removes exactly those three rows of HR and touches no other role or permission", async () => {
    const hrBefore = await holds("HR");
    const everyoneElseBefore = (await everything()).length - hrBefore.length;
    const level2 = await holds("Level 2: Quotation");
    const level3 = await holds("Level 3: ERP / Sales Order");
    const level11 = await holds("Level 11: Finance");
    const sales = await holds("Sales");
    await run();
    const hrAfter = await holds("HR");
    expect(hrAfter).toEqual(hrBefore.filter((p) => !["crm.view", "crm.edit", "customers.view"].includes(p)));
    expect(hrAfter).toEqual(expect.arrayContaining(["openings.manage", "careers.applications", "hr.manage", "approvals.hr_approve", "attendance.admin"]));
    expect((await everything()).length).toBe(everyoneElseBefore + hrAfter.length);
    expect(await holds("Level 2: Quotation")).toEqual(level2);
    expect(await holds("Level 3: ERP / Sales Order")).toEqual(level3);
    expect(await holds("Level 11: Finance")).toEqual(level11);
    expect(await holds("Sales")).toEqual(sales);
    for (const n of ["Level 2: Quotation", "Level 3: ERP / Sales Order", "Level 11: Finance"]) expect(await holds(n), n).toContain("crm.edit");
  });

  it("is safe to run twice: the second run changes nothing", async () => {
    const before = await everything();
    await run();
    expect(await everything()).toEqual(before);
  });
});
