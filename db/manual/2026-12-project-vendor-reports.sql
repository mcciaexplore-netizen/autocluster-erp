-- Projects (Dec 2026): the report a vendor sends back with an outsourced job, kept on the project.
--
-- Additive only and safe to run twice: one new table and its indexes. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "project_vendor_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL CONSTRAINT "project_vendor_reports_project_id_projects_id_fk" REFERENCES "projects"("id") ON DELETE CASCADE,
	"file_id" uuid NOT NULL CONSTRAINT "project_vendor_reports_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE RESTRICT,
	"challan_id" uuid CONSTRAINT "project_vendor_reports_challan_id_project_challans_id_fk" REFERENCES "project_challans"("id") ON DELETE SET NULL,
	"grn_id" uuid,
	"added_by" uuid CONSTRAINT "project_vendor_reports_added_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"added_by_name" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_reason" text
);
CREATE INDEX IF NOT EXISTS "project_vendor_reports_project_idx" ON "project_vendor_reports" ("project_id");
CREATE INDEX IF NOT EXISTS "project_vendor_reports_file_idx" ON "project_vendor_reports" ("file_id");

COMMIT;
