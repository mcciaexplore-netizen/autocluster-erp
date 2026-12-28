-- Admin (Dec 2026, Module 10, part 1, stage A2): rent and electricity changes, asked for and approved, and the meter readings.
--
-- Additive only and safe to run twice: new tables. Nothing existing is changed, renamed, deleted or updated, and no row is inserted. A change to a rent
-- or an electricity rate is never typed straight in: it is a row in adm_rate_requests that goes through the approval table's row 21 (asked by Admin,
-- first approved by the HR and Admin head, then by the MD), and only when it is approved does it become a new rent period or electricity term. Every
-- period and term is kept, never overwritten. Money is whole paise (bigint); the price of one unit of electricity is paise with two decimals (numeric),
-- because a rate such as 9.375 rupees a unit has a fraction of a paisa's worth in it. Electricity is either a fixed amount a month or the units read on
-- the tenant's meter times the rate; the readings are kept in adm_meter_readings.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "adm_electricity_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL CONSTRAINT "adm_electricity_terms_agreement_id_adm_agreements_id_fk" REFERENCES "adm_agreements"("id") ON DELETE CASCADE,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"mode" text NOT NULL,
	"fixed_monthly_paise" bigint,
	"unit_rate_paise" numeric(14, 2),
	"reason" text DEFAULT '' NOT NULL,
	"created_by" uuid CONSTRAINT "adm_electricity_terms_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_electricity_terms_range_check" CHECK ("to_date" >= "from_date"),
	CONSTRAINT "adm_electricity_terms_mode_check" CHECK (
		("mode" = 'FIXED' and "fixed_monthly_paise" is not null and "fixed_monthly_paise" > 0 and "unit_rate_paise" is null)
		or ("mode" = 'METER' and "unit_rate_paise" is not null and "unit_rate_paise" > 0 and "fixed_monthly_paise" is null)
	)
);
CREATE INDEX IF NOT EXISTS "adm_electricity_terms_agreement_idx" ON "adm_electricity_terms" ("agreement_id", "from_date");

CREATE TABLE IF NOT EXISTS "adm_meter_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL CONSTRAINT "adm_meter_readings_agreement_id_adm_agreements_id_fk" REFERENCES "adm_agreements"("id") ON DELETE RESTRICT,
	"read_on" date NOT NULL,
	"reading" numeric(14, 2) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid CONSTRAINT "adm_meter_readings_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_meter_readings_reading_check" CHECK ("reading" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "adm_meter_readings_day_key" ON "adm_meter_readings" ("agreement_id", "read_on");

CREATE TABLE IF NOT EXISTS "adm_rate_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL CONSTRAINT "adm_rate_requests_agreement_id_adm_agreements_id_fk" REFERENCES "adm_agreements"("id") ON DELETE RESTRICT,
	"kind" text NOT NULL,
	"effective_from" date NOT NULL,
	"new_rent_paise" bigint,
	"new_mode" text,
	"new_fixed_monthly_paise" bigint,
	"new_unit_rate_paise" numeric(14, 2),
	"narration" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"flow_request_id" uuid CONSTRAINT "adm_rate_requests_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"requested_by" uuid CONSTRAINT "adm_rate_requests_requested_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "adm_rate_requests_status_check" CHECK ("status" in ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED')),
	CONSTRAINT "adm_rate_requests_kind_check" CHECK (
		("kind" = 'RENT' and "new_rent_paise" is not null and "new_rent_paise" > 0 and "new_mode" is null and "new_fixed_monthly_paise" is null and "new_unit_rate_paise" is null)
		or ("kind" = 'ELECTRICITY' and "new_rent_paise" is null and (
			("new_mode" = 'FIXED' and "new_fixed_monthly_paise" is not null and "new_fixed_monthly_paise" > 0 and "new_unit_rate_paise" is null)
			or ("new_mode" = 'METER' and "new_unit_rate_paise" is not null and "new_unit_rate_paise" > 0 and "new_fixed_monthly_paise" is null)
		))
	)
);
CREATE INDEX IF NOT EXISTS "adm_rate_requests_agreement_idx" ON "adm_rate_requests" ("agreement_id", "status");
CREATE INDEX IF NOT EXISTS "adm_rate_requests_flow_idx" ON "adm_rate_requests" ("flow_request_id");

COMMIT;
