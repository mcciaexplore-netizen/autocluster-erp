-- Issue #107: a project step can have more than one owner level (ACDRI's stage sheet gives Invoice to Level 3 and Level 11).
-- Additive only, safe to run twice: one new column on project_stages. `owner_level` stays as it was and stays readable; the
-- app uses `owner_levels` when it has any level and falls back to `owner_level` alone when it is empty, so no row needs
-- changing for the app to work as before.
-- Run with:
--   psql "<direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-project-step-owner-levels.sql

ALTER TABLE "project_stages" ADD COLUMN IF NOT EXISTS "owner_levels" smallint[] DEFAULT '{}'::smallint[] NOT NULL;
