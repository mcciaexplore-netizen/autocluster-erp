-- ACDRI ERPOne, Quotations (Issue #32): a supplementary quotation keeps the customer's email as a file (the shared drag-and-drop upload),
-- next to the revised PO it already kept. Only adds one column, and is safe to run twice.
BEGIN;

ALTER TABLE "quote_revisions" ADD COLUMN IF NOT EXISTS "email_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL;

COMMIT;
