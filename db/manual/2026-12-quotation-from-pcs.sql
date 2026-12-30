-- ACDRI quotations (Dec 2026): a quotation line priced from an approved Price Comparison Statement (outsourced work).
--
-- Additive only and safe to run twice: two new, empty columns. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
--   quotation_items.pcs_id        the statement (pur_pcs) the line is priced from; empty on every other line. No foreign key: a quotation keeps what it was saved with.
--   quotation_items.vendor_price  the vendor's approved price when the line was saved (rupees). For the staff who quote; it never prints.
-- Code from before these columns ignores them.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "pcs_id" uuid;
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "vendor_price" numeric(14, 2);

COMMIT;
