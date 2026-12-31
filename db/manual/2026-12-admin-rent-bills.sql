-- Admin (Dec 2026, Module 10, part 1, stage A3): the monthly rent bill. A draft invoice made in Invoicing without a quotation, built from an agreement, its
-- rent periods, its electricity arrangement and its meter readings, and a read-only panel of what a tenant owes or has paid in advance.
--
-- Additive only and safe to run twice: new columns that start empty (the tenant's company, and the billing settings, none of which has a value until Admin and
-- Accounts type it), and one new table. Nothing existing is changed, renamed, deleted or updated, and no row is inserted. The draft invoice itself is a row of
-- invoice_docs, made by the application; adm_rent_bills only says which agreement and month it is for. A draft that is discarded takes its row with it
-- (ON DELETE CASCADE), so the month can be billed again; a raised invoice can never be deleted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "adm_tenants" ADD COLUMN IF NOT EXISTS "company_id" uuid CONSTRAINT "adm_tenants_company_id_crm_companies_id_fk" REFERENCES "crm_companies"("id") ON DELETE SET NULL;
ALTER TABLE "adm_tenants" ADD COLUMN IF NOT EXISTS "company_made" boolean DEFAULT false NOT NULL;
CREATE INDEX IF NOT EXISTS "adm_tenants_company_idx" ON "adm_tenants" ("company_id");

ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "bill_dept_code" text CONSTRAINT "adm_settings_bill_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE SET NULL;
ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "bill_place_of_supply" text;
ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "rent_hsn_sac" text DEFAULT '' NOT NULL;
ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "rent_gst_pct" numeric(5, 2);
ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "electricity_hsn_sac" text DEFAULT '' NOT NULL;
ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "electricity_gst_pct" numeric(5, 2);
ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "bill_credit_days" integer;

DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'adm_settings_bill_check') THEN
		ALTER TABLE "adm_settings" ADD CONSTRAINT "adm_settings_bill_check" CHECK (("rent_gst_pct" is null or ("rent_gst_pct" >= 0 and "rent_gst_pct" <= 100)) and ("electricity_gst_pct" is null or ("electricity_gst_pct" >= 0 and "electricity_gst_pct" <= 100)) and ("bill_credit_days" is null or ("bill_credit_days" >= 0 and "bill_credit_days" <= 365)));
	END IF;
END $$;

CREATE TABLE IF NOT EXISTS "adm_rent_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL CONSTRAINT "adm_rent_bills_agreement_id_adm_agreements_id_fk" REFERENCES "adm_agreements"("id") ON DELETE RESTRICT,
	"month" date NOT NULL,
	"doc_id" uuid NOT NULL CONSTRAINT "adm_rent_bills_doc_id_invoice_docs_id_fk" REFERENCES "invoice_docs"("id") ON DELETE CASCADE,
	"rent_paise" bigint DEFAULT 0 NOT NULL,
	"electricity_paise" bigint DEFAULT 0 NOT NULL,
	"electricity_pending" boolean DEFAULT false NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_by" uuid CONSTRAINT "adm_rent_bills_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_rent_bills_month_check" CHECK (extract(day from "month") = 1),
	CONSTRAINT "adm_rent_bills_amounts_check" CHECK ("rent_paise" >= 0 and "electricity_paise" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "adm_rent_bills_month_key" ON "adm_rent_bills" ("agreement_id", "month");
CREATE INDEX IF NOT EXISTS "adm_rent_bills_doc_idx" ON "adm_rent_bills" ("doc_id");

COMMIT;
