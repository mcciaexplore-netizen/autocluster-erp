-- HR > Recruitment is the one list of job openings (Issue #92). The website's openings and job applications already live in
-- job_openings and job_applications: Recruitment now reads and writes those same rows, so nothing is copied and nothing is deleted.
-- The existing openings and applications simply appear in Recruitment (applications with status NEW show under "Applied").
--
-- This file only adds the three details Recruitment shows on an opening (department, location, employment type), empty for the
-- openings already there. Additive only, safe to run twice. From `drizzle-kit export`, with IF NOT EXISTS added.
-- The new "Offered" stage is a new value in job_applications.status (a text column): nothing to change for it.
-- Run with:
--   psql "<direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-recruitment-one-list.sql

ALTER TABLE "job_openings" ADD COLUMN IF NOT EXISTS "department" text DEFAULT '' NOT NULL;
ALTER TABLE "job_openings" ADD COLUMN IF NOT EXISTS "location" text DEFAULT '' NOT NULL;
ALTER TABLE "job_openings" ADD COLUMN IF NOT EXISTS "employment_type" text DEFAULT '' NOT NULL;
