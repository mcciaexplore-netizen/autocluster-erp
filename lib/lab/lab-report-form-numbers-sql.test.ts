/**
 * db/manual/2026-12-lab-report-form-numbers.sql (Issue #52): the test report's Document No. is a setting of each printed format, so the
 * consolidated format gets its own document-control row, with no form number to begin with. It only adds, is safe to run twice, and comes
 * after the earlier Lab files in ORDER.txt (other modules' files were listed after it later, so it is no longer the last one).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FORM_KEYS, FORM_TITLE, formSettingsLabel, reportFormKey } from "./forms";

const sql = readFileSync("db/manual/2026-12-lab-report-form-numbers.sql", "utf8");
const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const order = readFileSync("db/manual/ORDER.txt", "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

describe("db/manual/2026-12-lab-report-form-numbers.sql", () => {
  it("is listed in ORDER.txt once, after the earlier Lab files", () => {
    expect(order.filter((f) => f === "2026-12-lab-report-form-numbers.sql")).toHaveLength(1);
    // The files that came before it (a Lab file added later, such as the default layout of each lab, is listed after it).
    for (const earlier of ["2026-12-lab-departments.sql", "2026-12-lab-module.sql", "2026-12-lab-permissions.sql", "2026-12-lab-report-formats.sql", "2026-12-lab-report-wording.sql"]) {
      expect(order.indexOf("2026-12-lab-report-form-numbers.sql"), earlier).toBeGreaterThan(order.indexOf(earlier));
    }
  });

  it("only inserts one row of lab_forms and leaves it alone when it is there: no DROP, DELETE, TRUNCATE, UPDATE, ALTER or CREATE", () => {
    for (const bad of [/\bDROP\b/i, /\bDELETE\b/i, /\bTRUNCATE\b/i, /\bUPDATE\b/i, /\bALTER\b/i, /\bCREATE\b/i]) expect(code).not.toMatch(bad);
    expect(code).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    expect(code.match(/INSERT INTO /g)).toHaveLength(1);
    expect(code).toMatch(/INSERT INTO "lab_forms" \("form_key", "title"\)/);
    expect(code).toMatch(/ON CONFLICT \("form_key"\) DO NOTHING/);
  });

  it("the row is the one the app expects, and it carries no form number", () => {
    expect(code).toContain(`('report_consolidated', '${FORM_TITLE.report_consolidated}')`);
    expect(code).not.toMatch(/"form_no"/);
  });
});

describe("the report's form keys", () => {
  it("each printed format has its own form, and Settings tells them apart", () => {
    expect(reportFormKey("SAMPLE_WISE")).toBe("report");
    expect(reportFormKey("CONSOLIDATED")).toBe("report_consolidated");
    expect(FORM_KEYS).toContain("report_consolidated");
    expect(formSettingsLabel("report", "Test Report")).toMatch(/sample-wise/);
    expect(formSettingsLabel("report_consolidated", "x")).toMatch(/consolidated/);
    expect(formSettingsLabel("job_card", "Contract Review / Job Card")).toBe("Contract Review / Job Card");
  });
});
