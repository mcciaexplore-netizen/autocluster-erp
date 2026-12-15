/**
 * Employees from the meal app (scripts/meals/employees.ts): the export file is parsed, and with rows passed in a check-only run
 * writes nothing, --apply adds people without sign-in (role Operator) through the onboarding import's Staff path, departments are
 * matched by name or created as office departments, removed / inactive / email problems are left out, someone already in the
 * ERP is left as they are, and a second --apply changes nothing. DEMO_MODE refuses.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { createAuth } from "@/lib/auth/better-auth";
import { Store } from "@/lib/hrstudio/server/store";
import { ensureHrSession } from "@/lib/hrstudio/sso";
import { wipe } from "@/scripts/demo-data";
import { departmentCode, formatMealReport, importMealEmployees, parseMealExport, type MealDepartment, type MealEmployee } from "@/scripts/meals/employees";
import { importOnboardingRows } from "@/scripts/onboarding/importer";
import { TAB } from "@/scripts/onboarding/sheets";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const auth = createAuth(db);

const departments: MealDepartment[] = [
  { id: "1", name: "Human  resources", isActive: true },
  { id: "2", name: "Canteen", isActive: true },
  { id: "3", name: "Old Dept", isActive: false },
  { id: "4", name: "Security Team", isActive: true },
];
const emp = (id: number, over: Partial<MealEmployee>): MealEmployee => ({ id: String(id), employeeCode: `E${id}`, fullName: `Person ${id}`, email: `p${id}@meals.test`, phone: null, departmentId: null, isActive: true, archived: false, ...over });
const employees: MealEmployee[] = [
  emp(1, { fullName: "Asha  Patil", email: "asha@meals.test", departmentId: "1" }),
  emp(2, { fullName: "Bob Kale", email: "BOB@meals.test", departmentId: "2", phone: "+91 98220 00011" }),
  emp(3, { fullName: "Chitra Rao", email: "chitra@meals.test" }),
  emp(4, { fullName: "Removed Person", archived: true, departmentId: "3" }),
  emp(5, { fullName: "Inactive Person", isActive: false }),
  emp(6, { fullName: "Dup One", email: "dup@meals.test" }),
  emp(7, { fullName: "Dup Two", email: "DUP@meals.test" }),
  emp(8, { fullName: "No Email", email: "" }),
  emp(9, { fullName: "Already Admin", email: "admin@meals.test" }),
];
const data = { departments, employees };

async function counts() {
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0].n;
  return {
    users: await n(db.select({ n: sql<number>`count(*)::int` }).from(s.appUsers)),
    departments: await n(db.select({ n: sql<number>`count(*)::int` }).from(s.departments)),
    authUsers: await n(db.select({ n: sql<number>`count(*)::int` }).from(s.authUsers)),
  };
}

describe.skipIf(skip)("meal app employees import (database)", () => {
  let hr: Store;

  beforeAll(async () => {
    process.env.DEMO_MODE = "false";
    await wipe(db);
    await db.execute(sql`truncate branches, designations, apr_approver_rules, apr_departments, apr_branches restart identity cascade`);
    const { rows } = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' and tablename like 'pa\_%'`);
    await db.execute(sql.raw(`truncate ${rows.map((r) => `"${r.tablename}"`).join(", ")} restart identity cascade`));
    hr = new Store(":memory:");
    await ensureHrSession(hr, { name: "HR Owner", email: "owner@meals.test", admin: true, companyName: async () => "Meals Test" } as never, "");
    // The ERP already has HR (by another code) and an Admin who also eats in the canteen.
    const seeded = await importOnboardingRows(
      db,
      auth,
      {
        [TAB.departments]: [{ code: "HRD", name: "Human Resources", isLab: "No" }],
        [TAB.staff]: [{ name: "Already Admin", email: "admin@meals.test", role: "Admin", canSignIn: "Yes" }],
      },
      { apply: true, hrStore: hr },
    );
    expect(seeded.problems).toEqual([]);
  });

  afterAll(async () => {
    await hr?.close();
    await pool.end();
  });

  it("reads the export file (JSON lines from export-employees.sql) and refuses bad lines", () => {
    // As the mysql client writes them with -N -B -r (taken from a real run of export-employees.sql on a scratch copy of the schema).
    const file = [
      '{"code": "M1", "name": "Asha \\"AP\\" Patil", "email": "asha@meals.test", "phone": "9822000010", "company": "Example Pvt Ltd", "department": "Human  resources"}',
      '{"code": "M2", "name": "Bob\\\\Kale", "email": "bob@meals.test", "phone": "+91 98220 00011", "company": null, "department": "Canteen"}',
      '{"code": "M3", "name": "Chitra Rao", "email": "chitra@meals.test", "phone": null, "company": null, "department": null}',
      '{"code": "M4", "name": "Dee", "email": null, "phone": null, "company": null, "department": "human resources"}',
      "",
    ].join("\n");
    const p = parseMealExport(file);
    expect(p.problems).toEqual([]);
    expect(p.employees.map((e) => [e.employeeCode, e.fullName, e.departmentId])).toEqual([
      ["M1", 'Asha "AP" Patil', "human resources"],
      ["M2", "Bob\\Kale", "canteen"],
      ["M3", "Chitra Rao", null],
      ["M4", "Dee", "human resources"],
    ]);
    expect(p.departments.map((d) => d.name)).toEqual(["Human resources", "Canteen"]);
    // Without -r the client doubles backslashes: the line no longer reads, and nothing is imported.
    const bad = parseMealExport('{"code": "M1", "name": "Asha \\\\"AP\\\\" Patil", "email": "a@b.test", "phone": null, "company": null, "department": null}\n{"code": "M1", "name": "x", "email": null, "phone": null, "company": null, "department": null}\n[1]\n{"code": 5, "name": {"a": 1}, "email": null, "phone": null, "company": null, "department": null}');
    expect(bad.problems).toEqual([
      "Line 1: not a JSON object. Make the file with export-employees.sql and the -r option.",
      "Line 3: not a JSON object.",
      "Line 4: a value has the wrong type (expected text or null).",
    ]);
    expect(parseMealExport("\n").problems).toEqual(["The file has no employees in it."]);
    expect(parseMealExport('{"code":"A","name":"X","email":null,"phone":null,"company":null,"department":null}\n{"code":"A","name":"Y","email":null,"phone":null,"company":null,"department":null}').problems).toEqual(["Line 2: the employee code A is in the file twice."]);
  });

  it("makes short, unique office department codes from names", () => {
    const taken = new Set(["HR", "CAN"]);
    expect(departmentCode("Human Resources", taken)).toBe("HR2");
    expect(departmentCode("Canteen", taken)).toBe("CAN2");
    expect(departmentCode("Security Team", taken)).toBe("ST");
    expect(departmentCode("3D Lab", taken)).toBe("D3L");
    expect(departmentCode("X", taken)).toMatch(/^[A-Z][A-Z0-9]{1,9}$/);
  });

  it("refuses on the demo site", async () => {
    process.env.DEMO_MODE = "true";
    try {
      const before = await counts();
      const r = await importMealEmployees(db, auth, data, { apply: true, hrStore: hr });
      expect(r.ok).toBe(false);
      expect(r.lines.join(" ")).toMatch(/DEMO_MODE is true/);
      expect(await counts()).toEqual(before);
    } finally {
      process.env.DEMO_MODE = "false";
    }
  });

  it("check only writes nothing and lists who would be added", async () => {
    const before = await counts();
    const r = await importMealEmployees(db, auth, data, { apply: false, hrStore: hr });
    expect(r.ok).toBe(true);
    expect(r.applied).toBe(false);
    expect(r.toAdd.map((p) => p.email).sort()).toEqual(["asha@meals.test", "bob@meals.test", "chitra@meals.test"]);
    expect(r.newDepartments).toEqual([
      { code: "CAN", name: "Canteen" },
      { code: "ST", name: "Security Team" },
    ]);
    const text = formatMealReport(r);
    expect(text).toMatch(/2 removed or inactive/);
    expect(text).toMatch(/Dup One .* more than one employee/);
    expect(text).toMatch(/Dup Two .* more than one employee/);
    expect(text).toMatch(/No Email .* no email/);
    expect(text).toMatch(/Already in the ERP .*: 1/);
    expect(await counts()).toEqual(before);
  });

  it("--apply adds people without sign-in, matches and creates office departments", async () => {
    const r = await importMealEmployees(db, auth, data, { apply: true, hrStore: hr });
    expect(formatMealReport(r)).not.toMatch(/Problems/);
    expect(r.ok).toBe(true);
    expect(r.applied).toBe(true);

    const depts = await db.select().from(s.departments);
    expect(depts.map((d) => [d.code, d.name, d.isLab]).sort()).toEqual([
      ["CAN", "Canteen", false],
      ["HRD", "Human Resources", false],
      ["ST", "Security Team", false],
    ]);
    const users = await db.select().from(s.appUsers);
    const user = (email: string) => users.find((u) => u.email === email)!;
    for (const email of ["asha@meals.test", "bob@meals.test", "chitra@meals.test"]) expect(user(email)).toMatchObject({ canSignIn: false, authUserId: null });
    expect(user("bob@meals.test")).toMatchObject({ fullName: "Bob Kale", mobile: "9822000011", allDepartments: false });
    expect(user("chitra@meals.test").allDepartments).toBe(true);
    const deptOf = async (email: string) => (await db.select().from(s.userDepartments).where(eq(s.userDepartments.userId, user(email).id))).map((d) => d.deptCode);
    expect(await deptOf("asha@meals.test")).toEqual(["HRD"]);
    expect(await deptOf("bob@meals.test")).toEqual(["CAN"]);
    const roles = await db.select({ email: s.appUsers.email, role: s.roles.name }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).innerJoin(s.appUsers, eq(s.appUsers.id, s.userRoles.userId));
    expect(roles.filter((x) => x.email?.endsWith("@meals.test") && x.email !== "admin@meals.test").every((x) => x.role === "Operator")).toBe(true);
    // The Admin already in the ERP is left exactly as they were.
    expect(user("admin@meals.test")).toMatchObject({ canSignIn: true });
    expect(roles.find((x) => x.email === "admin@meals.test")?.role).toBe("Admin");
    // Nobody removed, inactive or with an email problem came in.
    expect(users.some((u) => /p4@|p5@|dup@/.test(u.email ?? "") || u.fullName === "No Email")).toBe(false);
    // HR Studio: they are employees through the directory sync.
    const [ws] = await hr.db.prepare("SELECT id FROM organizations").all();
    const hrPeople = await hr.list(String(ws.id), "employees");
    for (const email of ["asha@meals.test", "bob@meals.test", "chitra@meals.test"]) expect(hrPeople.some((e) => e.email === email && e.erpUserId)).toBe(true);
  });

  it("a second --apply changes nothing", async () => {
    const before = await counts();
    const usersBefore = (await db.select().from(s.appUsers)).map((u) => `${u.id}:${u.updatedAt.toISOString()}`).sort();
    const r = await importMealEmployees(db, auth, data, { apply: true, hrStore: hr });
    expect(r.ok).toBe(true);
    expect(r.toAdd).toEqual([]);
    expect(r.newDepartments).toEqual([]);
    expect(r.lines.join(" ")).toMatch(/Nothing to add/);
    expect(await counts()).toEqual(before);
    expect((await db.select().from(s.appUsers)).map((u) => `${u.id}:${u.updatedAt.toISOString()}`).sort()).toEqual(usersBefore);
  });
});
