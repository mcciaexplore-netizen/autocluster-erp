-- Website back office, Phase 9 (job openings): the openings the website's /careers page lists, and
-- the permission to manage them. Additive only, safe to run twice. From `drizzle-kit export`, with
-- IF NOT EXISTS added.
-- Run with:
--   psql "<direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-website-phase9-openings.sql

CREATE TABLE IF NOT EXISTS "job_openings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"qualification" text DEFAULT '' NOT NULL,
	"experience" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"vacancies" integer,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- The new permission, on the default roles.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, p.permission FROM "roles" r
JOIN (VALUES ('Admin', 'openings.manage'), ('Manager', 'openings.manage'), ('Marketing', 'openings.manage')) AS p(role_name, permission) ON p.role_name = r.name
ON CONFLICT DO NOTHING;
