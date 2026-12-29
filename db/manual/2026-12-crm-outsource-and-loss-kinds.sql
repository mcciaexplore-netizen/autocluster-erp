-- CRM workflow, Group 1 (Dec 2026): an enquiry that is not feasible in-house can be moved to Outsource, loss reasons get a kind, and the feasibility form
-- records why a job is not feasible.
--
-- Additive only and safe to run twice: new columns, each with a default or empty to start with, and one check on the new column. Nothing existing is
-- changed, renamed, deleted or updated. A loss reason added before this file starts as kind OTHER until an admin chooses a kind in Settings > CRM.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "outsourced_reason" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "outsourced_detail" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "outsourced_at" timestamp with time zone;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "outsourced_by" uuid CONSTRAINT "leads_outsourced_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL;

ALTER TABLE "crm_lost_reasons" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'OTHER' NOT NULL;
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lost_reasons_kind_check') THEN
		ALTER TABLE "crm_lost_reasons" ADD CONSTRAINT "crm_lost_reasons_kind_check" CHECK ("kind" in ('NOT_FEASIBLE', 'NOT_CONVERTED', 'OTHER'));
	END IF;
END $$;

ALTER TABLE "lab_feasibility" ADD COLUMN IF NOT EXISTS "reason" text DEFAULT '' NOT NULL;
ALTER TABLE "lab_feasibility" ADD COLUMN IF NOT EXISTS "reason_note" text DEFAULT '' NOT NULL;

COMMIT;
