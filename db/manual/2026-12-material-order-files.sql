-- ACDRI ERPOne: files on material in and on the vendor's purchase order, and what went out with a delivery. Only adds columns with an empty default; safe to run twice.
BEGIN;
ALTER TABLE "inward_entries" ADD COLUMN IF NOT EXISTS "file_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
ALTER TABLE "lead_inwards" ADD COLUMN IF NOT EXISTS "file_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
ALTER TABLE "pur_orders" ADD COLUMN IF NOT EXISTS "file_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
ALTER TABLE "project_deliveries" ADD COLUMN IF NOT EXISTS "sent_with" jsonb DEFAULT '[]'::jsonb NOT NULL;
COMMIT;
