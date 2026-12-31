-- Admin (Dec 2026, Module 10, part 1, stage A6): maintenance requests to the Admin department (the building: a leaking tap, a light, a lock). A head of
-- department (or someone in Admin) raises a request; the Admin department handles it: Open, In progress, Done or Cancelled, with the action taken and the date done.
-- Machine maintenance stays in Module 9 (it needs a machine); nothing here changes it.
--
-- Additive only and safe to run twice. What it adds:
--   * two new tables: adm_request_lists (Admin's own lists of categories and places) and adm_requests (the requests);
--   * the five starting categories (Building, Housekeeping, Electrical, Civil, Other), ON CONFLICT DO NOTHING; they are only a starting list that Admin
--     changes in Settings > Admin, not demo data; the list of places starts empty;
--   * one new permission, admin.request ("raise a request and see the ones you raised"), given to Level 4 (HOD) and Level 10 (Admin) and the Admin role,
--     ON CONFLICT DO NOTHING. No existing grant is changed or removed, and nothing is updated or deleted.
-- Nothing is ever deleted afterwards: a list entry is made inactive, a request is cancelled, never removed. Applied once by the Vercel build's db/manual
-- runner (ORDER.txt); it can safely be run again. No demo data: the lists hold only the five starting categories above.

BEGIN;

CREATE TABLE IF NOT EXISTS "adm_request_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid CONSTRAINT "adm_request_lists_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_request_lists_kind_check" CHECK ("kind" in ('CATEGORY', 'PLACE'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "adm_request_lists_name_key" ON "adm_request_lists" ("kind", lower("name"));

CREATE TABLE IF NOT EXISTS "adm_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"no" serial NOT NULL,
	"category_id" uuid NOT NULL CONSTRAINT "adm_requests_category_id_adm_request_lists_id_fk" REFERENCES "adm_request_lists"("id") ON DELETE RESTRICT,
	"place_id" uuid CONSTRAINT "adm_requests_place_id_adm_request_lists_id_fk" REFERENCES "adm_request_lists"("id") ON DELETE RESTRICT,
	"where_text" text DEFAULT '' NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"action_taken" text DEFAULT '' NOT NULL,
	"done_on" date,
	"file_id" uuid CONSTRAINT "adm_requests_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"raised_by" uuid CONSTRAINT "adm_requests_raised_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"raised_by_name" text DEFAULT '' NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_requests_status_check" CHECK ("status" in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
	CONSTRAINT "adm_requests_done_check" CHECK ("status" <> 'DONE' or "done_on" is not null)
);
CREATE UNIQUE INDEX IF NOT EXISTS "adm_requests_no_key" ON "adm_requests" ("no");
CREATE INDEX IF NOT EXISTS "adm_requests_status_idx" ON "adm_requests" ("status", "raised_at");
CREATE INDEX IF NOT EXISTS "adm_requests_raised_by_idx" ON "adm_requests" ("raised_by");

INSERT INTO "adm_request_lists" ("kind", "name") VALUES
	('CATEGORY', 'Building'),
	('CATEGORY', 'Housekeeping'),
	('CATEGORY', 'Electrical'),
	('CATEGORY', 'Civil'),
	('CATEGORY', 'Other')
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'admin.request' FROM "roles" r WHERE r.name = 'Admin' OR r.authority_level IN (4, 10)
ON CONFLICT DO NOTHING;

COMMIT;
