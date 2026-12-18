-- Rolls back 0001_recruitment.sql: removes everything Recruitment created, and nothing else. No ERP table is touched.
-- WARNING: this deletes ALL recruitment data (jobs, forms, candidates, interviews, offers, department managers, settings). Take a backup
-- first (npm run db:backup). The candidates' resumes and the offer letters are files in the private Blob store (<env>/recruitment/...); they
-- are not removed by SQL.
-- Safe to run more than once. Run it only when the Recruitment code is not running (or has been taken off the menu).
-- Also remove the permissions with: DELETE FROM role_permissions WHERE permission IN ('recruitment.use', 'recruitment.admin');
DROP TABLE IF EXISTS "rec_activity";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_interviews";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_offers";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_candidates";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_forms";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_jobs";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_dept_admins";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_departments";
--> statement-breakpoint
DROP TABLE IF EXISTS "rec_settings";
--> statement-breakpoint
-- hr_notifications is shared with Attendance: it is dropped only when nothing but Recruitment's own notices are in it AND Attendance is not
-- installed (its att_shifts table is not there).
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM "hr_notifications" WHERE "kind" <> 'recruitment') AND to_regclass('public.att_shifts') IS NULL THEN
		DROP TABLE "hr_notifications";
	ELSE
		-- Attendance (or another module) still uses it: remove only Recruitment's own notices.
		DELETE FROM "hr_notifications" WHERE "kind" = 'recruitment';
	END IF;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."rec_candidate_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."rec_interview_outcome";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."rec_interview_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."rec_job_status";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."rec_job_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."rec_meeting_type";
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."rec_offer_status";
