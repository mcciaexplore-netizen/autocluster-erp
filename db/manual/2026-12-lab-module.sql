-- Lab work module (Dec 2026, Module 6): feasibility forms (CRM stage 4), job cards, raw data sheets, test reports (one per sample) with
-- their amendments, the outbox and sample retention, and Settings > Lab work (document-control details, dropdown lists, data sheet
-- templates, report numbering, sign-off lines, tests and standards).
--
-- Additive only and safe to run twice: new tables, new columns and new indexes, plus what comes with the app (the one settings row, three
-- form rows, the two dropdown lists Yes / No and Feasible / Not feasible, the sign-off lines and the Salt Spray and General data sheet
-- templates). A row already there is left alone, and no existing row is changed. Everything ACDRI has not decided is EMPTY: the form
-- numbers and issue details, the report number scope and restart, the ULR prefixes, the tests and standards.
-- Permissions are granted in a second file, 2026-12-lab-permissions.sql.

BEGIN;

-- "End test" (Projects, Module 5): when the testing ended and who said so. The job card's testing end date follows it.
ALTER TABLE "project_plans" ADD COLUMN IF NOT EXISTS "ended_at" timestamp with time zone;
ALTER TABLE "project_plans" ADD COLUMN IF NOT EXISTS "ended_by" uuid CONSTRAINT "project_plans_ended_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL;
ALTER TABLE "project_plans" ADD COLUMN IF NOT EXISTS "ended_by_name" text;

CREATE TABLE IF NOT EXISTS "lab_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"report_prefix" text,
	"report_pattern" text DEFAULT '{prefix}/{dept}/{mm}{yy}/{seq4}' NOT NULL,
	"report_scope" text,
	"report_reset" text,
	"sample_retention_months" integer DEFAULT 1 NOT NULL,
	"place_of_issue" text,
	"allow_expired_calibration" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "lab_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "lab_forms" (
	"form_key" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"form_no" text,
	"issue_no" text,
	"issue_date" date,
	"amend_no" text,
	"amend_date" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "lab_lists" (
	"id" serial PRIMARY KEY NOT NULL,
	"list_key" text NOT NULL,
	"value" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_lists_key_value_uq" ON "lab_lists" ("list_key", "value");

CREATE TABLE IF NOT EXISTS "lab_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"dept_code" text CONSTRAINT "lab_templates_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"is_general" boolean DEFAULT false NOT NULL,
	"form_no" text,
	"issue_no" text,
	"issue_date" date,
	"amend_no" text,
	"amend_date" date,
	"definition" jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_templates_name_uq" ON "lab_templates" ("name");
CREATE UNIQUE INDEX IF NOT EXISTS "lab_templates_code_uq" ON "lab_templates" ("code");

CREATE TABLE IF NOT EXISTS "lab_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dept_code" text NOT NULL CONSTRAINT "lab_tests_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"name" text NOT NULL,
	"standard" text,
	"template_id" uuid CONSTRAINT "lab_tests_template_id_lab_templates_id_fk" REFERENCES "lab_templates"("id") ON DELETE SET NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_tests_dept_name_uq" ON "lab_tests" ("dept_code", "name");

CREATE TABLE IF NOT EXISTS "lab_ulr_prefixes" (
	"dept_code" text PRIMARY KEY NOT NULL CONSTRAINT "lab_ulr_prefixes_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"prefix" text DEFAULT '' NOT NULL
);

CREATE TABLE IF NOT EXISTS "lab_signoffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_key" text NOT NULL,
	"position" smallint NOT NULL,
	"label" text NOT NULL,
	"token" text DEFAULT '' NOT NULL,
	"signature_file_id" uuid CONSTRAINT "lab_signoffs_signature_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_signoffs_form_pos_uq" ON "lab_signoffs" ("form_key", "position");

CREATE TABLE IF NOT EXISTS "lab_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"no" integer NOT NULL,
	"reason" text NOT NULL,
	"by_user_id" uuid CONSTRAINT "lab_changes_by_user_id_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "lab_changes_entity_idx" ON "lab_changes" ("entity_kind", "entity_id");

CREATE TABLE IF NOT EXISTS "lab_feasibility" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL CONSTRAINT "lab_feasibility_lead_id_leads_id_fk" REFERENCES "leads"("id") ON DELETE RESTRICT,
	"form_date" date NOT NULL,
	"dept_code" text CONSTRAINT "lab_feasibility_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"customer_name" text DEFAULT '' NOT NULL,
	"customer_address" text DEFAULT '' NOT NULL,
	"contact_person" text DEFAULT '' NOT NULL,
	"contact_number" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"technical_requirement" text DEFAULT '' NOT NULL,
	"is_outsourced" boolean DEFAULT false NOT NULL,
	"decision" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"prepared_by" uuid CONSTRAINT "lab_feasibility_prepared_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"prepared_by_name" text DEFAULT '' NOT NULL,
	"checked_by" uuid CONSTRAINT "lab_feasibility_checked_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid CONSTRAINT "lab_feasibility_approved_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_feasibility_lead_uq" ON "lab_feasibility" ("lead_id");
CREATE INDEX IF NOT EXISTS "lab_feasibility_status_idx" ON "lab_feasibility" ("status");

CREATE TABLE IF NOT EXISTS "lab_feasibility_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL CONSTRAINT "lab_feasibility_rows_form_id_lab_feasibility_id_fk" REFERENCES "lab_feasibility"("id") ON DELETE CASCADE,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"scope_of_work" text DEFAULT '' NOT NULL,
	"technical_requirement" text DEFAULT '' NOT NULL,
	"capability_available" text DEFAULT '' NOT NULL,
	"capability_details" text DEFAULT '' NOT NULL,
	"capability_specification" text DEFAULT '' NOT NULL,
	"special_requirements" text DEFAULT '' NOT NULL,
	"drawing_file_id" uuid CONSTRAINT "lab_feasibility_rows_drawing_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "lab_feasibility_rows_form_idx" ON "lab_feasibility_rows" ("form_id");

CREATE TABLE IF NOT EXISTS "lab_job_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL CONSTRAINT "lab_job_cards_project_id_projects_id_fk" REFERENCES "projects"("id") ON DELETE RESTRICT,
	"card_date" date NOT NULL,
	"test_name" text DEFAULT '' NOT NULL,
	"material_spec" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"report_base" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"rework_no" integer DEFAULT 0 NOT NULL,
	"rework_remarks" text,
	"prepared_by" uuid CONSTRAINT "lab_job_cards_prepared_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"prepared_by_name" text DEFAULT '' NOT NULL,
	"checked_by" uuid CONSTRAINT "lab_job_cards_checked_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid CONSTRAINT "lab_job_cards_approved_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_job_cards_project_uq" ON "lab_job_cards" ("project_id");
CREATE INDEX IF NOT EXISTS "lab_job_cards_status_idx" ON "lab_job_cards" ("status");

CREATE TABLE IF NOT EXISTS "lab_job_card_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL CONSTRAINT "lab_job_card_rows_card_id_lab_job_cards_id_fk" REFERENCES "lab_job_cards"("id") ON DELETE CASCADE,
	"row_key" text NOT NULL,
	"yes" boolean,
	"remark" text DEFAULT '' NOT NULL,
	"manual_date" date
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_job_card_rows_uq" ON "lab_job_card_rows" ("card_id", "row_key");

CREATE TABLE IF NOT EXISTS "lab_job_card_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL CONSTRAINT "lab_job_card_files_card_id_lab_job_cards_id_fk" REFERENCES "lab_job_cards"("id") ON DELETE CASCADE,
	"file_id" uuid NOT NULL CONSTRAINT "lab_job_card_files_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE RESTRICT,
	"label" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
CREATE INDEX IF NOT EXISTS "lab_job_card_files_card_idx" ON "lab_job_card_files" ("card_id");

CREATE TABLE IF NOT EXISTS "lab_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL CONSTRAINT "lab_sheets_card_id_lab_job_cards_id_fk" REFERENCES "lab_job_cards"("id") ON DELETE RESTRICT,
	"template_id" uuid NOT NULL CONSTRAINT "lab_sheets_template_id_lab_templates_id_fk" REFERENCES "lab_templates"("id") ON DELETE RESTRICT,
	"test_name" text NOT NULL,
	"header_values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"test_values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"tested_by" uuid CONSTRAINT "lab_sheets_tested_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"tested_by_name" text DEFAULT '' NOT NULL,
	"checked_by" uuid CONSTRAINT "lab_sheets_checked_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid CONSTRAINT "lab_sheets_approved_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "lab_sheets_card_idx" ON "lab_sheets" ("card_id");
CREATE UNIQUE INDEX IF NOT EXISTS "lab_sheets_card_test_uq" ON "lab_sheets" ("card_id", "test_name");

CREATE TABLE IF NOT EXISTS "lab_sheet_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sheet_id" uuid NOT NULL CONSTRAINT "lab_sheet_rows_sheet_id_lab_sheets_id_fk" REFERENCES "lab_sheets"("id") ON DELETE CASCADE,
	"table_key" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS "lab_sheet_rows_sheet_idx" ON "lab_sheet_rows" ("sheet_id", "table_key");

CREATE TABLE IF NOT EXISTS "lab_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL CONSTRAINT "lab_reports_card_id_lab_job_cards_id_fk" REFERENCES "lab_job_cards"("id") ON DELETE RESTRICT,
	"dept_code" text CONSTRAINT "lab_reports_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"sheet_id" uuid CONSTRAINT "lab_reports_sheet_id_lab_sheets_id_fk" REFERENCES "lab_sheets"("id") ON DELETE SET NULL,
	"number" text NOT NULL,
	"report_base" text NOT NULL,
	"sample_no" integer NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"content" jsonb NOT NULL,
	"inward_no" text,
	"inward_on" date,
	"outward_on" date,
	"tested_by" uuid CONSTRAINT "lab_reports_tested_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"tested_by_name" text DEFAULT '' NOT NULL,
	"review_request_id" uuid,
	"edit_request_id" uuid,
	"calibration_note" text,
	"calibration_note_by" text,
	"calibration_note_for" integer,
	"reviewed_by" uuid CONSTRAINT "lab_reports_reviewed_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"reviewed_by_name" text,
	"reviewed_at" timestamp with time zone,
	"authorised_by" uuid CONSTRAINT "lab_reports_authorised_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"authorised_by_name" text,
	"authorised_at" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"issued_by" uuid CONSTRAINT "lab_reports_issued_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"issued_by_name" text,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"disposed_at" timestamp with time zone,
	"disposed_by_name" text,
	"disposal_note" text,
	"reminded_at" timestamp with time zone,
	"created_by" uuid CONSTRAINT "lab_reports_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lab_reports_number_uq" ON "lab_reports" ("number");
CREATE UNIQUE INDEX IF NOT EXISTS "lab_reports_card_sample_uq" ON "lab_reports" ("card_id", "sample_no");
CREATE INDEX IF NOT EXISTS "lab_reports_status_idx" ON "lab_reports" ("status");

CREATE TABLE IF NOT EXISTS "lab_report_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL CONSTRAINT "lab_report_versions_report_id_lab_reports_id_fk" REFERENCES "lab_reports"("id") ON DELETE CASCADE,
	"amend_no" integer NOT NULL,
	"content" jsonb NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "lab_report_versions_report_idx" ON "lab_report_versions" ("report_id");

CREATE TABLE IF NOT EXISTS "lab_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL CONSTRAINT "lab_outbox_report_id_lab_reports_id_fk" REFERENCES "lab_reports"("id") ON DELETE CASCADE,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_by" uuid CONSTRAINT "lab_outbox_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "lab_outbox_status_idx" ON "lab_outbox" ("status");

-- ---- What comes with the app (a row already there is left alone) ----
INSERT INTO "lab_settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

INSERT INTO "lab_forms" ("form_key", "title") VALUES
	('feasibility', 'Feasibility Check'),
	('job_card', 'Contract Review / Job Card'),
	('report', 'Test Report')
ON CONFLICT ("form_key") DO NOTHING;

INSERT INTO "lab_lists" ("list_key", "value", "sort_order") VALUES
	('capability_available', 'Yes', 10),
	('capability_available', 'No', 20),
	('feasibility_decision', 'Feasible', 10),
	('feasibility_decision', 'Not feasible', 20)
ON CONFLICT ("list_key", "value") DO NOTHING;

INSERT INTO "lab_signoffs" ("form_key", "position", "label", "token") VALUES
	('feasibility', 1, 'Checked by', 'level:5'),
	('feasibility', 2, 'Approved by', 'level:4'),
	('job_card', 1, 'Checked by (Test Engineer)', 'level:5'),
	('job_card', 2, 'Approved by (Sr Technical Associate)', 'level:4'),
	('sheet', 1, 'Tested by', ''),
	('sheet', 2, 'Checked by', 'level:5'),
	('sheet', 3, 'Approved by', 'level:4'),
	('report', 1, 'Tested by', ''),
	('report', 2, 'Checked by', 'level:5'),
	('report', 3, 'Checked and approved by', 'level:4')
ON CONFLICT ("form_key", "position") DO NOTHING;

INSERT INTO "lab_templates" ("code", "name", "is_general", "sort_order", "definition") VALUES
	('salt_spray', 'Salt Spray', false, 20, '{"headerFields":[{"key":"date","label":"Date","type":"date","source":"today"},{"key":"test_name","label":"Test name","type":"text","source":"testName"},{"key":"standard","label":"Test method / standard","type":"text","source":"standard"},{"key":"customer_name","label":"Customer name","type":"text","source":"customerName"},{"key":"sample_description","label":"Sample description","type":"longtext"},{"key":"sample_count","label":"Number of samples","type":"number","source":"sampleCount"},{"key":"equipment","label":"Equipment used","type":"equipment"},{"key":"inward_no","label":"Inward number","type":"text","source":"inwardNo"},{"key":"start_date","label":"Start date","type":"date","source":"startDate"},{"key":"end_date","label":"End date","type":"date","source":"endDate"},{"key":"email_date","label":"Email date","type":"date"},{"key":"report_no","label":"Report number","type":"text","source":"reportNo"}],"testFields":[{"key":"cleaning_before","label":"Sample cleaning before the test","type":"longtext"},{"key":"salt_solution","label":"Salt solution","type":"text"},{"key":"support_method","label":"Method of supporting the sample","type":"text"},{"key":"protection_description","label":"Description of protection of the sample","type":"longtext"},{"key":"cleaning_after","label":"Sample cleaning after the test","type":"longtext"},{"key":"exposure_period","label":"Exposure period","type":"text"}],"tables":[{"key":"observations","title":"Test observations","columns":[{"key":"test_hours","label":"Test hours","unit":"h","type":"number"},{"key":"observation","label":"Test observation","type":"text"},{"key":"air_pressure","label":"Air saturation tower pressure","unit":"psi","type":"number","min":12,"max":18},{"key":"tower_temp","label":"Temperature of air saturation tower","unit":"°C","type":"number","min":46,"max":49},{"key":"zone_temp","label":"Temperature of exposure zone","unit":"°C","type":"number","min":33,"max":37},{"key":"collected_near","label":"Collected, vessel 1 (near)","unit":"ml/h","type":"number","min":1,"max":2},{"key":"collected_far","label":"Collected, vessel 2 (far away)","unit":"ml/h","type":"number","min":1,"max":2},{"key":"specific_gravity","label":"Specific gravity at 25 °C","type":"number","min":1.029,"max":1.036},{"key":"ph","label":"pH at 20 to 26 °C","type":"number","min":6.5,"max":7.2}]},{"key":"part_results","title":"Part results over the test duration","columns":[{"key":"part_no","label":"Part number","type":"text"},{"key":"after_24","label":"After 24 hours","type":"text"},{"key":"after_48","label":"After 48 hours","type":"text"}]}]}'::jsonb)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "lab_templates" ("code", "name", "is_general", "sort_order", "definition") VALUES
	('general', 'General', true, 10, '{"headerFields":[{"key":"date","label":"Date","type":"date","source":"today"},{"key":"test_name","label":"Test name","type":"text","source":"testName"},{"key":"inward_no","label":"Inward number","type":"text","source":"inwardNo"},{"key":"standard","label":"Test method / standard","type":"text","source":"standard"},{"key":"start_date","label":"Start date","type":"date","source":"startDate"},{"key":"customer_name","label":"Customer name","type":"text","source":"customerName"},{"key":"end_date","label":"End date","type":"date","source":"endDate"},{"key":"sample_description","label":"Sample description","type":"longtext"},{"key":"sample_count","label":"Number of samples","type":"number","source":"sampleCount"},{"key":"tested_by","label":"Tested by","type":"signer"},{"key":"equipment","label":"Equipment used","type":"equipment"},{"key":"checked_by","label":"Checked by","type":"signer"},{"key":"approved_by","label":"Approved by","type":"signer"}],"testFields":[{"key":"objective","label":"Objective of the test","type":"longtext"},{"key":"acceptance_criteria","label":"Acceptance criteria","type":"longtext"},{"key":"test_condition","label":"Test condition","type":"longtext"}],"tables":[{"key":"observations","title":"Test log","columns":[{"key":"on","label":"Date","type":"date"},{"key":"start","label":"Start time","type":"time"},{"key":"end","label":"End time","type":"time"},{"key":"total_hours","label":"Total hours","unit":"h","calc":"totalHours"},{"key":"cumulative_hours","label":"Cumulative hours","unit":"h","calc":"cumulativeHours"}]},{"key":"annexure","title":"Annexure","columns":[{"key":"on","label":"Date","type":"date"},{"key":"start","label":"Start time","type":"time"},{"key":"end","label":"End time","type":"time"},{"key":"total_hours","label":"Total hours","unit":"h","calc":"totalHours"},{"key":"cumulative_hours","label":"Cumulative hours","unit":"h","calc":"cumulativeHours"}]}]}'::jsonb)
ON CONFLICT ("name") DO NOTHING;

COMMIT;
