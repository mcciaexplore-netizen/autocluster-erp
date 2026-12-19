/**
 * db/manual/2026-12-projects-module.sql and 2026-12-projects-permissions.sql (Module 5): the first only ADDS (ACDRI's rule: database
 * changes add things) and is safe to run twice; the second only grants the new permissions to the roles that start with them. Both are
 * listed in ORDER.txt after the Quotations files. Projects, plans, challans and the rest are created by the app, never by these files;
 * the only rows the structure file inserts are the seven standard board columns and the one settings row, both left alone if present.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_COLUMNS } from "./board";

const structure = readFileSync("db/manual/2026-12-projects-module.sql", "utf8");
const grants = readFileSync("db/manual/2026-12-projects-permissions.sql", "utf8");
const codeOf = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");
const code = codeOf(structure);
const grantCode = codeOf(grants);
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-projects-module.sql (the structure)", () => {
  it("is listed in ORDER.txt, once, after the Quotations files", () => {
    expect(order.filter((f) => f === "2026-12-projects-module.sql")).toHaveLength(1);
    for (const earlier of ["2026-12-foundation.sql", "2026-12-crm-module.sql", "2026-12-quotations-module.sql", "2026-12-quotations-permissions.sql"]) {
      expect(order.indexOf("2026-12-projects-module.sql"), earlier).toBeGreaterThan(order.indexOf(earlier));
    }
  });

  it("only adds: no DROP, DELETE, TRUNCATE or UPDATE, no changing or renaming a column", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(code).not.toMatch(bad);
  });

  it("inserts only the standard board columns and the one settings row, and leaves them alone when they are already there", () => {
    const inserts = code.match(/INSERT INTO "[a-z_]+"/g) ?? [];
    expect([...inserts].sort()).toEqual(['INSERT INTO "project_columns"', 'INSERT INTO "project_settings"']);
    expect(code.match(/ON CONFLICT[^;]*DO NOTHING/g)?.length).toBe(2);
  });

  it("has the standard columns of the app, in the same order", () => {
    for (const c of DEFAULT_COLUMNS) expect(code, c.key).toContain(`'${c.key}'`);
    const at = (k: string) => code.indexOf(`'${k}'`);
    const keys = DEFAULT_COLUMNS.map((c) => c.key);
    expect(keys.map(at)).toEqual([...keys.map(at)].sort((a, b) => a - b));
  });

  it("is safe to run twice: every table, column and index says IF NOT EXISTS", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/CREATE TABLE /g)).toBeGreaterThan(10);
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBe(count(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g));
    expect(count(/ADD CONSTRAINT /g)).toBe(count(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint/g));
  });

  it("starts with a comment saying what it is, and wraps its changes in one transaction", () => {
    expect(structure.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("makes room for each thing Module 5 stores, and extends the Module 3 and 4 tables only by adding columns", () => {
    for (const t of ["project_columns", "project_settings", "project_counters", "vendors", "projects", "project_steps", "project_events", "inward_entries", "inward_items", "project_plans", "project_plan_entries", "project_plan_notes", "project_challans", "project_challan_items", "project_deliveries"]) {
      expect(code, t).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
    }
    expect(code).toMatch(/ALTER TABLE "project_stages" ADD COLUMN IF NOT EXISTS "board_column"/);
    expect(code).toMatch(/ALTER TABLE "quote_facilities" ADD COLUMN IF NOT EXISTS "machine_code"/);
    expect(code).toMatch(/ALTER TABLE "quote_facilities" ADD COLUMN IF NOT EXISTS "calibration_due_on"/);
  });

  it("leaves what ACDRI has not chosen empty: the machine fields, the challan patterns, and how the running numbers count and restart", () => {
    for (const c of ["inward_scope", "inward_reset", "challan_out_pattern", "challan_in_pattern", "delivery_pattern", "challan_scope", "challan_reset", "feedback_link"]) {
      expect(code, c).toMatch(new RegExp(`"${c}" text\\s*(,|\\n)`));
      expect(code, c).not.toMatch(new RegExp(`"${c}"[^,;\\n]*DEFAULT`));
    }
    expect(code).toMatch(/"machine_code" text;/);
    expect(code).toMatch(/"calibration_due_on" date;/);
  });

  it("one project per enquiry, one step per stage per project, and a counter never goes backwards", () => {
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "projects" \("lead_id"\)/);
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "project_steps" \("project_id", "stage_id"\)/);
    expect(code).toMatch(/"project_counters"[\s\S]*?"key" text PRIMARY KEY/);
  });

  it("holds no person, password, key or company name of its own", () => {
    expect(code).not.toMatch(/@[a-z0-9-]+\.(com|in|org)/i);
    expect(code).not.toMatch(/password|secret|api[_-]?key|token\s*=/i);
    expect(code).not.toMatch(/ACDRI|MCCIA/);
  });
});

describe("db/manual/2026-12-projects-permissions.sql (the grants)", () => {
  it("is listed in ORDER.txt, once, right after the structure file", () => {
    expect(order.filter((f) => f === "2026-12-projects-permissions.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-projects-permissions.sql")).toBeGreaterThan(order.indexOf("2026-12-projects-module.sql"));
  });

  it("only adds role permissions, and a pair already there is left alone (safe to run twice)", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+TABLE/i, /CREATE\s+TABLE/i]) expect(grantCode).not.toMatch(bad);
    const inserts = grantCode.match(/INSERT INTO "role_permissions"/g)?.length ?? 0;
    expect(inserts).toBe(6);
    expect(grantCode.match(/ON CONFLICT DO NOTHING/g)?.length).toBe(inserts);
    expect(grantCode).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("matches the default roles in the app (permissions.ts and the authority levels), so a new install and an updated one agree", async () => {
    const { DEFAULT_ROLES } = await import("@/lib/auth/permissions");
    const part = (perm: string) => grantCode.split("INSERT INTO").find((p) => p.includes(`'${perm}'`)) ?? "";
    // What the SQL says: the names, and the authority levels, that get the permission.
    const sqlHolders = (perm: string) => {
      const p = part(perm);
      const names = (p.match(/r\.name IN \(([^)]*)\)/)?.[1] ?? "").split(",").map((x) => x.trim().replace(/'/g, "")).filter(Boolean);
      const lv = p.match(/r\.authority_level IN \(([^)]*)\)/)?.[1] ?? p.match(/r\.authority_level = (\d+)/)?.[1] ?? "";
      return [...names, ...lv.split(",").map((x) => x.trim()).filter(Boolean).map((n) => DEFAULT_ROLES.find((r) => r.authorityLevel === Number(n))!.name)].sort();
    };
    for (const perm of ["projects.view", "projects.edit", "projects.steps", "projects.plan", "projects.run", "projects.material"]) {
      const inApp = DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name).sort();
      expect(sqlHolders(perm), perm).toEqual(inApp);
    }
  });

  it("the head of a department plans; the Execution team starts tests; material in and challans are Material Planning's and Store's", async () => {
    const { DEFAULT_ROLES } = await import("@/lib/auth/permissions");
    const holders = (perm: string) => DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name);
    expect(holders("projects.plan").sort()).toEqual(["Admin", "Level 4: HOD", "Manager"]);
    expect(holders("projects.run")).toEqual(expect.arrayContaining(["Level 6: Execution Team", "Level 4: HOD"]));
    expect(holders("projects.run")).not.toContain("Level 7: Material Planning");
    expect(holders("projects.material")).toEqual(expect.arrayContaining(["Level 7: Material Planning", "Level 8: Store", "Store"]));
    expect(holders("projects.material")).not.toContain("Level 6: Execution Team");
    // Management sees everything and changes nothing.
    for (const lv of ["Level 12: AGM", "Level 13: MD"]) {
      const mine = DEFAULT_ROLES.find((r) => r.name === lv)!.permissions.filter((p) => p.startsWith("projects."));
      expect(mine, lv).toEqual(["projects.view"]);
    }
  });
});
