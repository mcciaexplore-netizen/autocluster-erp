/**
 * db/manual/2026-12-lab-module.sql and 2026-12-lab-permissions.sql (Module 6, Lab work): the first only ADDS (ACDRI's rule: database
 * changes add things) and is safe to run twice; the second only grants the new permissions to the roles that start with them. Both are
 * listed in ORDER.txt after the Projects files. Feasibility forms, job cards, data sheets and reports are created by the app, never by
 * these files; the rows the structure file inserts are the few things that must be there from the start (the settings row, the three
 * forms' titles, the Yes/No and Feasible/Not feasible lists, the sign-off lines and the two data sheet templates), each left alone if present.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { FORM_KEYS, FORM_TITLE, SIGN_FORMS, SIGNOFF_DEFAULTS } from "./forms";
import { DEFAULT_TEMPLATES } from "./templates";

const structure = readFileSync("db/manual/2026-12-lab-module.sql", "utf8");
const grants = readFileSync("db/manual/2026-12-lab-permissions.sql", "utf8");
const codeOf = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/ON DELETE (CASCADE|SET NULL|RESTRICT)/g, "");
const code = codeOf(structure);
const grantCode = codeOf(grants);
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-lab-module.sql (the structure)", () => {
  it("is listed in ORDER.txt, once, after the Projects files", () => {
    expect(order.filter((f) => f === "2026-12-lab-module.sql")).toHaveLength(1);
    for (const earlier of ["2026-12-foundation.sql", "2026-12-crm-module.sql", "2026-12-quotations-module.sql", "2026-12-projects-module.sql", "2026-12-projects-permissions.sql"]) {
      expect(order.indexOf("2026-12-lab-module.sql"), earlier).toBeGreaterThan(order.indexOf(earlier));
    }
  });

  it("only adds: no DROP, DELETE, TRUNCATE or UPDATE, no changing or renaming a column", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(code).not.toMatch(bad);
  });

  it("is safe to run twice: every table, column and index says IF NOT EXISTS, and every insert leaves a row that is already there alone", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/CREATE TABLE /g)).toBeGreaterThan(15);
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE (UNIQUE )?INDEX /g)).toBe(count(/CREATE (UNIQUE )?INDEX IF NOT EXISTS /g));
    expect(count(/INSERT INTO /g)).toBeGreaterThan(0);
    expect(count(/ON CONFLICT[^;]*DO NOTHING/g)).toBe(count(/INSERT INTO /g));
  });

  it("starts with a comment saying what it is, and wraps its changes in one transaction", () => {
    expect(structure.startsWith("--")).toBe(true);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("makes room for each thing Module 6 stores, and extends Module 5's plans only by adding the End test columns", () => {
    for (const t of [
      "lab_settings", "lab_counters", "lab_forms", "lab_lists", "lab_templates", "lab_tests", "lab_ulr_prefixes", "lab_signoffs", "lab_changes", "lab_feasibility", "lab_feasibility_rows",
      "lab_job_cards", "lab_job_card_rows", "lab_job_card_files", "lab_sheets", "lab_sheet_rows", "lab_reports", "lab_report_versions", "lab_outbox",
    ]) {
      expect(code, t).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
    }
    for (const c of ["ended_at", "ended_by", "ended_by_name"]) expect(code, c).toMatch(new RegExp(`ALTER TABLE "project_plans" ADD COLUMN IF NOT EXISTS "${c}"`));
    expect(code.match(/ALTER TABLE/g)).toHaveLength(3);
  });

  it("leaves what ACDRI has not chosen empty: how the report number counts and restarts, the prefix, the place of issue; the retention is one month", () => {
    for (const c of ["report_scope", "report_reset", "report_prefix", "place_of_issue"]) {
      expect(code, c).toMatch(new RegExp(`"${c}" text\\s*(,|\\n)`));
      expect(code, c).not.toMatch(new RegExp(`"${c}"[^,;\\n]*DEFAULT`));
    }
    expect(code).toMatch(/"sample_retention_months" integer DEFAULT 1 NOT NULL/);
    // The number pattern comes filled in with placeholders (never a company's short name); the prefix itself stays empty (the Quotations prefix is used).
    expect(code).toContain(`"report_pattern" text DEFAULT '{prefix}/{dept}/{mm}{yy}/{seq4}' NOT NULL`);
  });

  it("calibration: the Settings switch is on unless an Admin switches it off, and a report keeps which amendment its calibration reason was recorded for", () => {
    expect(code).toMatch(/"allow_expired_calibration" boolean DEFAULT true NOT NULL/);
    expect(code).toMatch(/"calibration_note_for" integer\s*(,|\n)/);
  });

  it("no number is ever reused, one job card per project, one report per sample of a job, one feasibility form per enquiry", () => {
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "lab_reports" \("number"\)/);
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "lab_reports" \("card_id", "sample_no"\)/);
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "lab_job_cards" \("project_id"\)/);
    expect(code).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "[a-z_]+" ON "lab_feasibility" \("lead_id"\)/);
    expect(code).toMatch(/"lab_counters"[\s\S]*?"key" text PRIMARY KEY/);
    // A report and its job card are never deleted with something else: they are kept (RESTRICT), and a report's versions are kept with it.
    expect(structure).toMatch(/"lab_reports"[\s\S]*?"card_id" uuid NOT NULL CONSTRAINT "lab_reports_card_id_lab_job_cards_id_fk" REFERENCES "lab_job_cards"\("id"\) ON DELETE RESTRICT/);
    expect(structure).toMatch(/"lab_job_cards"[\s\S]*?"project_id" uuid NOT NULL CONSTRAINT "lab_job_cards_project_id_projects_id_fk" REFERENCES "projects"\("id"\) ON DELETE RESTRICT/);
    // Every foreign key is named the way drizzle-kit names it (table_column_othertable_othercolumn_fk), so "npm run db:manual-proof" finds no difference (Issue #42's lesson).
    expect(structure.match(/ REFERENCES "/g)?.length ?? 0).toBe(structure.match(/ CONSTRAINT "[a-z_0-9]+_fk" REFERENCES "/g)?.length ?? -1);
  });

  it("the settings row, the three forms and the sign-off lines are what the app gives, and the dropdown lists are seeded with only Yes/No and Feasible/Not feasible", () => {
    expect(code).toContain('INSERT INTO "lab_settings" ("id") VALUES (1)');
    // The consolidated format's row came later, in 2026-12-lab-report-form-numbers.sql (lab-report-form-numbers-sql.test.ts).
    for (const k of FORM_KEYS.filter((x) => x !== "report_consolidated")) expect(code, k).toContain(`('${k}', '${FORM_TITLE[k]}')`);
    for (const f of SIGN_FORMS) for (const l of SIGNOFF_DEFAULTS[f]) expect(code, `${f} ${l.position}`).toContain(`('${f}', ${l.position}, '${l.label}', '${l.token}')`);
    const lists = (code.match(/INSERT INTO "lab_lists"[\s\S]*?ON CONFLICT/)?.[0].match(/\('[a-z_]+', '[^']+', \d+\)/g) ?? []).map((x) => x.replace(/, \d+\)$/, ")"));
    expect(lists).toEqual(["('capability_available', 'Yes')", "('capability_available', 'No')", "('feasibility_decision', 'Feasible')", "('feasibility_decision', 'Not feasible')"]);
  });

  it("holds the same two data sheet templates as the app (Salt Spray and General), so a database made by this file and one made by the app agree", () => {
    for (const t of DEFAULT_TEMPLATES) {
      const row = code.match(new RegExp(`\\('${t.code}', '${t.name}', (true|false), (\\d+), '(\\{.*\\})'::jsonb\\)`));
      expect(row, t.code).not.toBeNull();
      expect(row![1] === "true", `${t.code}: is general`).toBe(t.isGeneral);
      expect(Number(row![2]), `${t.code}: order`).toBe(t.sortOrder);
      expect(JSON.parse(row![3].replace(/''/g, "'")), t.code).toEqual(JSON.parse(JSON.stringify(t.definition)));
    }
    expect(code.match(/INSERT INTO "lab_templates"/g)).toHaveLength(2);
  });

  it("holds no person, password, key, form number or company name of its own: those are typed in Settings", () => {
    expect(code).not.toMatch(/@[a-z0-9-]+\.(com|in|org)/i);
    expect(code).not.toMatch(/password|secret|api[_-]?key|token\s*=/i);
    expect(code).not.toMatch(/ACDRI|MCCIA|NABL|\bCIN\b|F-\d+/);
    expect(code).not.toMatch(/INSERT INTO "lab_forms" \([^)]*"form_no"/);
  });
});

describe("db/manual/2026-12-lab-permissions.sql (the grants)", () => {
  it("is listed in ORDER.txt, once, right after the structure file", () => {
    expect(order.filter((f) => f === "2026-12-lab-permissions.sql")).toHaveLength(1);
    expect(order.indexOf("2026-12-lab-permissions.sql")).toBe(order.indexOf("2026-12-lab-module.sql") + 1);
  });

  it("only adds role permissions, and a pair already there is left alone (safe to run twice)", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /ALTER\s+TABLE/i, /CREATE\s+TABLE/i]) expect(grantCode).not.toMatch(bad);
    const inserts = grantCode.match(/INSERT INTO "role_permissions"/g)?.length ?? 0;
    expect(inserts).toBe(7);
    expect(grantCode.match(/ON CONFLICT DO NOTHING/g)?.length).toBe(inserts);
    expect(grantCode).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("matches the default roles in the app (permissions.ts and the authority levels), so a new install and an updated one agree", () => {
    const part = (perm: string) => grantCode.split("INSERT INTO").find((p) => p.includes(`'${perm}'`)) ?? "";
    const sqlHolders = (perm: string) => {
      const p = part(perm);
      const names = (p.match(/r\.name IN \(([^)]*)\)/)?.[1] ?? p.match(/r\.name = '([^']*)'/)?.[1] ?? "").split(",").map((x) => x.trim().replace(/'/g, "")).filter(Boolean);
      const lv = p.match(/r\.authority_level IN \(([^)]*)\)/)?.[1] ?? p.match(/r\.authority_level = (\d+)/)?.[1] ?? "";
      return [...names, ...lv.split(",").map((x) => x.trim()).filter(Boolean).map((n) => DEFAULT_ROLES.find((r) => r.authorityLevel === Number(n))!.name)].sort();
    };
    for (const perm of ["lab.view", "lab.feasibility", "lab.prepare", "lab.review", "lab.authorise", "lab.send", "lab.settings"]) {
      const inApp = DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name).sort();
      expect(sqlHolders(perm), perm).toEqual(inApp);
    }
  });

  it("the Execution team prepares, the Assistant Manager checks, the HOD approves, Management only looks, and only Admin sets Lab work up", () => {
    const holders = (perm: string) => DEFAULT_ROLES.filter((r) => (r.permissions as string[]).includes(perm)).map((r) => r.name);
    expect(holders("lab.prepare")).toEqual(expect.arrayContaining(["Level 6: Execution Team", "Level 4: HOD", "HOD"]));
    expect(holders("lab.prepare")).not.toContain("Level 5: Assistant Manager");
    expect(holders("lab.review")).toEqual(expect.arrayContaining(["Level 5: Assistant Manager", "Level 4: HOD"]));
    expect(holders("lab.review")).not.toContain("Level 6: Execution Team");
    // Feasibility is filled in by Quotation (2), the HOD (4) and the Assistant Manager (5): not by the Execution team (6).
    expect(holders("lab.feasibility")).toEqual(expect.arrayContaining(["Level 2: Quotation", "Level 4: HOD", "Level 5: Assistant Manager", "HOD"]));
    expect(holders("lab.feasibility")).not.toContain("Level 6: Execution Team");
    expect(holders("lab.authorise")).toEqual(expect.arrayContaining(["Level 4: HOD", "HOD"]));
    expect(holders("lab.authorise")).not.toContain("Level 5: Assistant Manager");
    expect(holders("lab.settings")).toEqual(["Admin"]);
    for (const lv of ["Level 12: AGM", "Level 13: MD"]) {
      expect(DEFAULT_ROLES.find((r) => r.name === lv)!.permissions.filter((p) => p.startsWith("lab.")), lv).toEqual(["lab.view"]);
    }
  });
});
