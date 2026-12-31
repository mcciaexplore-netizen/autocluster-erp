-- Quotations (Dec 2026): who is printed at the foot of a quotation. APPROVERS (the default) = the people who really approved it; FIXED = the role holders.
--
-- Additive only and safe to run twice: one new column with a default. Nothing existing is changed, renamed or deleted, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "quote_signoff_mode" text DEFAULT 'APPROVERS' NOT NULL;

COMMIT;
