-- Attendance (Dec 2026, Vedshri's module from the MCCIA App Hub): check in and out from the phone, leave, work from home,
-- regularization, comp-off, time sheets and HR's screens. Replaces scripts/vercel-hr-setup.mts (which wrote to the database during
-- every Vercel production build): this file is run by hand, once, before the version that has Attendance starts.
-- Additive only and safe to run twice. In one transaction:
--   0. New modules arrive switched OFF where they are new (the AWS rule in WHERE-THINGS-ARE.md): on a database that has no Attendance
--      tables yet (AWS), Attendance is added to Settings > Modules' "off" list; only an ERP Admin switches it on there. A database that already
--      has them (the Vercel demo and Preview, where Attendance was tried) is left as it is.
--   1. The tables: 19 att_* tables, 11 att_* enum types, hr_notifications, indexes, and the seeds the module needs (the default shift,
--      four leave types, an empty settings row), all IF NOT EXISTS / ON CONFLICT DO NOTHING (from drizzle/attendance/0001_attendance.sql).
--   2. The permissions for the default roles: everyone "attendance.use"; Admin and HR also "attendance.admin" (from
--      drizzle/attendance/0002_attendance_permissions.sql, with main's newer roles added). A renamed or new role is not touched.
--   3. The office location (the check-in geofence): the Auto Cluster campus, Chinchwad (18.638663, 73.801557, 300 m), ONLY while no office
--      is set (lat and lng 0 or missing). An office HR chose in Attendance > Settings is never overwritten (lib/attendance/office-seed.ts).
-- No people are imported and nothing else is seeded: ACDRI's staff are added with HR Studio's People import after the install.
BEGIN;

-- 0. Switched off where new.
DO $$ BEGIN
  IF to_regclass('public.att_attendance') IS NULL THEN
    UPDATE settings SET disabled_modules = array_append(disabled_modules, 'attendance')
    WHERE id = 1 AND NOT ('attendance' = ANY (disabled_modules));
  END IF;
END $$;

-- 1. The tables (drizzle/attendance/0001_attendance.sql).
-- Attendance (check-in/out, leave, WFH, regularization, comp-off, time tracking, feeds), ported from the MCCIA App Hub.
-- The FINAL state of the App Hub's five attendance migrations (0044, 0045, 0046, 0050, 0052) as one file, plus the two ERP1 additions
-- (att_user_profiles.reporting_manager_id and .designation, and the shared hr_notifications table).
-- Written by hand (same as drizzle/events/0001_events.sql and drizzle/payadv/0001_payment_desk.sql). ADDITIVE and safe to run more than once:
-- it only creates things that are missing, and never alters or drops an existing ERP table.
-- People are stored as bare uuid columns that hold app_users.id (no foreign keys, as in the original: history must outlive a person's record).
-- 19 att_* tables, 11 att_* enum types, hr_notifications, the indexes (including the partial unique ones that keep the rules true when two
-- requests race) and the seeds (the default shift, the four leave types, the settings row, all with the original's fixed ids).
-- Roll back with 0001_attendance.rollback.sql. Grant the permissions to existing roles with 0002_attendance_permissions.sql.

-- ---------------------------------------------------------------- enum types (Postgres has no CREATE TYPE IF NOT EXISTS)
DO $$ BEGIN CREATE TYPE "public"."att_accrual_type" AS ENUM('full_year', 'monthly'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_check_in_method" AS ENUM('gps', 'ip', 'manual', 'wfh'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_compoff_status" AS ENUM('pending', 'approved', 'rejected', 'used', 'expired', 'cancelled'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_compoff_type" AS ENUM('full', 'half'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_day_status" AS ENUM('present', 'absent', 'half_day', 'holiday', 'weekly_off', 'leave', 'wfh'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_employment_type" AS ENUM('intern', 'consultant', 'staff'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_half_day" AS ENUM('none', 'first', 'second'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_missed_punch" AS ENUM('checkin', 'checkout', 'both'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_punch_place" AS ENUM('in_office', 'remote'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_request_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "public"."att_timesheet_status" AS ENUM('draft', 'submitted', 'approved', 'rejected'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------- tables with no dependencies
CREATE TABLE IF NOT EXISTS "att_announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_by" uuid NOT NULL,
	"title" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"is_optional" boolean DEFAULT false NOT NULL,
	"year" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"grace_minutes" integer DEFAULT 45 NOT NULL,
	"full_day_hours" numeric(6, 2) DEFAULT 7.5 NOT NULL,
	"half_day_hours" numeric(6, 2) DEFAULT 4 NOT NULL,
	"first_half_end" time DEFAULT '14:00' NOT NULL,
	"second_half_start" time DEFAULT '14:00' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_time_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_leave_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT 'blue' NOT NULL,
	"days_per_year" numeric(6, 2) DEFAULT 21 NOT NULL,
	"accrual_type" "att_accrual_type" DEFAULT 'full_year' NOT NULL,
	"carry_forward_cap" numeric(6, 2) DEFAULT 0 NOT NULL,
	"max_consecutive_days" integer,
	"notice_period_days" integer DEFAULT 0 NOT NULL,
	"allow_half_day" boolean DEFAULT false NOT NULL,
	"half_day_first" boolean DEFAULT true NOT NULL,
	"half_day_second" boolean DEFAULT true NOT NULL,
	"requires_document_after_days" integer,
	"requires_reason" boolean DEFAULT false NOT NULL,
	"available_to" text DEFAULT 'all' NOT NULL,
	"count_weekends" boolean DEFAULT false NOT NULL,
	"is_compoff" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_wishes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"event_date" date NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text DEFAULT '' NOT NULL,
	"auth" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- ---------------------------------------------------------------- tables that depend on the above
CREATE TABLE IF NOT EXISTS "att_user_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"shift_id" uuid,
	"employment_type" "att_employment_type" DEFAULT 'staff' NOT NULL,
	"date_of_joining" date,
	"date_of_birth" date,
	"reporting_manager_id" uuid,
	"designation" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "att_user_profiles_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "att_user_profiles_shift_id_att_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."att_shifts"("id") ON DELETE set null ON UPDATE no action
);
CREATE TABLE IF NOT EXISTS "att_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"shift_id" uuid,
	"check_in_time" timestamp with time zone,
	"check_out_time" timestamp with time zone,
	"check_in_method" "att_check_in_method",
	"check_out_method" "att_check_in_method",
	"check_in_lat" double precision,
	"check_in_lng" double precision,
	"check_in_ip" text,
	"check_in_accuracy_m" double precision,
	"check_in_place" "att_punch_place",
	"check_in_distance_m" integer,
	"check_in_area" text,
	"check_out_lat" double precision,
	"check_out_lng" double precision,
	"check_out_ip" text,
	"check_out_accuracy_m" double precision,
	"check_out_place" "att_punch_place",
	"check_out_distance_m" integer,
	"check_out_area" text,
	"is_late" boolean DEFAULT false NOT NULL,
	"is_early_out" boolean DEFAULT false NOT NULL,
	"is_wfh" boolean DEFAULT false NOT NULL,
	"is_extra_work" boolean DEFAULT false NOT NULL,
	"hours_worked" numeric(6, 2),
	"deficit_hours" numeric(6, 2),
	"excess_hours" numeric(6, 2),
	"regularization_id" uuid,
	"status" "att_day_status" DEFAULT 'present' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_compoff_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"worked_date" date NOT NULL,
	"compoff_type" "att_compoff_type" DEFAULT 'full' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"expiry_date" date,
	"status" "att_compoff_status" DEFAULT 'pending' NOT NULL,
	"approver_id" uuid,
	"decided_by" uuid,
	"approved_at" timestamp with time zone,
	"approver_remark" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_early_departures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"reason" text NOT NULL,
	"status" "att_request_status" DEFAULT 'pending' NOT NULL,
	"approver_id" uuid,
	"decided_by" uuid,
	"approved_at" timestamp with time zone,
	"approver_remark" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_leave_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"days" numeric(6, 2) NOT NULL,
	"remark" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "att_leave_adjustments_leave_type_id_att_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."att_leave_types"("id") ON DELETE cascade ON UPDATE no action
);
CREATE TABLE IF NOT EXISTS "att_leave_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"entitled" numeric(6, 2) DEFAULT 0 NOT NULL,
	"carried" numeric(6, 2) DEFAULT 0 NOT NULL,
	"adjusted" numeric(6, 2) DEFAULT 0 NOT NULL,
	"booked" numeric(6, 2) DEFAULT 0 NOT NULL,
	"pending" numeric(6, 2) DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "att_leave_balances_leave_type_id_att_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."att_leave_types"("id") ON DELETE cascade ON UPDATE no action
);
CREATE TABLE IF NOT EXISTS "att_leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"half_day" "att_half_day" DEFAULT 'none' NOT NULL,
	"days_count" numeric(6, 2) NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"attachment_url" text,
	"attachment_name" text,
	"status" "att_request_status" DEFAULT 'pending' NOT NULL,
	"approver_id" uuid,
	"decided_by" uuid,
	"approved_at" timestamp with time zone,
	"approver_remark" text,
	"cc_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "att_leave_requests_leave_type_id_att_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."att_leave_types"("id") ON DELETE restrict ON UPDATE no action
);
CREATE TABLE IF NOT EXISTS "att_regularization_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"missed" "att_missed_punch" NOT NULL,
	"requested_checkin" time,
	"requested_checkout" time,
	"reason" text NOT NULL,
	"status" "att_request_status" DEFAULT 'pending' NOT NULL,
	"approver_id" uuid,
	"decided_by" uuid,
	"approved_at" timestamp with time zone,
	"approver_remark" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_future" boolean DEFAULT false NOT NULL,
	"planned_date" date,
	"planned_checkin" time,
	"planned_checkout" time
);
CREATE TABLE IF NOT EXISTS "att_time_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"date" date NOT NULL,
	"hours" numeric(6, 2) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"week_start_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "att_time_logs_project_id_att_time_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."att_time_projects"("id") ON DELETE restrict ON UPDATE no action
);
CREATE TABLE IF NOT EXISTS "att_timesheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"week_start_date" date NOT NULL,
	"status" "att_timesheet_status" DEFAULT 'draft' NOT NULL,
	"total_hours" numeric(6, 2) DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone,
	"approver_id" uuid,
	"decided_by" uuid,
	"approved_at" timestamp with time zone,
	"approver_remark" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "att_wfh_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"reason" text NOT NULL,
	"plan_note" text DEFAULT '' NOT NULL,
	"status" "att_request_status" DEFAULT 'pending' NOT NULL,
	"approver_id" uuid,
	"decided_by" uuid,
	"approved_at" timestamp with time zone,
	"approver_remark" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- ---------------------------------------------------------------- shared notifications (ERP1 addition; Recruitment will share it)
CREATE TABLE IF NOT EXISTS "hr_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"dedupe_key" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- ---------------------------------------------------------------- columns added after the first App Hub migration (no-ops on a fresh run)
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_in_accuracy_m" double precision;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_in_place" "att_punch_place";
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_in_distance_m" integer;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_in_area" text;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_out_lat" double precision;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_out_lng" double precision;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_out_ip" text;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_out_accuracy_m" double precision;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_out_place" "att_punch_place";
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_out_distance_m" integer;
ALTER TABLE "att_attendance" ADD COLUMN IF NOT EXISTS "check_out_area" text;
ALTER TABLE "att_regularization_requests" ADD COLUMN IF NOT EXISTS "is_future" boolean DEFAULT false NOT NULL;
ALTER TABLE "att_regularization_requests" ADD COLUMN IF NOT EXISTS "planned_date" date;
ALTER TABLE "att_regularization_requests" ADD COLUMN IF NOT EXISTS "planned_checkin" time;
ALTER TABLE "att_regularization_requests" ADD COLUMN IF NOT EXISTS "planned_checkout" time;
ALTER TABLE "att_user_profiles" ADD COLUMN IF NOT EXISTS "reporting_manager_id" uuid;
ALTER TABLE "att_user_profiles" ADD COLUMN IF NOT EXISTS "designation" text;

-- ---------------------------------------------------------------- indexes
CREATE UNIQUE INDEX IF NOT EXISTS "att_attendance_user_date_uq" ON "att_attendance" USING btree ("user_id","date");
CREATE INDEX IF NOT EXISTS "att_attendance_date_idx" ON "att_attendance" USING btree ("date");
CREATE UNIQUE INDEX IF NOT EXISTS "att_compoff_live_uq" ON "att_compoff_requests" USING btree ("user_id","worked_date") WHERE status in ('pending', 'approved', 'used');
CREATE INDEX IF NOT EXISTS "att_compoff_status_idx" ON "att_compoff_requests" USING btree ("status","approver_id");
CREATE UNIQUE INDEX IF NOT EXISTS "att_early_live_uq" ON "att_early_departures" USING btree ("user_id","date") WHERE status in ('pending', 'approved');
CREATE INDEX IF NOT EXISTS "att_early_status_idx" ON "att_early_departures" USING btree ("status","approver_id");
CREATE UNIQUE INDEX IF NOT EXISTS "att_holidays_date_uq" ON "att_holidays" USING btree ("date");
CREATE INDEX IF NOT EXISTS "att_holidays_year_idx" ON "att_holidays" USING btree ("year");
CREATE INDEX IF NOT EXISTS "att_leave_adjustments_user_idx" ON "att_leave_adjustments" USING btree ("user_id","year");
CREATE UNIQUE INDEX IF NOT EXISTS "att_leave_balances_uq" ON "att_leave_balances" USING btree ("user_id","leave_type_id","year");
CREATE INDEX IF NOT EXISTS "att_leave_requests_user_idx" ON "att_leave_requests" USING btree ("user_id","start_date");
CREATE INDEX IF NOT EXISTS "att_leave_requests_status_idx" ON "att_leave_requests" USING btree ("status","approver_id");
CREATE INDEX IF NOT EXISTS "att_leave_requests_dates_idx" ON "att_leave_requests" USING btree ("start_date","end_date");
CREATE UNIQUE INDEX IF NOT EXISTS "att_push_endpoint_uq" ON "att_push_subscriptions" USING btree ("endpoint");
CREATE INDEX IF NOT EXISTS "att_push_user_idx" ON "att_push_subscriptions" USING btree ("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "att_regularization_live_uq" ON "att_regularization_requests" USING btree ("user_id","date","is_future") WHERE status in ('pending', 'approved');
CREATE INDEX IF NOT EXISTS "att_regularization_status_idx" ON "att_regularization_requests" USING btree ("status","approver_id");
CREATE INDEX IF NOT EXISTS "att_time_logs_user_week_idx" ON "att_time_logs" USING btree ("user_id","week_start_date");
CREATE INDEX IF NOT EXISTS "att_time_logs_project_idx" ON "att_time_logs" USING btree ("project_id","date");
CREATE UNIQUE INDEX IF NOT EXISTS "att_timesheets_user_week_uq" ON "att_timesheets" USING btree ("user_id","week_start_date");
CREATE INDEX IF NOT EXISTS "att_timesheets_status_idx" ON "att_timesheets" USING btree ("status","approver_id");
CREATE UNIQUE INDEX IF NOT EXISTS "att_wfh_live_uq" ON "att_wfh_requests" USING btree ("user_id","date") WHERE status in ('pending', 'approved');
CREATE INDEX IF NOT EXISTS "att_wfh_status_idx" ON "att_wfh_requests" USING btree ("status","approver_id");
CREATE INDEX IF NOT EXISTS "att_wfh_date_idx" ON "att_wfh_requests" USING btree ("date");
CREATE UNIQUE INDEX IF NOT EXISTS "att_wishes_once_uq" ON "att_wishes" USING btree ("from_user_id","to_user_id","event_type","event_date");
CREATE INDEX IF NOT EXISTS "att_wishes_to_idx" ON "att_wishes" USING btree ("to_user_id","event_date");
CREATE UNIQUE INDEX IF NOT EXISTS "hr_notifications_user_dedupe_uq" ON "hr_notifications" USING btree ("user_id","dedupe_key");
CREATE INDEX IF NOT EXISTS "hr_notifications_user_idx" ON "hr_notifications" USING btree ("user_id","created_at");

-- ---------------------------------------------------------------- seeds (the original's fixed ids; never overwrite what HR changed)
INSERT INTO "att_shifts" ("id", "name", "start_time", "end_time", "grace_minutes", "full_day_hours", "half_day_hours", "first_half_end", "second_half_start", "is_default") VALUES
	('a7700000-0000-4000-8000-000000000001', 'General', '10:00', '17:30', 45, 7.5, 4, '14:00', '14:00', true)
ON CONFLICT ("id") DO NOTHING;
INSERT INTO "att_leave_types" ("id", "name", "color", "days_per_year", "accrual_type", "carry_forward_cap", "notice_period_days", "allow_half_day", "half_day_first", "half_day_second", "requires_document_after_days", "requires_reason", "available_to", "count_weekends", "is_compoff", "sort_order") VALUES
	('a7700000-0000-4000-8000-000000000011', 'Casual Leave', 'blue', 12, 'full_year', 0, 1, true, true, true, NULL, false, 'all', false, false, 1),
	('a7700000-0000-4000-8000-000000000012', 'Sick Leave', 'red', 8, 'full_year', 0, 0, false, true, true, 3, true, 'all', false, false, 2),
	('a7700000-0000-4000-8000-000000000013', 'Privileged Leave', 'green', 15, 'full_year', 10, 7, false, true, true, NULL, true, 'all', false, false, 3),
	('a7700000-0000-4000-8000-000000000014', 'Comp-off', 'orange', 0, 'full_year', 0, 0, true, true, true, NULL, false, 'all', false, true, 4)
ON CONFLICT ("id") DO NOTHING;
INSERT INTO "att_settings" ("key", "value") VALUES ('config', '{}'::jsonb) ON CONFLICT ("key") DO NOTHING;

-- 2. The permissions for the default roles.
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, g.permission
FROM roles r
JOIN (VALUES
  ('Admin', 'attendance.use'), ('Admin', 'attendance.admin'),
  ('HR', 'attendance.use'), ('HR', 'attendance.admin'),
  ('Manager', 'attendance.use'), ('Sales', 'attendance.use'), ('Accounts', 'attendance.use'), ('Planner', 'attendance.use'),
  ('Operator', 'attendance.use'), ('Store', 'attendance.use'), ('Viewer', 'attendance.use'),
  ('Marketing', 'attendance.use'), ('HOD', 'attendance.use'), ('Venue manager', 'attendance.use'), ('Training coordinator', 'attendance.use')
) AS g(role_name, permission) ON g.role_name = r.name
ON CONFLICT DO NOTHING;

-- 3. The office location, only while none is set.
INSERT INTO att_settings (key, value) VALUES ('config', '{}'::jsonb) ON CONFLICT (key) DO NOTHING;
UPDATE att_settings
SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{office}', '{"name": "Auto Cluster Development & Research Institute, Chinchwad", "lat": 18.638663, "lng": 73.801557, "radiusM": 300}'::jsonb, true),
    updated_at = now()
WHERE key = 'config'
  AND coalesce(CASE WHEN value #>> '{office,lat}' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (value #>> '{office,lat}')::numeric END, 0) = 0
  AND coalesce(CASE WHEN value #>> '{office,lng}' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (value #>> '{office,lng}')::numeric END, 0) = 0;

COMMIT;
