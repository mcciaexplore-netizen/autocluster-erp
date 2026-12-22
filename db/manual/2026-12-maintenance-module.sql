-- Maintenance and calibration module (Dec 2026, Module 9): the equipment register, calibration history, maintenance and breakdown requests,
-- machine downtime, preventive maintenance schedules, and AMC contracts with their visits, plus Settings > Maintenance.
--
-- Additive only and safe to run twice: new tables, new indexes, and the one settings row that comes with the app. Nothing existing is
-- changed, renamed or dropped, and no seeded row is updated. Every value ACDRI has not decided is EMPTY or a plain starting value that
-- Settings > Maintenance shows and changes: the equipment ID pattern is empty (an ID is then typed as it is), the hard-block policy is Off.
-- Permissions are granted in a second file, 2026-12-maintenance-permissions.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS "mnt_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"equipment_id_pattern" text DEFAULT '' NOT NULL,
	"request_prefix" text DEFAULT 'MR' NOT NULL,
	"default_interval_months" integer DEFAULT 12 NOT NULL,
	"calibration_lead_days" integer DEFAULT 30 NOT NULL,
	"amc_lead_days" integer DEFAULT 30 NOT NULL,
	"pm_lead_days" integer DEFAULT 7 NOT NULL,
	"hard_block_policy" text DEFAULT 'OFF' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_settings_one_row" CHECK ("id" = 1),
	CONSTRAINT "mnt_settings_policy_check" CHECK ("hard_block_policy" in ('OFF', 'WARN', 'BLOCK'))
);
INSERT INTO "mnt_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS "mnt_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "mnt_equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" text NOT NULL,
	"name" text NOT NULL,
	"dept_code" text NOT NULL CONSTRAINT "mnt_equipment_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"make_model" text DEFAULT '' NOT NULL,
	"serial_no" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'IN_SERVICE' NOT NULL,
	"purchase_date" date,
	"facility_id" uuid CONSTRAINT "mnt_equipment_facility_id_quote_facilities_id_fk" REFERENCES "quote_facilities"("id") ON DELETE SET NULL,
	"notes" text DEFAULT '' NOT NULL,
	"photo_file_id" uuid CONSTRAINT "mnt_equipment_photo_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"needs_calibration" boolean DEFAULT true NOT NULL,
	"interval_months" integer,
	"last_calibrated_on" date,
	"next_due_on" date,
	"due_manual" boolean DEFAULT false NOT NULL,
	"due_reason" text,
	"retired_at" timestamp with time zone,
	"retired_reason" text,
	"retired_by_name" text,
	"created_by" uuid CONSTRAINT "mnt_equipment_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_equipment_status_check" CHECK ("status" in ('IN_SERVICE', 'UNDER_MAINTENANCE', 'OUT_OF_CALIBRATION', 'RETIRED')),
	CONSTRAINT "mnt_equipment_interval_check" CHECK ("interval_months" is null or ("interval_months" >= 1 and "interval_months" <= 120))
);
CREATE UNIQUE INDEX IF NOT EXISTS "mnt_equipment_id_uq" ON "mnt_equipment" (lower("equipment_id"));
CREATE UNIQUE INDEX IF NOT EXISTS "mnt_equipment_facility_uq" ON "mnt_equipment" ("facility_id") WHERE "facility_id" is not null and "status" <> 'RETIRED';
CREATE INDEX IF NOT EXISTS "mnt_equipment_dept_idx" ON "mnt_equipment" ("dept_code");
CREATE INDEX IF NOT EXISTS "mnt_equipment_due_idx" ON "mnt_equipment" ("next_due_on");

CREATE TABLE IF NOT EXISTS "mnt_calibrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL CONSTRAINT "mnt_calibrations_equipment_id_mnt_equipment_id_fk" REFERENCES "mnt_equipment"("id") ON DELETE RESTRICT,
	"calibrated_on" date NOT NULL,
	"next_due_on" date NOT NULL,
	"interval_months" integer NOT NULL,
	"due_manual" boolean DEFAULT false NOT NULL,
	"due_reason" text,
	"agency_vendor_id" uuid CONSTRAINT "mnt_calibrations_agency_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE SET NULL,
	"agency_name" text DEFAULT '' NOT NULL,
	"certificate_no" text DEFAULT '' NOT NULL,
	"nabl_ref" text DEFAULT '' NOT NULL,
	"certificate_file_id" uuid CONSTRAINT "mnt_calibrations_certificate_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"notes" text DEFAULT '' NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"voided_by_name" text,
	"created_by" uuid CONSTRAINT "mnt_calibrations_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_calibrations_due_check" CHECK ("next_due_on" >= "calibrated_on"),
	CONSTRAINT "mnt_calibrations_void_check" CHECK (("voided_at" is null) = ("void_reason" is null))
);
CREATE INDEX IF NOT EXISTS "mnt_calibrations_equipment_idx" ON "mnt_calibrations" ("equipment_id", "calibrated_on");

CREATE TABLE IF NOT EXISTS "mnt_pm_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL CONSTRAINT "mnt_pm_schedules_equipment_id_mnt_equipment_id_fk" REFERENCES "mnt_equipment"("id") ON DELETE RESTRICT,
	"title" text NOT NULL,
	"every_n" integer NOT NULL,
	"unit" text DEFAULT 'MONTHS' NOT NULL,
	"next_due_on" date NOT NULL,
	"last_done_on" date,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_pm_schedules_every_check" CHECK ("every_n" >= 1 and "every_n" <= 999),
	CONSTRAINT "mnt_pm_schedules_unit_check" CHECK ("unit" in ('DAYS', 'MONTHS'))
);
CREATE INDEX IF NOT EXISTS "mnt_pm_schedules_equipment_idx" ON "mnt_pm_schedules" ("equipment_id");

CREATE TABLE IF NOT EXISTS "mnt_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_no" text NOT NULL,
	"equipment_id" uuid NOT NULL CONSTRAINT "mnt_requests_equipment_id_mnt_equipment_id_fk" REFERENCES "mnt_equipment"("id") ON DELETE RESTRICT,
	"dept_code" text NOT NULL CONSTRAINT "mnt_requests_dept_code_departments_code_fk" REFERENCES "departments"("code"),
	"kind" text DEFAULT 'BREAKDOWN' NOT NULL,
	"problem" text NOT NULL,
	"urgency" text DEFAULT 'NORMAL' NOT NULL,
	"noticed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"machine_down" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"raised_by" uuid CONSTRAINT "mnt_requests_raised_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"raised_by_name" text DEFAULT '' NOT NULL,
	"assigned_to" uuid CONSTRAINT "mnt_requests_assigned_to_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"assigned_to_name" text,
	"assigned_at" timestamp with time zone,
	"action_taken" text DEFAULT '' NOT NULL,
	"parts_used" text DEFAULT '' NOT NULL,
	"vendor_id" uuid CONSTRAINT "mnt_requests_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE SET NULL,
	"vendor_name" text DEFAULT '' NOT NULL,
	"fixed_at" timestamp with time zone,
	"closed_by_name" text,
	"cancel_reason" text,
	"pm_schedule_id" uuid CONSTRAINT "mnt_requests_pm_schedule_id_mnt_pm_schedules_id_fk" REFERENCES "mnt_pm_schedules"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_requests_kind_check" CHECK ("kind" in ('BREAKDOWN', 'MAINTENANCE', 'PREVENTIVE')),
	CONSTRAINT "mnt_requests_urgency_check" CHECK ("urgency" in ('LOW', 'NORMAL', 'URGENT')),
	CONSTRAINT "mnt_requests_status_check" CHECK ("status" in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "mnt_requests_no_uq" ON "mnt_requests" ("request_no");
CREATE INDEX IF NOT EXISTS "mnt_requests_status_idx" ON "mnt_requests" ("status");
CREATE INDEX IF NOT EXISTS "mnt_requests_equipment_idx" ON "mnt_requests" ("equipment_id");

CREATE TABLE IF NOT EXISTS "mnt_downtime" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL CONSTRAINT "mnt_downtime_equipment_id_mnt_equipment_id_fk" REFERENCES "mnt_equipment"("id") ON DELETE RESTRICT,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"reason" text NOT NULL,
	"request_id" uuid CONSTRAINT "mnt_downtime_request_id_mnt_requests_id_fk" REFERENCES "mnt_requests"("id") ON DELETE SET NULL,
	"created_by" uuid CONSTRAINT "mnt_downtime_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"ended_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_downtime_range_check" CHECK ("ends_at" is null or "ends_at" >= "starts_at")
);
CREATE INDEX IF NOT EXISTS "mnt_downtime_equipment_idx" ON "mnt_downtime" ("equipment_id", "starts_at");

CREATE TABLE IF NOT EXISTS "mnt_amcs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_no" text DEFAULT '' NOT NULL,
	"vendor_id" uuid NOT NULL CONSTRAINT "mnt_amcs_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"frequency" text DEFAULT 'QUARTERLY' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"amount" numeric(14, 2),
	"file_id" uuid CONSTRAINT "mnt_amcs_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"cancel_reason" text,
	"created_by" uuid CONSTRAINT "mnt_amcs_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_amcs_range_check" CHECK ("ends_on" >= "starts_on"),
	CONSTRAINT "mnt_amcs_frequency_check" CHECK ("frequency" in ('MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'ON_CALL')),
	CONSTRAINT "mnt_amcs_status_check" CHECK ("status" in ('ACTIVE', 'CANCELLED'))
);
CREATE INDEX IF NOT EXISTS "mnt_amcs_ends_idx" ON "mnt_amcs" ("ends_on");

CREATE TABLE IF NOT EXISTS "mnt_amc_machines" (
	"amc_id" uuid NOT NULL CONSTRAINT "mnt_amc_machines_amc_id_mnt_amcs_id_fk" REFERENCES "mnt_amcs"("id") ON DELETE CASCADE,
	"equipment_id" uuid NOT NULL CONSTRAINT "mnt_amc_machines_equipment_id_mnt_equipment_id_fk" REFERENCES "mnt_equipment"("id") ON DELETE RESTRICT,
	CONSTRAINT "mnt_amc_machines_amc_id_equipment_id_pk" PRIMARY KEY ("amc_id", "equipment_id")
);
CREATE INDEX IF NOT EXISTS "mnt_amc_machines_equipment_idx" ON "mnt_amc_machines" ("equipment_id");

CREATE TABLE IF NOT EXISTS "mnt_amc_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"amc_id" uuid NOT NULL CONSTRAINT "mnt_amc_visits_amc_id_mnt_amcs_id_fk" REFERENCES "mnt_amcs"("id") ON DELETE RESTRICT,
	"visited_on" date NOT NULL,
	"done" text NOT NULL,
	"report_file_id" uuid CONSTRAINT "mnt_amc_visits_report_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"created_by" uuid CONSTRAINT "mnt_amc_visits_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "mnt_amc_visits_amc_idx" ON "mnt_amc_visits" ("amc_id", "visited_on");

CREATE TABLE IF NOT EXISTS "mnt_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"reason" text,
	"by_user_id" uuid CONSTRAINT "mnt_history_by_user_id_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "mnt_history_entity_idx" ON "mnt_history" ("entity_kind", "entity_id");

COMMIT;
