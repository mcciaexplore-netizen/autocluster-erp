/**
 * db/manual/2026-12-lab-report-formats.sql (Issue #52): like the other Lab files it only ADDS, is safe to run twice, is listed in ORDER.txt
 * after the Lab files and changes no existing value: the only things it fills in are the two fixed header lines (as column defaults) and the
 * test report's document number, and that only where it is still empty (Pratik's review of Issue #52).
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

  it("only adds: no DROP, DELETE, TRUNCATE or INSERT, nothing renamed; its one UPDATE fills the report's document number only while it is empty", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bINSERT\b/i, /ALTER\s+COLUMN/i, /RENAME/i, /SET NOT NULL/i]) expect(statements).not.toMatch(bad);
    const updates = statements.match(/\bUPDATE\b[^;]*;/gi) ?? [];
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatch(/UPDATE "lab_forms" SET "form_no" = 'ACDRI\/LAB\/F-11'/);
    expect(updates[0]).toMatch(/WHERE "form_key" = 'report' AND coalesce\(btrim\("form_no"\), ''\) = ''/);
  });

  it("is safe to run twice: every column and table says IF NOT EXISTS, inside one transaction", () => {
    const count = (re: RegExp) => code.match(re)?.length ?? 0;
    expect(count(/ADD COLUMN /g)).toBeGreaterThan(10);
    expect(count(/ADD COLUMN /g)).toBe(count(/ADD COLUMN IF NOT EXISTS /g));
    expect(count(/CREATE TABLE /g)).toBe(count(/CREATE TABLE IF NOT EXISTS /g));
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("names its foreign keys and gives the new columns no default text, except the two fixed header lines", () => {
    expect(code).toMatch(/"lab_settings_report_logo_file_id_files_id_fk"/);
    expect(code).toMatch(/"lab_settings_report_seal_file_id_files_id_fk"/);
    expect(code).toMatch(/"lab_dept_report_settings_dept_code_departments_code_fk"/);
    const settingsColumns = code.split("\n").filter((l) => l.includes('ALTER TABLE "lab_settings"'));
    expect(settingsColumns.length).toBe(14);
    const withDefault = settingsColumns.filter((l) => /DEFAULT/.test(l));
    expect(withDefault.map((l) => l.match(/"(report_\w+)"/)![1])).toEqual(["report_support_line", "report_iso_line"]);
    expect(withDefault[0]).toContain("DEFAULT 'Supported by Govt. of India, Ministry of Commerce & Industry New Delhi, PCMC & MCCIA'");
    expect(withDefault[1]).toContain("DEFAULT 'ISO 9001:2015 CERTIFIED'");
    // The only default of the department table that is text is the layout a department nobody set up prints.
    expect(code).toMatch(/"report_format" text DEFAULT 'CONSOLIDATED' NOT NULL/);
  });
});
