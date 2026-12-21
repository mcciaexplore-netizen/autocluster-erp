/**
 * db/manual/2026-12-lab-report-formats.sql (Issue #52): like the other Lab files it only ADDS, is safe to run twice, is listed in ORDER.txt
 * after the Lab files, changes no existing row and puts nothing in for ACDRI (every new setting starts empty).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("db/manual/2026-12-lab-report-formats.sql", "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const statements = code.replace(/ON DELETE SET NULL/gi, ""); // a foreign key's rule is not a DELETE
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-lab-report-formats.sql", () => {
  it("is listed in ORDER.txt once, after the Lab files", () => {
    expect(order.filter((f) => f === "2026-12-lab-report-formats.sql")).toHaveLength(1);
    for (const earlier of ["2026-12-lab-module.sql", "2026-12-lab-permissions.sql"]) expect(order.indexOf("2026-12-lab-report-formats.sql")).toBeGreaterThan(order.indexOf(earlier));
  });

  it("only adds: no DROP, DELETE, TRUNCATE, UPDATE or INSERT, nothing changed or renamed", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /\bINSERT\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(statements).not.toMatch(bad);
  });

  it("is safe to run twice: every column and table says IF NOT EXISTS, inside one transaction", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/ADD COLUMN /g)).toBeGreaterThan(10);
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("names its foreign keys and gives the new columns no default text (nothing is filled in for ACDRI)", () => {
    expect(code).toMatch(/"lab_settings_report_logo_file_id_files_id_fk"/);
    expect(code).toMatch(/"lab_settings_report_seal_file_id_files_id_fk"/);
    expect(code).toMatch(/"lab_dept_report_settings_dept_code_departments_code_fk"/);
    const settingsColumns = code.split("\n").filter((l) => l.includes('ALTER TABLE "lab_settings"'));
    expect(settingsColumns.length).toBe(14);
    for (const l of settingsColumns) expect(l).not.toMatch(/DEFAULT/);
    // The only default of the department table that is text is the layout a department nobody set up prints.
    expect(code).toMatch(/"report_format" text DEFAULT 'CONSOLIDATED' NOT NULL/);
  });
});
