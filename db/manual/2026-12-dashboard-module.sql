-- Management dashboard (Dec 2026, Module 11, part 2): its settings. Later files of the same module add the targets and budgets.
--
-- Additive only and safe to run twice: a new table and the one settings row that comes with the app. Nothing existing is changed, renamed or
-- dropped, and no seeded row is updated. The financial year starts in April (India's), which Settings > Dashboard shows and changes.
-- Permissions are granted in a second file, 2026-12-dashboard-permissions.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS "dash_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"fy_start_month" integer DEFAULT 4 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dash_settings_one_row" CHECK ("id" = 1),
	CONSTRAINT "dash_settings_fy_month_check" CHECK ("fy_start_month" between 1 and 12)
);
INSERT INTO "dash_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;

COMMIT;
