-- ACDRI ERPOne, Incubation (Module 10): its 22 new tables. Only adds; safe to run twice. Run after 2026-12-training-module.sql.
BEGIN;

CREATE TABLE IF NOT EXISTS "inc_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"entity_name" text DEFAULT '' NOT NULL,
	"billed_here" boolean DEFAULT true NOT NULL,
	"bill_dept_code" text DEFAULT 'INC' NOT NULL,
	"stages" jsonb DEFAULT '["Idea","Prototype","First customers","Growing"]'::jsonb NOT NULL,
	"seats_total" integer,
	"stay_months" integer DEFAULT 18 NOT NULL,
	"fee_paise" bigint,
	"fee_gst_pct" numeric(5, 2),
	"fee_hsn_sac" text DEFAULT '' NOT NULL,
	"jury_criteria" jsonb DEFAULT '["Idea","Team","Market","Readiness"]'::jsonb NOT NULL,
	"feedback_questions" jsonb DEFAULT '["Space and facilities","Mentoring","Services and support","Overall"]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_settings_seats_check" CHECK ("inc_settings"."seats_total" is null or "inc_settings"."seats_total" between 0 and 10000),
	CONSTRAINT "inc_settings_stay_check" CHECK ("inc_settings"."stay_months" between 1 and 120),
	CONSTRAINT "inc_settings_fee_check" CHECK (("inc_settings"."fee_paise" is null or "inc_settings"."fee_paise" > 0) and ("inc_settings"."fee_gst_pct" is null or "inc_settings"."fee_gst_pct" between 0 and 100)),
	CONSTRAINT "inc_settings_one_row" CHECK ("inc_settings"."id" = 1)
);

CREATE TABLE IF NOT EXISTS "inc_counters" (
	"kind" text NOT NULL,
	"fy" text NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "inc_counters_pk" PRIMARY KEY("kind","fy")
);

CREATE TABLE IF NOT EXISTS "inc_profiles" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"founders" text DEFAULT '' NOT NULL,
	"sector" text DEFAULT '' NOT NULL,
	"stage" text DEFAULT '' NOT NULL,
	"startup_no" text DEFAULT '' NOT NULL,
	"about" text DEFAULT '' NOT NULL,
	"seats" integer DEFAULT 0 NOT NULL,
	"joined_on" date NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"left_on" date,
	"left_reason" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_profiles_seats_check" CHECK ("inc_profiles"."seats" between 0 and 10000),
	CONSTRAINT "inc_profiles_status_check" CHECK ("inc_profiles"."status" in ('ACTIVE', 'GRADUATED', 'LEFT')),
	CONSTRAINT "inc_profiles_tenant_id_adm_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "adm_tenants"("id") ON DELETE restrict,
	CONSTRAINT "inc_profiles_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_deposits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	"received_on" date,
	"received_mode" text DEFAULT '' NOT NULL,
	"received_ref" text DEFAULT '' NOT NULL,
	"refunded_on" date,
	"refund_paise" bigint,
	"deduct_paise" bigint,
	"deduct_reason" text DEFAULT '' NOT NULL,
	"refund_mode" text DEFAULT '' NOT NULL,
	"refund_ref" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_deposits_amount_check" CHECK ("inc_deposits"."amount_paise" > 0),
	CONSTRAINT "inc_deposits_refund_check" CHECK ("inc_deposits"."refunded_on" is null or ("inc_deposits"."received_on" is not null and "inc_deposits"."refund_paise" >= 0 and "inc_deposits"."deduct_paise" >= 0 and "inc_deposits"."refund_paise" + "inc_deposits"."deduct_paise" = "inc_deposits"."amount_paise")),
	CONSTRAINT "inc_deposits_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "adm_agreements"("id") ON DELETE restrict,
	CONSTRAINT "inc_deposits_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_extensions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"months" integer NOT NULL,
	"old_ends_on" date NOT NULL,
	"new_ends_on" date NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"flow_request_id" uuid,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "inc_extensions_status_check" CHECK ("inc_extensions"."status" in ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED')),
	CONSTRAINT "inc_extensions_months_check" CHECK ("inc_extensions"."months" between 1 and 60 and "inc_extensions"."new_ends_on" > "inc_extensions"."old_ends_on"),
	CONSTRAINT "inc_extensions_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "adm_agreements"("id") ON DELETE restrict,
	CONSTRAINT "inc_extensions_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "flow_requests"("id") ON DELETE set null,
	CONSTRAINT "inc_extensions_requested_by_app_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"dept_code" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_categories_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code") ON UPDATE cascade
);

CREATE TABLE IF NOT EXISTS "inc_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"category_id" integer NOT NULL,
	"dept_code" text NOT NULL,
	"details" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"outcome" text DEFAULT '' NOT NULL,
	"closed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_requests_status_check" CHECK ("inc_requests"."status" in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
	CONSTRAINT "inc_requests_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict,
	CONSTRAINT "inc_requests_category_id_inc_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "inc_categories"("id") ON DELETE restrict,
	CONSTRAINT "inc_requests_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code") ON UPDATE cascade,
	CONSTRAINT "inc_requests_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_alumni" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"is_running" boolean DEFAULT true NOT NULL,
	"revenue" text DEFAULT '' NOT NULL,
	"employees" integer,
	"story" text DEFAULT '' NOT NULL,
	"as_of" date NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_alumni_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict
);

CREATE TABLE IF NOT EXISTS "inc_applicants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"contact_name" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"founders" text DEFAULT '' NOT NULL,
	"sector" text DEFAULT '' NOT NULL,
	"stage" text DEFAULT '' NOT NULL,
	"about" text DEFAULT '' NOT NULL,
	"asked_on" date NOT NULL,
	"status" text DEFAULT 'ENQUIRY' NOT NULL,
	"close_reason" text DEFAULT '' NOT NULL,
	"tenant_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_applicants_status_check" CHECK ("inc_applicants"."status" in ('ENQUIRY', 'SELECTED', 'REJECTED', 'WITHDRAWN', 'JOINED')),
	CONSTRAINT "inc_applicants_joined_check" CHECK (("inc_applicants"."status" = 'JOINED') = ("inc_applicants"."tenant_id" is not null)),
	CONSTRAINT "inc_applicants_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict,
	CONSTRAINT "inc_applicants_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_discounts" (
	"facility_id" uuid PRIMARY KEY NOT NULL,
	"pct" numeric(5, 2) NOT NULL,
	CONSTRAINT "inc_discounts_pct_check" CHECK ("inc_discounts"."pct" > 0 and "inc_discounts"."pct" <= 100),
	CONSTRAINT "inc_discounts_facility_id_quote_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "quote_facilities"("id") ON DELETE cascade
);

CREATE TABLE IF NOT EXISTS "inc_feedback" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"on_day" date NOT NULL,
	"answers" jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_feedback_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict,
	CONSTRAINT "inc_feedback_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_fees" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"amount_paise" bigint NOT NULL,
	"invoice_doc_id" uuid,
	"received_on" date,
	"received_mode" text DEFAULT '' NOT NULL,
	"received_ref" text DEFAULT '' NOT NULL,
	"refunded_on" date,
	"refund_reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_fees_amount_check" CHECK ("inc_fees"."amount_paise" > 0),
	CONSTRAINT "inc_fees_refund_check" CHECK ("inc_fees"."refunded_on" is null or "inc_fees"."received_on" is not null),
	CONSTRAINT "inc_fees_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict,
	CONSTRAINT "inc_fees_invoice_doc_id_invoice_docs_id_fk" FOREIGN KEY ("invoice_doc_id") REFERENCES "invoice_docs"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_needs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"asked_on" date NOT NULL,
	"closed_on" date,
	"close_note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_needs_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict,
	CONSTRAINT "inc_needs_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_need_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"need_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"file_id" uuid,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_need_notes_need_id_inc_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "inc_needs"("id"),
	CONSTRAINT "inc_need_notes_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "files"("id"),
	CONSTRAINT "inc_need_notes_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_people" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"organisation" text DEFAULT '' NOT NULL,
	"expertise" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_people_kind_check" CHECK ("inc_people"."kind" in ('MENTOR', 'JURY'))
);

CREATE TABLE IF NOT EXISTS "inc_mentor_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"person_id" integer NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_mentor_links_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict,
	CONSTRAINT "inc_mentor_links_person_id_inc_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "inc_people"("id")
);

CREATE TABLE IF NOT EXISTS "inc_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"on_day" date NOT NULL,
	"at_time" text DEFAULT '' NOT NULL,
	"venue" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'PLANNED' NOT NULL,
	"cancel_reason" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_rounds_status_check" CHECK ("inc_rounds"."status" in ('PLANNED', 'HELD', 'CANCELLED')),
	CONSTRAINT "inc_rounds_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_round_applicants" (
	"round_id" uuid NOT NULL,
	"applicant_id" uuid NOT NULL,
	"result" text,
	"marks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "inc_round_applicants_pk" PRIMARY KEY("round_id","applicant_id"),
	CONSTRAINT "inc_round_applicants_result_check" CHECK ("inc_round_applicants"."result" is null or "inc_round_applicants"."result" in ('SELECTED', 'REJECTED', 'AGAIN')),
	CONSTRAINT "inc_round_applicants_round_id_inc_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "inc_rounds"("id"),
	CONSTRAINT "inc_round_applicants_applicant_id_inc_applicants_id_fk" FOREIGN KEY ("applicant_id") REFERENCES "inc_applicants"("id"),
	CONSTRAINT "inc_round_applicants_decided_by_app_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_round_jury" (
	"round_id" uuid NOT NULL,
	"person_id" integer NOT NULL,
	"present" boolean DEFAULT true NOT NULL,
	CONSTRAINT "inc_round_jury_pk" PRIMARY KEY("round_id","person_id"),
	CONSTRAINT "inc_round_jury_round_id_inc_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "inc_rounds"("id"),
	CONSTRAINT "inc_round_jury_person_id_inc_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "inc_people"("id")
);

CREATE TABLE IF NOT EXISTS "inc_session_asks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"wanted_on" date,
	"status" text DEFAULT 'ASKED' NOT NULL,
	"answer" text DEFAULT '' NOT NULL,
	"programme_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	CONSTRAINT "inc_session_asks_status_check" CHECK ("inc_session_asks"."status" in ('ASKED', 'MADE', 'DECLINED', 'WITHDRAWN') and ("inc_session_asks"."status" = 'MADE') = ("inc_session_asks"."programme_id" is not null)),
	CONSTRAINT "inc_session_asks_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id"),
	CONSTRAINT "inc_session_asks_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "inc_usages" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"used_on" date NOT NULL,
	"facility_id" uuid,
	"service" text NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"rate_paise" bigint NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"amount_paise" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"removed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inc_usages_amount_check" CHECK ("inc_usages"."qty" > 0 and "inc_usages"."rate_paise" >= 0 and "inc_usages"."amount_paise" >= 0 and "inc_usages"."discount_pct" between 0 and 100),
	CONSTRAINT "inc_usages_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "inc_profiles"("tenant_id") ON DELETE restrict,
	CONSTRAINT "inc_usages_facility_id_quote_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "quote_facilities"("id") ON DELETE set null,
	CONSTRAINT "inc_usages_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE UNIQUE INDEX IF NOT EXISTS "inc_categories_name_uq" ON "inc_categories" USING btree ("name");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_deposits_agreement_uq" ON "inc_deposits" USING btree ("agreement_id");
CREATE INDEX IF NOT EXISTS "inc_extensions_agreement_idx" ON "inc_extensions" USING btree ("agreement_id");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_extensions_waiting_uq" ON "inc_extensions" USING btree ("agreement_id") WHERE "inc_extensions"."status" = 'WAITING';
CREATE INDEX IF NOT EXISTS "inc_history_entity_idx" ON "inc_history" USING btree ("entity_id");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_requests_number_uq" ON "inc_requests" USING btree ("number");
CREATE INDEX IF NOT EXISTS "inc_requests_tenant_idx" ON "inc_requests" USING btree ("tenant_id");
CREATE INDEX IF NOT EXISTS "inc_requests_dept_idx" ON "inc_requests" USING btree ("dept_code","status");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_applicants_tenant_uq" ON "inc_applicants" USING btree ("tenant_id");
CREATE INDEX IF NOT EXISTS "inc_feedback_tenant_idx" ON "inc_feedback" USING btree ("tenant_id");
CREATE INDEX IF NOT EXISTS "inc_mentor_links_tenant_idx" ON "inc_mentor_links" USING btree ("tenant_id");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_mentor_links_now_uq" ON "inc_mentor_links" USING btree ("tenant_id","person_id") WHERE "inc_mentor_links"."to_day" is null;
CREATE INDEX IF NOT EXISTS "inc_need_notes_need_idx" ON "inc_need_notes" USING btree ("need_id");
CREATE INDEX IF NOT EXISTS "inc_need_notes_file_idx" ON "inc_need_notes" USING btree ("file_id");
CREATE INDEX IF NOT EXISTS "inc_needs_tenant_idx" ON "inc_needs" USING btree ("tenant_id");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_people_name_uq" ON "inc_people" USING btree ("kind",lower("name"));
CREATE INDEX IF NOT EXISTS "inc_round_applicants_applicant_idx" ON "inc_round_applicants" USING btree ("applicant_id");
CREATE INDEX IF NOT EXISTS "inc_rounds_day_idx" ON "inc_rounds" USING btree ("on_day");
CREATE INDEX IF NOT EXISTS "inc_usages_tenant_idx" ON "inc_usages" USING btree ("tenant_id");

COMMIT;
