-- ACDRI ERPOne, Incubation (Module 10): its eight new tables. Only adds; safe to run twice.
BEGIN;

CREATE TABLE IF NOT EXISTS "inc_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"entity_name" text DEFAULT 'ACDRI' NOT NULL,
	"billed_here" boolean DEFAULT true NOT NULL,
	"bill_dept_code" text DEFAULT 'INC' NOT NULL,
	"stages" jsonb DEFAULT '["Idea","Prototype","First customers","Growing"]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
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
	"mentor" text DEFAULT '' NOT NULL,
	"joined_on" date NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"left_on" date,
	"left_reason" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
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

CREATE UNIQUE INDEX IF NOT EXISTS "inc_categories_name_uq" ON "inc_categories" USING btree ("name");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_deposits_agreement_uq" ON "inc_deposits" USING btree ("agreement_id");
CREATE INDEX IF NOT EXISTS "inc_extensions_agreement_idx" ON "inc_extensions" USING btree ("agreement_id");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_extensions_waiting_uq" ON "inc_extensions" USING btree ("agreement_id") WHERE "inc_extensions"."status" = 'WAITING';
CREATE INDEX IF NOT EXISTS "inc_history_entity_idx" ON "inc_history" USING btree ("entity_id");
CREATE UNIQUE INDEX IF NOT EXISTS "inc_requests_number_uq" ON "inc_requests" USING btree ("number");
CREATE INDEX IF NOT EXISTS "inc_requests_tenant_idx" ON "inc_requests" USING btree ("tenant_id");
CREATE INDEX IF NOT EXISTS "inc_requests_dept_idx" ON "inc_requests" USING btree ("dept_code","status");

COMMIT;
