-- ACDRI ERPOne, Skill Development (Module 10): its new tables. Only adds; safe to run twice.
BEGIN;

CREATE TABLE IF NOT EXISTS "trn_committee" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "trn_counters" (
	"kind" text NOT NULL,
	"fy" text NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "trn_counters_pk" PRIMARY KEY("kind","fy")
);

CREATE TABLE IF NOT EXISTS "trn_faculty" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"organisation" text DEFAULT '' NOT NULL,
	"qualification" text DEFAULT '' NOT NULL,
	"topics" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_faculty_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_programmes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"kind" text DEFAULT 'TRAINING' NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"timing" text DEFAULT '' NOT NULL,
	"venue" text NOT NULL,
	"seats" integer NOT NULL,
	"pay_method" text DEFAULT 'PERSON' NOT NULL,
	"fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"receipt_only" boolean DEFAULT false NOT NULL,
	"gst_applies" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"flow_request_id" uuid,
	"cancel_reason" text,
	"company_id" uuid,
	"invoice_doc_id" uuid,
	"receipt_no" text,
	"received_from" text,
	"received_on" date,
	"received_amount" numeric(12, 2),
	"received_mode" text,
	"received_ref" text,
	"feedback_told_at" timestamp with time zone,
	"venue_booking_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_programmes_pay_check" CHECK ("trn_programmes"."pay_method" in ('PERSON','LUMP')),
	CONSTRAINT "trn_programmes_kind_check" CHECK ("trn_programmes"."kind" in ('TRAINING','VISIT','AWARENESS')),
	CONSTRAINT "trn_programmes_status_check" CHECK ("trn_programmes"."status" in ('DRAFT','WAITING','OPEN','CANCELLED')),
	CONSTRAINT "trn_programmes_days_check" CHECK ("trn_programmes"."ends_on" >= "trn_programmes"."starts_on"),
	CONSTRAINT "trn_programmes_seats_check" CHECK ("trn_programmes"."seats" between 1 and 10000),
	CONSTRAINT "trn_programmes_fee_check" CHECK ("trn_programmes"."fee" >= 0),
	CONSTRAINT "trn_programmes_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "flow_requests"("id") ON DELETE set null,
	CONSTRAINT "trn_programmes_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id"),
	CONSTRAINT "trn_programmes_invoice_doc_id_invoice_docs_id_fk" FOREIGN KEY ("invoice_doc_id") REFERENCES "invoice_docs"("id") ON DELETE set null,
	CONSTRAINT "trn_programmes_venue_booking_id_venue_bookings_id_fk" FOREIGN KEY ("venue_booking_id") REFERENCES "venue_bookings"("id") ON DELETE set null,
	CONSTRAINT "trn_programmes_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_programme_files" (
	"id" serial PRIMARY KEY NOT NULL,
	"programme_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "trn_programme_files_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id"),
	CONSTRAINT "trn_programme_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "files"("id"),
	CONSTRAINT "trn_programme_files_added_by_app_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE INDEX IF NOT EXISTS "trn_programme_files_programme_idx" ON "trn_programme_files" USING btree ("programme_id");
CREATE INDEX IF NOT EXISTS "trn_programme_files_file_idx" ON "trn_programme_files" USING btree ("file_id");

-- A hall held by a department for its own programme: no price, no emails.
ALTER TABLE "venue_bookings" ADD COLUMN IF NOT EXISTS "internal" boolean DEFAULT false NOT NULL;

CREATE TABLE IF NOT EXISTS "trn_programme_faculty" (
	"programme_id" uuid NOT NULL,
	"faculty_id" uuid NOT NULL,
	CONSTRAINT "trn_programme_faculty_pk" PRIMARY KEY("programme_id","faculty_id"),
	CONSTRAINT "trn_programme_faculty_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id") ON DELETE cascade,
	CONSTRAINT "trn_programme_faculty_faculty_id_trn_faculty_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "trn_faculty"("id")
);

CREATE TABLE IF NOT EXISTS "trn_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"programme_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"organisation" text DEFAULT '' NOT NULL,
	"designation" text DEFAULT '' NOT NULL,
	"fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'REGISTERED' NOT NULL,
	"cancel_reason" text,
	"company_id" uuid,
	"invoice_doc_id" uuid,
	"receipt_no" text,
	"received_on" date,
	"received_amount" numeric(12, 2),
	"received_mode" text,
	"received_ref" text,
	"certificate_no" text,
	"certificate_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_registrations_status_check" CHECK ("trn_registrations"."status" in ('REGISTERED','CANCELLED')),
	CONSTRAINT "trn_registrations_fee_check" CHECK ("trn_registrations"."fee" >= 0),
	CONSTRAINT "trn_registrations_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id"),
	CONSTRAINT "trn_registrations_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id"),
	CONSTRAINT "trn_registrations_invoice_doc_id_invoice_docs_id_fk" FOREIGN KEY ("invoice_doc_id") REFERENCES "invoice_docs"("id") ON DELETE set null,
	CONSTRAINT "trn_registrations_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_attendance" (
	"registration_id" uuid NOT NULL,
	"day" date NOT NULL,
	"present" boolean NOT NULL,
	"marked_by" uuid,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_attendance_pk" PRIMARY KEY("registration_id","day"),
	CONSTRAINT "trn_attendance_registration_id_trn_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "trn_registrations"("id"),
	CONSTRAINT "trn_attendance_marked_by_app_users_id_fk" FOREIGN KEY ("marked_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_feedback" (
	"registration_id" uuid PRIMARY KEY NOT NULL,
	"answers" jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_feedback_registration_id_trn_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "trn_registrations"("id"),
	CONSTRAINT "trn_feedback_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"questions" jsonb DEFAULT '["Content","Trainer","Facilities and arrangements","Overall usefulness"]'::jsonb NOT NULL,
	"trainer_questions" jsonb DEFAULT '["Interest of the participants","Facilities and arrangements","Support during the programme","Overall"]'::jsonb NOT NULL,
	"late_days" integer DEFAULT 7 NOT NULL,
	"sac_code" text DEFAULT '999293' NOT NULL,
	"gst_pct" numeric(5, 2) DEFAULT '18' NOT NULL,
	"min_attendance_pct" integer DEFAULT 0 NOT NULL,
	"certificate_title" text DEFAULT 'Certificate of Participation' NOT NULL,
	"certificate_text" text DEFAULT 'This is to certify that {name} attended the programme {programme}, held {dates}.' NOT NULL,
	"signatory_name" text DEFAULT '' NOT NULL,
	"signatory_title" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_settings_one_row" CHECK ("trn_settings"."id" = 1),
	CONSTRAINT "trn_settings_gst_check" CHECK ("trn_settings"."gst_pct" between 0 and 100),
	CONSTRAINT "trn_settings_late_check" CHECK ("trn_settings"."late_days" between 0 and 365),
	CONSTRAINT "trn_settings_attendance_check" CHECK ("trn_settings"."min_attendance_pct" between 0 and 100)
);

CREATE TABLE IF NOT EXISTS "trn_catalogue" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'TRAINING' NOT NULL,
	"fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"pay_method" text DEFAULT 'PERSON' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_catalogue_kind_check" CHECK ("trn_catalogue"."kind" in ('TRAINING','VISIT','AWARENESS')),
	CONSTRAINT "trn_catalogue_pay_check" CHECK ("trn_catalogue"."pay_method" in ('PERSON','LUMP')),
	CONSTRAINT "trn_catalogue_fee_check" CHECK ("trn_catalogue"."fee" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "trn_catalogue_title_uq" ON "trn_catalogue" USING btree (lower("title"));

CREATE TABLE IF NOT EXISTS "trn_money_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"programme_id" uuid NOT NULL,
	"side" text NOT NULL,
	"label" text NOT NULL,
	"planned" numeric(12, 2),
	"actual" numeric(12, 2),
	"note" text DEFAULT '' NOT NULL,
	"removed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_money_lines_side_check" CHECK ("trn_money_lines"."side" in ('INCOME','EXPENSE')),
	CONSTRAINT "trn_money_lines_amount_check" CHECK (coalesce("trn_money_lines"."planned", 0) >= 0 and coalesce("trn_money_lines"."actual", 0) >= 0),
	CONSTRAINT "trn_money_lines_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id"),
	CONSTRAINT "trn_money_lines_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_faculty_feedback" (
	"programme_id" uuid NOT NULL,
	"faculty_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_faculty_feedback_pk" PRIMARY KEY("programme_id","faculty_id"),
	CONSTRAINT "trn_faculty_feedback_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id"),
	CONSTRAINT "trn_faculty_feedback_faculty_id_trn_faculty_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "trn_faculty"("id"),
	CONSTRAINT "trn_faculty_feedback_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_faculty_evaluations" (
	"programme_id" uuid NOT NULL,
	"faculty_id" uuid NOT NULL,
	"score" smallint NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_faculty_evaluations_pk" PRIMARY KEY("programme_id","faculty_id"),
	CONSTRAINT "trn_faculty_evaluations_score_check" CHECK ("trn_faculty_evaluations"."score" between 1 and 5),
	CONSTRAINT "trn_faculty_evaluations_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id"),
	CONSTRAINT "trn_faculty_evaluations_faculty_id_trn_faculty_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "trn_faculty"("id"),
	CONSTRAINT "trn_faculty_evaluations_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE TABLE IF NOT EXISTS "trn_late_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"programme_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text DEFAULT '' NOT NULL,
	"open_until" date,
	CONSTRAINT "trn_late_requests_status_check" CHECK ("trn_late_requests"."status" in ('WAITING','APPROVED','REFUSED')),
	CONSTRAINT "trn_late_requests_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "trn_programmes"("id"),
	CONSTRAINT "trn_late_requests_requested_by_app_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "app_users"("id") ON DELETE set null,
	CONSTRAINT "trn_late_requests_decided_by_app_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "app_users"("id") ON DELETE set null
);

CREATE INDEX IF NOT EXISTS "trn_money_lines_programme_idx" ON "trn_money_lines" USING btree ("programme_id");
CREATE INDEX IF NOT EXISTS "trn_late_requests_programme_idx" ON "trn_late_requests" USING btree ("programme_id");
CREATE UNIQUE INDEX IF NOT EXISTS "trn_programmes_receipt_uq" ON "trn_programmes" USING btree ("receipt_no");
CREATE INDEX IF NOT EXISTS "trn_history_entity_idx" ON "trn_history" USING btree ("entity_kind","entity_id");
CREATE UNIQUE INDEX IF NOT EXISTS "trn_programmes_number_uq" ON "trn_programmes" USING btree ("number");
CREATE INDEX IF NOT EXISTS "trn_programmes_starts_idx" ON "trn_programmes" USING btree ("starts_on");
CREATE INDEX IF NOT EXISTS "trn_registrations_programme_idx" ON "trn_registrations" USING btree ("programme_id");
CREATE INDEX IF NOT EXISTS "trn_registrations_invoice_idx" ON "trn_registrations" USING btree ("invoice_doc_id");
CREATE UNIQUE INDEX IF NOT EXISTS "trn_registrations_receipt_uq" ON "trn_registrations" USING btree ("receipt_no");
CREATE UNIQUE INDEX IF NOT EXISTS "trn_registrations_certificate_uq" ON "trn_registrations" USING btree ("certificate_no");

COMMIT;
