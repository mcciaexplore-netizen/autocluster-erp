-- Lab work test reports in ACDRI's two formats (Dec 2026, Issue #52): the sample-wise report and the consolidated report.
--
-- Additive only and safe to run twice: new columns on lab_settings (the report header lines, the footer phone lines, the disclaimer and
-- sample-keeping paragraphs, the logo and the seal as uploaded files, the labels over the signature blocks) and one new table with what
-- each lab department chooses (its email, which layout it prints, which cover fields it shows).
-- Filled in by default (Pratik's review of Issue #52): the "Supported by ..." line and the ISO line of the report header (as the default of
-- their new columns), and the document number of the test report form. Every other new setting starts empty; an empty ISO line falls back
-- to the Quotations header setting. The one UPDATE below fills the document number only where it is still empty: a number somebody typed
-- is never replaced.
BEGIN;

ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_org_name" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_support_line" text DEFAULT 'Supported by Govt. of India, Ministry of Commerce & Industry New Delhi, PCMC & MCCIA';
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_iso_line" text DEFAULT 'ISO 9001:2015 CERTIFIED';
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_phone" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_disclaimer" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_keeping_text" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_sample_condition" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_trf_date_label" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_logo_file_id" uuid CONSTRAINT "lab_settings_report_logo_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_seal_file_id" uuid CONSTRAINT "lab_settings_report_seal_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_sign_sample_left" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_sign_sample_right" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_sign_cons_left" text;
ALTER TABLE "lab_settings" ADD COLUMN IF NOT EXISTS "report_sign_cons_right" text;

CREATE TABLE IF NOT EXISTS "lab_dept_report_settings" (
	"dept_code" text PRIMARY KEY NOT NULL CONSTRAINT "lab_dept_report_settings_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"email" text,
	"report_format" text DEFAULT 'CONSOLIDATED' NOT NULL,
	"field_choices" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- The document number printed in the header of the test report: filled in only while the form's number is still empty.
UPDATE "lab_forms" SET "form_no" = 'ACDRI/LAB/F-11', "updated_at" = now() WHERE "form_key" = 'report' AND coalesce(btrim("form_no"), '') = '';

COMMIT;
