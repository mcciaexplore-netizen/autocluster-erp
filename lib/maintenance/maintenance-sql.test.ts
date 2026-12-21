/**
 * db/manual/2026-12-maintenance-module.sql and 2026-12-maintenance-permissions.sql (Module 9, Maintenance and calibration): the first only
 * ADDS (ACDRI's rule: database changes add things) and is safe to run twice; the second only grants the new permissions to the roles that
 * start with them. Both are listed in ORDER.txt. Machines, calibrations, requests and AMCs are created by the app, never by these files;
 * the one row the structure file inserts is the settings row, with the values ACDRI has not chosen left empty or Off.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";

const structure = readFileSync("db/manual/2026-12-maintenance-module.sql", "utf8").replace(/\r/g, "");
const grants = readFileSync("db/manual/2026-12-maintenance-permissions.sql", "utf8").replace(/\r/g, "");
// Pratik's answers added one grant in a file of its own (the permissions file is already applied and never edited): Level 5 may add machines.
const answers = readFileSync("db/manual/2026-12-maintenance-answers.sql", "utf8").replace(/\r/g, "");
const codeOf = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");
const code = codeOf(structure);
const grantCode = codeOf(grants);
const answersCode = codeOf(answers);
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-maintenance-module.sql (the structure)", () => {
  it("is listed in ORDER.txt, once, after the Lab work files", () => {
    expect(order.filter((f) => f === "2026-12-maintenance-module.sql")).toHaveLength(1);
    for (const earlier of ["2026-12-foundation.sql", "2026-12-quotations-module.sql", "2026-12-lab-module.sql", "2026-12-lab-permissions.sql"]) {
      expect(order.indexOf("2026-12-maintenance-module.sql"), earlier).toBeGreaterThan(order.indexOf(earlier));
    }
  });

  it("only adds: no DROP, DELETE, TRUNCATE or UPDATE, no changing or renaming anything that exists", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+COLUMN/i, /ALTER\s+TABLE/i, /RENAME/i, /SET NOT NULL/i]) expect(code).not.toMatch(bad);
  });

  it("is safe to run twice: every table and index says IF NOT EXISTS, and the one insert leaves a row that is already there alone", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/CREATE TABLE /g)).toBe(11);
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBeGreaterThan(0);
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBe(count(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g));
    expect(count(/INSERT INTO /g)).toBe(1);
    expect(count(/ON CONFLICT[^;]*DO NOTHING/g)).toBe(1);
  });

  it("starts with a comment saying what it is, and wraps its changes in one transaction", () => {
    expect(structure.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("makes room for each thing Maintenance stores, and leaves every other table alone", () => {
    for (const t of [
      "mnt_settings", "mnt_counters", "mnt_equipment", "mnt_calibrations", "mnt_pm_schedules", "mnt_requests", "mnt_downtime", "mnt_amcs", "mnt_amc_machines",
      "mnt_amc_visits", "mnt_history",
    ]) {
      expect(code, t).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
    }
  });

  it("leaves what ACDRI has not chosen empty or Off: the equipment ID pattern is empty and the hard-block policy is Off", () => {
    expect(code).toContain(`"equipment_id_pattern" text DEFAULT '' NOT NULL`);
    expect(code).toContain(`"hard_block_policy" text DEFAULT 'OFF' NOT NULL`);
    expect(code).toMatch(/CONSTRAINT "mnt_settings_policy_check" CHECK \("hard_block_policy" in \('OFF', 'WARN', 'BLOCK'\)\)/);
    expect(code).toMatch(/INSERT INTO "mnt_settings" \("id"\) VALUES \(1\) ON CONFLICT DO NOTHING;/);
  });

  it("a machine's ID is never used twice (any capital letters), and one machine is active per rate-card facility", () => {
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "mnt_equipment_id_uq" ON "mnt_equipment" \(lower\("equipment_id"\)\)/);
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "mnt_equipment_facility_uq" ON "mnt_equipment" \("facility_id"\) WHERE "facility_id" is not null and "status" <> 'RETIRED'/);
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "mnt_requests" \("request_no"\)/);
  });

  it("holds no company, person, password, key, equipment ID or rate of its own: those are typed in the app", () => {
    expect(code).not.toMatch(/@[a-z0-9-]+\.(com|in|org)/i);
    expect(code).not.toMatch(/password|secret|api[_-]?key|token\s*=/i);
    expect(code).not.toMatch(/ACDRI|MCCIA|NABL|\bCIN\b/);
    expect(code.match(/INSERT INTO/g)).toHaveLength(1);
  });
});

describe("db/manual/2026-12-maintenance-permissions.sql (the grants)", () => {
  const PERMS = ["maintenance.view", "maintenance.equipment", "maintenance.calibration", "maintenance.request", "maintenance.manage", "maintenance.amc", "maintenance.settings"];

  it("is listed in ORDER.txt, once, right after the structure file", () => {
    expect(order.filter((f) => f === "2026-12-maintenance-permissions.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-maintenance-permissions.sql")).toBe(order.indexOf("2026-12-maintenance-module.sql") + 1);
  });

  it("only adds role permissions, and a pair already there is left alone (safe to run twice)", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+TABLE/i, /CREATE\s+TABLE/i]) expect(grantCode).not.toMatch(bad);
    const inserts = grantCode.match(/INSERT INTO "role_permissions"/g)?.length ?? 0;
    expect(inserts).toBe(PERMS.length);
    expect(grantCode.match(/ON CONFLICT DO NOTHING/g)?.length).toBe(inserts);
    expect(grantCode).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("matches the default roles in the app (permissions.ts and the authority levels), so a new install and an updated one agree", () => {
    const parts = (perm: string) => `${grantCode}\n${answersCode}`.split("INSERT INTO").filter((p) => p.includes(`'${perm}'`));
    const sqlHolders = (perm: string) => {
      const holders = parts(perm).flatMap((p) => {
        const names = (p.match(/r\.name IN \(([^)]*)\)/)?.[1] ?? p.match(/r\.name = '([^']*)'/)?.[1] ?? "").split(",").map((x) => x.trim().replace(/'/g, "")).filter(Boolean);
        const lv = p.match(/r\.authority_level IN \(([^)]*)\)/)?.[1] ?? p.match(/r\.authority_level = (\d+)/)?.[1] ?? "";
        return [...names, ...lv.split(",").map((x) => x.trim()).filter(Boolean).map((n) => DEFAULT_ROLES.find((r) => r.authorityLevel === Number(n))!.name)];
      });
      return [...new Set(holders)].sort();
    };
    for (const perm of PERMS) {
      const inApp = DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name).sort();
      expect(sqlHolders(perm), perm).toEqual(inApp);
    }
  });

  it("the HOD and Assistant Manager raise requests, Purchase / Store / Maintenance works them, Management only looks, and only Admin sets Maintenance up", () => {
    const holders = (perm: string) => DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name);
    expect(holders("maintenance.request")).toEqual(expect.arrayContaining(["Level 4: HOD", "Level 5: Assistant Manager", "HOD"]));
    expect(holders("maintenance.request")).not.toContain("Level 6: Execution Team");
    expect(holders("maintenance.manage")).toEqual(expect.arrayContaining(["Level 8: Store", "Level 9: Purchase"]));
    expect(holders("maintenance.manage")).not.toContain("Level 4: HOD");
    expect(holders("maintenance.amc")).toEqual(expect.arrayContaining(["Level 9: Purchase", "Level 10: Admin"]));
    expect(holders("maintenance.amc")).not.toContain("Level 4: HOD");
    expect(holders("maintenance.settings")).toEqual(["Admin"]);
    for (const lv of ["Level 12: AGM", "Level 13: MD"]) {
      expect(DEFAULT_ROLES.find((r) => r.name === lv)!.permissions.filter((p) => p.startsWith("maintenance.")), lv).toEqual(["maintenance.view"]);
    }
  });
});
