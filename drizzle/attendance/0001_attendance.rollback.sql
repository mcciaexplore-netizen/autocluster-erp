-- Rolls back 0001_attendance.sql: removes everything Attendance created, and nothing else. No ERP table is touched.
-- WARNING: this deletes ALL attendance data (punches, leave, requests, timesheets, settings). Take a backup first (npm run db:backup).
-- Safe to run more than once. Run it only when the Attendance code is not running (or has been taken off the menu).
-- Also remove the permissions with: DELETE FROM role_permissions WHERE permission IN ('attendance.use', 'attendance.admin');
DROP TABLE IF EXISTS "att_leave_adjustments";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_leave_balances";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_leave_requests";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_time_logs";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_attendance";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_announcements";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_compoff_requests";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_early_departures";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_holidays";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_push_subscriptions";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_regularization_requests";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_settings";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_timesheets";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_user_profiles";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_wfh_requests";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_wishes";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_time_projects";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_leave_types";
--> statement-breakpoint
DROP TABLE IF EXISTS "att_shifts";
--> statement-breakpoint
-- hr_notifications is shared (Recruitment uses it too): it is dropped only when nothing but Attendance's own notices are in it AND
-- Recruitment is not installed (its rec_jobs table is not there).
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM "hr_notifications" WHERE "kind" <> 'attendance') AND to_regclass('public.rec_jobs') IS NULL THEN
		DROP TABLE "hr_notifications";
	ELSE
		-- Recruitment (or another module) still uses it: remove only Attendance's own notices.
		DELETE FROM "hr_notifications" WHERE "kind" = 'attendance';
	END IF;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_accrual_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_check_in_method";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_compoff_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_compoff_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_day_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_employment_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_half_day";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_missed_punch";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_punch_place";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_request_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."att_timesheet_status";
