-- CRM workflow, Group 1 (Dec 2026): the design files (STEP, IGES, STL, drawings) that go to the vendors with a vendor enquiry.
--
-- Additive only and safe to run twice: one new table and its index. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "pur_enquiry_files" (
	"enquiry_id" uuid NOT NULL CONSTRAINT "pur_enquiry_files_enquiry_id_pur_enquiries_id_fk" REFERENCES "pur_enquiries"("id") ON DELETE CASCADE,
	"file_id" uuid NOT NULL CONSTRAINT "pur_enquiry_files_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE CASCADE,
	"added_by" uuid CONSTRAINT "pur_enquiry_files_added_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_enquiry_files_enquiry_id_file_id_pk" PRIMARY KEY("enquiry_id","file_id")
);
CREATE INDEX IF NOT EXISTS "pur_enquiry_files_file_idx" ON "pur_enquiry_files" ("file_id");

COMMIT;
