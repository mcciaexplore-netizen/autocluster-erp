-- Admin (Jan 2027, Module 10, part 1, Issues #189 and #190): History keeps the OLD bill of an expense or of a housekeeping and security bill when a change
-- replaces or removes it, so it can still be opened (with the same right as the bill itself).
--
-- Additive only and safe to run twice: one new empty column on adm_history, nothing else. No row is inserted, updated or deleted, no permission is added or
-- changed, and no existing column or constraint is touched. A change made before this file has no old bill kept (the column is empty); a change made after
-- it keeps the old file.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "adm_history" ADD COLUMN IF NOT EXISTS "file_id" uuid CONSTRAINT "adm_history_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL;

COMMIT;
