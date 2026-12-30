-- CRM (Dec 2026): the customer's purchase order typed at Receipt of PO, and the query raised when it does not match the quotation.
--
-- Additive only and safe to run twice: six new nullable columns. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_number" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_date" date;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_amount" numeric(14, 2);
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_query" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_query_settled_at" timestamp with time zone;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "po_query_note" text;

COMMIT;
