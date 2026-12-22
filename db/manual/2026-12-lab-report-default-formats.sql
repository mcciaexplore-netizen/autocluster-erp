-- Test report layout, the default of each lab (Dec 2026, Issue #52 follow-up): the Rubber & Polymer lab (RPL) prints the sample-wise layout and
-- the Environmental lab (ENV) prints the consolidated layout. Add-only and safe to run twice: one row for each of the two departments, only if
-- the department exists, and `ON CONFLICT DO NOTHING`, so a department that already has a row in lab_dept_report_settings (what somebody
-- chose or saved in Settings > Lab work > Report layout, with its email and its cover fields) is left exactly as it is.
-- Each lab can still be changed in Settings > Lab work > Report layout, and a single report can print in the other layout (on the report).
BEGIN;

INSERT INTO "lab_dept_report_settings" ("dept_code", "report_format")
SELECT d."code", 'SAMPLE_WISE' FROM "departments" d WHERE d."code" = 'RPL'
ON CONFLICT ("dept_code") DO NOTHING;

INSERT INTO "lab_dept_report_settings" ("dept_code", "report_format")
SELECT d."code", 'CONSOLIDATED' FROM "departments" d WHERE d."code" = 'ENV'
ON CONFLICT ("dept_code") DO NOTHING;

COMMIT;
