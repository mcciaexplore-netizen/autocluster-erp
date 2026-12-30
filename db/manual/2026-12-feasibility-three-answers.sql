-- Feasibility has three answers (Dec 2026): in-house, with vendor help (whole job or marked parts), not feasible. Each part of the form can be marked for
-- a vendor.
--
-- Additive only and safe to run twice: one new column that starts as "no". Nothing existing is changed.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "lab_feasibility_rows" ADD COLUMN IF NOT EXISTS "with_vendor" boolean DEFAULT false NOT NULL;

COMMIT;
