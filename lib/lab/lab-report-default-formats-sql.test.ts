/**
 * db/manual/2026-12-lab-report-default-formats.sql (Issue #52 follow-up): the default report layout of the two labs. It only ADDS (an INSERT
 * that leaves a row that is already there alone), is safe to run twice, and is listed in ORDER.txt after the file that made the table.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const file = "2026-12-lab-report-default-formats.sql";
const sql = readFileSync(`db/manual/${file}`, "utf8").replace(/\r/g, "");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe(`db/manual/${file}`, () => {
  it("is listed in ORDER.txt once, after the file that made lab_dept_report_settings", () => {
    expect(order.filter((f) => f === file)).toHaveLength(1);
    expect(order.indexOf(file)).toBeGreaterThan(order.indexOf("2026-12-lab-report-formats.sql"));
  });

  it("only adds: two INSERTs that leave an existing row alone, no UPDATE, DELETE, DROP, TRUNCATE or ALTER, in one transaction", () => {
    for (const bad of [/\bUPDATE\b/i, /\bDELETE\b/i, /\bDROP\b/i, /\bTRUNCATE\b/i, /\bALTER\b/i, /\bCREATE\b/i]) expect(code).not.toMatch(bad);
    const inserts = code.match(/INSERT INTO[\s\S]*?;/g) ?? [];
    expect(inserts).toHaveLength(2);
    for (const i of inserts) {
      expect(i).toContain('"lab_dept_report_settings"');
      expect(i).toMatch(/ON CONFLICT \("dept_code"\) DO NOTHING/);
      expect(i).toMatch(/FROM "departments" d WHERE d\."code" = '(RPL|ENV)'/); // only for a department that exists
    }
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
  });

  it("sets the polymer lab to the sample-wise layout and the environmental lab to the consolidated one, and nothing else", () => {
    expect(code).toMatch(/SELECT d\."code", 'SAMPLE_WISE' FROM "departments" d WHERE d\."code" = 'RPL'/);
    expect(code).toMatch(/SELECT d\."code", 'CONSOLIDATED' FROM "departments" d WHERE d\."code" = 'ENV'/);
  });
});
