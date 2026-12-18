-- Home "Today's activities": whose tasks each person sees. MINE (only tasks assigned to them, the
-- default for everyone) or EVERYONE (Admin and Manager may switch; kept per person).
-- Additive only, safe to run twice.
-- Run with:
--   psql "<direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-today-view.sql

ALTER TABLE "app_users" ADD COLUMN IF NOT EXISTS "today_view" text DEFAULT 'MINE' NOT NULL;
