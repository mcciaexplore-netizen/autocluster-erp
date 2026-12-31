-- ACDRI ERPOne, TDS on receipts (Invoicing): the section and the certificate number of the tax a customer deducted. Only adds empty columns; safe to run twice.
BEGIN;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "tds_section" text;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "tds_certificate" text;
ALTER TABLE "invoice_payment_voids" ADD COLUMN IF NOT EXISTS "tds_section" text;
ALTER TABLE "invoice_payment_voids" ADD COLUMN IF NOT EXISTS "tds_certificate" text;
COMMIT;
