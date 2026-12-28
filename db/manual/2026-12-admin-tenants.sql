-- Admin (Dec 2026, Module 10, part 1, stage A1): spaces, tenants and their agreements, kept with their history.
--
-- Additive only and safe to run twice: new tables, and one new column on adm_settings (the yearly rent escalation, empty to start with). Nothing existing is
-- changed, renamed, deleted or updated, and no row is inserted. Money is whole paise (bigint). A rent period is kept, never overwritten: stage A2 adds the
-- revised periods (through the approval table's row 21); this file only holds the first period of an agreement.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "adm_settings" ADD COLUMN IF NOT EXISTS "annual_escalation_pct" numeric(5, 2);
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'adm_settings_escalation_check') THEN
		ALTER TABLE "adm_settings" ADD CONSTRAINT "adm_settings_escalation_check" CHECK ("annual_escalation_pct" is null or ("annual_escalation_pct" >= 0 and "annual_escalation_pct" <= 100));
	END IF;
END $$;

CREATE TABLE IF NOT EXISTS "adm_spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"area_sq_ft" numeric(10, 2),
	"location" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid CONSTRAINT "adm_spaces_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "adm_spaces_name_key" ON "adm_spaces" ("name");

CREATE TABLE IF NOT EXISTS "adm_tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"contact_name" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"pan" text DEFAULT '' NOT NULL,
	"gstin" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid CONSTRAINT "adm_tenants_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_tenants_status_check" CHECK ("status" in ('ACTIVE', 'ENDED'))
);
CREATE INDEX IF NOT EXISTS "adm_tenants_status_idx" ON "adm_tenants" ("status");

CREATE TABLE IF NOT EXISTS "adm_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL CONSTRAINT "adm_agreements_tenant_id_adm_tenants_id_fk" REFERENCES "adm_tenants"("id") ON DELETE RESTRICT,
	"space_id" uuid NOT NULL CONSTRAINT "adm_agreements_space_id_adm_spaces_id_fk" REFERENCES "adm_spaces"("id") ON DELETE RESTRICT,
	"agreement_no" text DEFAULT '' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"area_sq_ft" numeric(10, 2),
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"ended_on" date,
	"end_reason" text,
	"file_id" uuid CONSTRAINT "adm_agreements_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"notes" text DEFAULT '' NOT NULL,
	"reminder_first_at" timestamp with time zone,
	"reminder_second_at" timestamp with time zone,
	"created_by" uuid CONSTRAINT "adm_agreements_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_agreements_range_check" CHECK ("ends_on" >= "starts_on"),
	CONSTRAINT "adm_agreements_status_check" CHECK ("status" in ('ACTIVE', 'ENDED'))
);
CREATE INDEX IF NOT EXISTS "adm_agreements_tenant_idx" ON "adm_agreements" ("tenant_id");
CREATE INDEX IF NOT EXISTS "adm_agreements_space_idx" ON "adm_agreements" ("space_id");
CREATE INDEX IF NOT EXISTS "adm_agreements_ends_idx" ON "adm_agreements" ("ends_on");

CREATE TABLE IF NOT EXISTS "adm_agreement_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL CONSTRAINT "adm_agreement_periods_agreement_id_adm_agreements_id_fk" REFERENCES "adm_agreements"("id") ON DELETE CASCADE,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"monthly_rent_paise" bigint NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_by" uuid CONSTRAINT "adm_agreement_periods_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_agreement_periods_range_check" CHECK ("to_date" >= "from_date"),
	CONSTRAINT "adm_agreement_periods_rent_check" CHECK ("monthly_rent_paise" > 0)
);
CREATE INDEX IF NOT EXISTS "adm_agreement_periods_agreement_idx" ON "adm_agreement_periods" ("agreement_id", "from_date");

CREATE TABLE IF NOT EXISTS "adm_tenant_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL CONSTRAINT "adm_tenant_notes_tenant_id_adm_tenants_id_fk" REFERENCES "adm_tenants"("id") ON DELETE CASCADE,
	"note" text NOT NULL,
	"by_user_id" uuid CONSTRAINT "adm_tenant_notes_by_user_id_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "adm_tenant_notes_tenant_idx" ON "adm_tenant_notes" ("tenant_id", "created_at");

CREATE TABLE IF NOT EXISTS "adm_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"reason" text,
	"by_user_id" uuid CONSTRAINT "adm_history_by_user_id_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "adm_history_entity_idx" ON "adm_history" ("entity_kind", "entity_id");

COMMIT;
