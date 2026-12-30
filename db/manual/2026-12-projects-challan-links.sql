-- Projects (Dec 2026): a returnable challan out is tied to the vendor's purchase order and its PCS, and the customer's returnable material is marked as returned when it goes out.
--
-- Additive only and safe to run twice: three new nullable columns and one new table with its indexes. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "project_challans" ADD COLUMN IF NOT EXISTS "order_id" uuid;
ALTER TABLE "project_challans" ADD COLUMN IF NOT EXISTS "pcs_id" uuid;
ALTER TABLE "project_challans" ADD COLUMN IF NOT EXISTS "no_order_reason" text;
CREATE INDEX IF NOT EXISTS "project_challans_order_idx" ON "project_challans" ("order_id");

CREATE TABLE IF NOT EXISTS "inward_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inward_item_id" uuid NOT NULL CONSTRAINT "inward_returns_inward_item_id_fkey" REFERENCES "inward_items"("id") ON DELETE CASCADE,
	"delivery_id" uuid NOT NULL CONSTRAINT "inward_returns_delivery_id_fkey" REFERENCES "project_deliveries"("id") ON DELETE CASCADE,
	"quantity" numeric(14, 3) NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "inward_returns_item_idx" ON "inward_returns" ("inward_item_id");
CREATE INDEX IF NOT EXISTS "inward_returns_delivery_idx" ON "inward_returns" ("delivery_id");

COMMIT;
