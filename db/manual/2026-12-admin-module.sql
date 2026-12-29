-- Admin (Dec 2026, Module 10, part 1): its settings. Later files of the same module add the tenants, spaces, agreements, rates, expenses, bills and requests.
--
-- Additive only and safe to run twice: a new table and the one settings row that comes with the app. Nothing existing is changed, renamed or
-- dropped, and no seeded row is updated. The two reminders that an agreement is about to end go out 60 and 30 days before its end; Settings > Admin changes them.
-- Permissions are granted in a second file, 2026-12-admin-permissions.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS "adm_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"expiry_reminder_first_days" integer DEFAULT 60 NOT NULL,
	"expiry_reminder_second_days" integer DEFAULT 30 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_settings_one_row" CHECK ("id" = 1),
	CONSTRAINT "adm_settings_reminder_days_check" CHECK ("expiry_reminder_first_days" between 1 and 365 and "expiry_reminder_second_days" between 1 and 365 and "expiry_reminder_second_days" < "expiry_reminder_first_days")
);
INSERT INTO "adm_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;

COMMIT;
