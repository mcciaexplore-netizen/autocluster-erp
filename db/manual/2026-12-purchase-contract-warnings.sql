-- ACDRI ERPOne, Purchase: the two warnings before a vendor agreement ends become a setting (Settings > Purchase > Limits).
--
-- They were fixed in the code at 30 days and 7 days. Two new columns keep them, and they start at 30 and 7, so nothing changes until someone changes
-- them. Additive only and safe to run twice: no existing row is updated, nothing is dropped or renamed. The second warning must be closer to the end
-- than the first (fewer days), and both are whole days from 1 to 365.
BEGIN;

ALTER TABLE "pur_settings" ADD COLUMN IF NOT EXISTS "contract_warn_first_days" integer DEFAULT 30 NOT NULL;
ALTER TABLE "pur_settings" ADD COLUMN IF NOT EXISTS "contract_warn_second_days" integer DEFAULT 7 NOT NULL;

DO $$ BEGIN
  ALTER TABLE "pur_settings" ADD CONSTRAINT "pur_settings_contract_warn_ck" CHECK ("pur_settings"."contract_warn_first_days" between 1 and 365 and "pur_settings"."contract_warn_second_days" between 1 and 365 and "pur_settings"."contract_warn_second_days" < "pur_settings"."contract_warn_first_days");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
