-- Job applications (Dec 2026): the website's careers form no longer creates a CRM enquiry. Applications go to their own
-- table, seen only by HR and Admin (Settings > Job openings > Applications), CV included.
-- Additive only and safe to run twice: two new tables and one new permission for the Admin and HR roles. Changes no
-- existing row. Run it BEFORE the new version starts: the new code writes careers forms into job_applications.
-- Moving the applications already in the CRM is a separate one-off step (db/once/2026-12-careers-move-from-crm.sql).
BEGIN;

-- 1. Application numbers (ACDRI/JA/2026-27/0001), one counter per financial year, like enquiries.
CREATE TABLE IF NOT EXISTS "job_application_counters" (
	"fy" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

-- 2. The applications.
CREATE TABLE IF NOT EXISTS "job_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"opening_id" uuid,
	"position" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"college_or_company" text DEFAULT '' NOT NULL,
	"applicant_type" text DEFAULT '' NOT NULL,
	"qualification" text DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"cv_file_id" uuid,
	"status" text DEFAULT 'NEW' NOT NULL,
	"status_changed_at" timestamp with time zone,
	"status_changed_by" text,
	"consent_at" timestamp with time zone,
	"came_from" text,
	"moved_from" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_opening_id_job_openings_id_fk') THEN
    ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_opening_id_job_openings_id_fk" FOREIGN KEY ("opening_id") REFERENCES "public"."job_openings"("id") ON DELETE set null ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_cv_file_id_files_id_fk') THEN
    ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_cv_file_id_files_id_fk" FOREIGN KEY ("cv_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "job_applications_no_idx" ON "job_applications" USING btree ("application_no");
CREATE UNIQUE INDEX IF NOT EXISTS "job_applications_fy_seq_idx" ON "job_applications" USING btree ("fy","seq");
CREATE INDEX IF NOT EXISTS "job_applications_opening_idx" ON "job_applications" USING btree ("opening_id");
CREATE INDEX IF NOT EXISTS "job_applications_created_idx" ON "job_applications" USING btree ("created_at");

-- 3. Who may see them: Admin and HR only (lib/auth/permissions.ts DEFAULT_ROLES). Roles that don't exist are skipped.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'careers.applications' FROM "roles" r WHERE r.name IN ('Admin', 'HR')
ON CONFLICT DO NOTHING;

COMMIT;
