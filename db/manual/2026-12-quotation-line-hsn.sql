-- ACDRI quotations (31 Dec 2026, Issue #164): the HSN / SAC code of each line.
--
-- Additive only and safe to run twice: one new, empty column. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
--   quotation_items.hsn_sac   the facility's code, or the code typed on the line when its facility has none; "" while that code is still needed;
--                             NULL on outsourced work, on a facility that is not on the list, and on every line saved before this column existed.
-- Code from before this column ignores it.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "hsn_sac" text;

COMMIT;
