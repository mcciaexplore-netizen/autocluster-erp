-- CRM (Dec 2026): the customer type "Other", which asks for a few words.
--
-- Additive only and safe to run twice: one new nullable column, and "Other" added to the list of customer types (Settings > CRM) when no type
-- has that name. A name already there, hidden or not and in capitals or not, is left as it is, and an empty list stays empty. Nothing existing
-- is changed, renamed or deleted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "customer_type_other" text;

INSERT INTO "crm_customer_types" ("name", "sort_order")
SELECT 'Other', (SELECT coalesce(max("sort_order"), 0) FROM "crm_customer_types") + 1
WHERE EXISTS (SELECT 1 FROM "crm_customer_types")
  AND NOT EXISTS (SELECT 1 FROM "crm_customer_types" t WHERE lower(btrim(t."name")) = 'other');

COMMIT;
