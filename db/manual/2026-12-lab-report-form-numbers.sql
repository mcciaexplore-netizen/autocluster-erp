-- ACDRI ERPOne, Lab work (Issue #52): the test report's Document No. is a setting of each printed format. Only adds. Safe to run twice.
-- A NEW file because the earlier Lab files are already applied on Preview and are never edited.
--
--   lab_forms   one more row, 'report_consolidated' (the consolidated format, B). The row 'report' already there is the sample-wise
--               format (A) and keeps what it holds. The new row starts with NO form number, so the consolidated report prints no
--               Document No. line until Settings > Lab work > Document control of each form is filled in for it.
--
-- No column, table or permission is added. No existing row is changed or removed.
BEGIN;

INSERT INTO "lab_forms" ("form_key", "title") VALUES
	('report_consolidated', 'Test Report (consolidated format)')
ON CONFLICT ("form_key") DO NOTHING;

COMMIT;
