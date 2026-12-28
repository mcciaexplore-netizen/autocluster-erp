-- ACDRI quotations (Dec 2026, Issue #113 retest): the list rate each LINE used, so the sheet's note describes what the lines carry.
--
-- Additive only and safe to run twice: one new, empty column. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
--   quotation_items.rate_kind   "MSME" or "OEM" on a line priced at the facility's list rate of that kind; empty on a line with a special rate, a
--                               customer rate card rate or a typed rate, and on every line saved before this column existed (those lines keep reading
--                               the quotation's own rate_kind, as they always did).
-- Code from before this column ignores it: it is not read, and it is not written when such code saves a quotation again (the line then has none, and the
-- sheet falls back to the quotation's own rate_kind).
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "rate_kind" text;

COMMIT;
