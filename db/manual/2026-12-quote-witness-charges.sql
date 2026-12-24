-- ACDRI ERPOne, Quotations (Issue #112): the witness charge. Only adds, and is safe to run twice.
--   settings.quote_witness_pct   the percentage (Settings > Quotations); 10 to start with. Empty = no witness charge can be added.
--   settings.quote_witness_base  what the percentage is taken on: AFTER_DISCOUNT (to start with) or BEFORE_DISCOUNT.
--   quotations.witness_*         what a quotation was saved with (so a later change in Settings never moves it) and the charge itself.
--   quotes.witness               the permission to change those two settings, given to the Admin role only.
BEGIN;

ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "quote_witness_pct" numeric(5, 2) DEFAULT '10';
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "quote_witness_base" text NOT NULL DEFAULT 'AFTER_DISCOUNT';

ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "witness_pct" numeric(5, 2);
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "witness_base" text;
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "witness_charge" numeric(14, 2) NOT NULL DEFAULT 0;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'quotes.witness' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
