-- ACDRI ERPOne, Documents and NABL (Module 11): its nine new tables and one new, empty column on the test report versions. Only adds; safe to run twice.
BEGIN;

CREATE TABLE IF NOT EXISTS "doc_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"quality_manager_id" uuid,
	"stamp_text" text DEFAULT 'Uncontrolled copy when printed' NOT NULL,
	"nabl_reminder_days" text DEFAULT '90, 60, 30' NOT NULL,
	"review_lead_days" integer DEFAULT 0 NOT NULL,
	"not_covered_text" text DEFAULT 'This test is not covered by the NABL scope.' NOT NULL,
	"nabl_mark_file_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_settings_one_row" CHECK ("doc_settings"."id" = 1),
	CONSTRAINT "doc_settings_review_check" CHECK ("doc_settings"."review_lead_days" between 0 and 365),
	CONSTRAINT "doc_settings_quality_manager_id_app_users_id_fk" FOREIGN KEY ("quality_manager_id") REFERENCES "app_users"("id") ON DELETE set null,
	CONSTRAINT "doc_settings_nabl_mark_file_id_files_id_fk" FOREIGN KEY ("nabl_mark_file_id") REFERENCES "files"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "doc_types" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS "doc_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"type_id" integer NOT NULL,
	"dept_code" text,
	"owner_id" uuid,
	"review_on" date,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_documents_type_id_doc_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "doc_types"("id"),
	CONSTRAINT "doc_documents_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code"),
	CONSTRAINT "doc_documents_owner_id_app_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "app_users"("id") ON DELETE set null,
	CONSTRAINT "doc_documents_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "doc_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"version" text NOT NULL,
	"file_id" uuid NOT NULL,
	"source_file_id" uuid,
	"change_note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"written_by" uuid,
	"written_by_name" text DEFAULT '' NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_by" uuid,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"returned_note" text,
	CONSTRAINT "doc_versions_status_check" CHECK ("doc_versions"."status" in ('DRAFT', 'CHECKING', 'APPROVING', 'CURRENT', 'SUPERSEDED')),
	CONSTRAINT "doc_versions_document_id_doc_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "doc_documents"("id") ON DELETE cascade,
	CONSTRAINT "doc_versions_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "files"("id"),
	CONSTRAINT "doc_versions_source_file_id_files_id_fk" FOREIGN KEY ("source_file_id") REFERENCES "files"("id"),
	CONSTRAINT "doc_versions_written_by_app_users_id_fk" FOREIGN KEY ("written_by") REFERENCES "app_users"("id") ON DELETE set null,
	CONSTRAINT "doc_versions_checked_by_app_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "app_users"("id") ON DELETE set null,
	CONSTRAINT "doc_versions_approved_by_app_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "doc_nabl_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dept_code" text NOT NULL,
	"certificate_no" text NOT NULL,
	"valid_from" date,
	"valid_until" date NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_nabl_certificates_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code")
);

CREATE TABLE IF NOT EXISTS "doc_nabl_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"certificate_id" uuid NOT NULL,
	"test_name" text NOT NULL,
	"standard" text DEFAULT '' NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_nabl_tests_certificate_id_doc_nabl_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "doc_nabl_certificates"("id") ON DELETE cascade
);

CREATE TABLE IF NOT EXISTS "doc_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"dept_code" text,
	"planned_on" date NOT NULL,
	"auditor" text DEFAULT '' NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'PLANNED' NOT NULL,
	"done_on" date,
	"summary" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_audits_status_check" CHECK ("doc_audits"."status" in ('PLANNED', 'DONE', 'CANCELLED')),
	CONSTRAINT "doc_audits_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code"),
	CONSTRAINT "doc_audits_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "doc_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"no" serial NOT NULL,
	"audit_id" uuid,
	"kind" text DEFAULT 'NC' NOT NULL,
	"dept_code" text,
	"found_on" date NOT NULL,
	"description" text NOT NULL,
	"responsible_id" uuid,
	"due_on" date,
	"corrective_action" text DEFAULT '' NOT NULL,
	"action_by_name" text,
	"action_at" timestamp with time zone,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"closing_note" text,
	"closed_by" uuid,
	"closed_by_name" text,
	"closed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_findings_kind_check" CHECK ("doc_findings"."kind" in ('NC', 'OBSERVATION')),
	CONSTRAINT "doc_findings_status_check" CHECK ("doc_findings"."status" in ('OPEN', 'CLOSED')),
	CONSTRAINT "doc_findings_audit_id_doc_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "doc_audits"("id"),
	CONSTRAINT "doc_findings_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code"),
	CONSTRAINT "doc_findings_responsible_id_app_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "app_users"("id") ON DELETE set null,
	CONSTRAINT "doc_findings_closed_by_app_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "app_users"("id") ON DELETE set null,
	CONSTRAINT "doc_findings_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "doc_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE UNIQUE INDEX IF NOT EXISTS "doc_documents_number_uq" ON "doc_documents" USING btree (lower("number"));
CREATE INDEX IF NOT EXISTS "doc_documents_dept_idx" ON "doc_documents" USING btree ("dept_code");
CREATE INDEX IF NOT EXISTS "doc_findings_audit_idx" ON "doc_findings" USING btree ("audit_id");
CREATE INDEX IF NOT EXISTS "doc_history_entity_idx" ON "doc_history" USING btree ("entity_kind","entity_id");
CREATE INDEX IF NOT EXISTS "doc_nabl_certificates_dept_idx" ON "doc_nabl_certificates" USING btree ("dept_code");
CREATE INDEX IF NOT EXISTS "doc_nabl_tests_certificate_idx" ON "doc_nabl_tests" USING btree ("certificate_id");
CREATE UNIQUE INDEX IF NOT EXISTS "doc_types_name_uq" ON "doc_types" USING btree ("name");
CREATE UNIQUE INDEX IF NOT EXISTS "doc_versions_document_version_uq" ON "doc_versions" USING btree ("document_id",lower("version"));
CREATE UNIQUE INDEX IF NOT EXISTS "doc_versions_one_current_uq" ON "doc_versions" USING btree ("document_id") WHERE "doc_versions"."status" = 'CURRENT';
CREATE UNIQUE INDEX IF NOT EXISTS "doc_versions_one_open_uq" ON "doc_versions" USING btree ("document_id") WHERE "doc_versions"."status" in ('DRAFT', 'CHECKING', 'APPROVING');
CREATE INDEX IF NOT EXISTS "doc_versions_file_idx" ON "doc_versions" USING btree ("file_id");

ALTER TABLE "lab_report_versions" ADD COLUMN IF NOT EXISTS "nabl" jsonb;

COMMIT;
