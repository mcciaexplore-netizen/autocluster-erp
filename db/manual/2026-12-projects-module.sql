-- Projects module (Dec 2026, Module 5): the Project board, one timeline per project, Material in and the inward register, the plan of
-- each department (with its history), returnable challans and the minimal vendor list, and Material out / delivery.
--
-- Additive only and safe to run twice: new tables, new columns and new indexes, plus the seven standard board columns in a new table
-- (a row already there is left alone). It changes no existing row. Which board column each project step sits in is a setting
-- (Settings > Projects): a step with no column chosen yet uses the app's own default, so nothing has to be filled in here.
-- Permissions are granted in a second file, 2026-12-projects-permissions.sql.

BEGIN;

-- ---- Settings > Projects: board columns, and which column each project step sits in --------------------------------------
CREATE TABLE IF NOT EXISTS "project_columns" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

INSERT INTO "project_columns" ("key", "name", "sort_order") VALUES
	('material_in', 'Material in', 10),
	('planning', 'Planning', 20),
	('execution', 'Execution', 30),
	('invoice', 'Invoice', 40),
	('material_out', 'Material out', 50),
	('payment', 'Payment', 60),
	('feedback', 'Customer feedback', 70)
ON CONFLICT ("key") DO NOTHING;

-- NULL = not chosen yet (the app's default is used); an empty text = chosen on purpose to have no column.
ALTER TABLE "project_stages" ADD COLUMN IF NOT EXISTS "board_column" text;

-- The optional machine fields on the facility list of Module 4 (Settings > Projects): both start empty.
ALTER TABLE "quote_facilities" ADD COLUMN IF NOT EXISTS "machine_code" text;
ALTER TABLE "quote_facilities" ADD COLUMN IF NOT EXISTS "calibration_due_on" date;

-- One row: number patterns and choices (empty until ACDRI chooses), and the customer feedback link.
CREATE TABLE IF NOT EXISTS "project_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"number_prefix" text,
	"inward_pattern" text DEFAULT '{prefix}/{dept}/{mm}{yy}/{seq}' NOT NULL,
	"inward_scope" text,
	"inward_reset" text,
	"challan_out_pattern" text,
	"challan_in_pattern" text,
	"delivery_pattern" text,
	"challan_scope" text,
	"challan_reset" text,
	"feedback_link" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_settings_one_row" CHECK ("id" = 1)
);
INSERT INTO "project_settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

-- Running numbers by series (never go backwards, so a number is never used twice).
CREATE TABLE IF NOT EXISTS "project_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

-- ---- The vendor list (minimal; the Purchase module extends this table) -------------------------------------------------
-- Note for Module 8 (Purchase): one vendor list. Extend this table with new nullable columns and link the existing Inventory
-- supplier rows (inv_suppliers) to it with a new vendor_id column. Do not rename or remove anything.
CREATE TABLE IF NOT EXISTS "vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"address" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- ---- The project ----------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE RESTRICT,
	"quotation_id" uuid REFERENCES "quotations"("id") ON DELETE SET NULL,
	"company_id" uuid REFERENCES "crm_companies"("id") ON DELETE SET NULL,
	"ref" text NOT NULL,
	"dept_code" text REFERENCES "departments"("code"),
	"is_outsourced" boolean DEFAULT false NOT NULL,
	"owner_user_id" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"promise_date" date,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"hold_reason" text,
	"held_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_request_id" uuid,
	"confirmed_via" text,
	"confirmed_note" text,
	"confirmed_at" timestamp with time zone,
	"current_stage_id" uuid REFERENCES "project_stages"("id") ON DELETE SET NULL,
	"opened_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "projects_lead_uq" ON "projects" ("lead_id");
CREATE INDEX IF NOT EXISTS "projects_status_idx" ON "projects" ("status");
CREATE INDEX IF NOT EXISTS "projects_promise_idx" ON "projects" ("promise_date");
CREATE INDEX IF NOT EXISTS "projects_dept_idx" ON "projects" ("dept_code");
CREATE INDEX IF NOT EXISTS "projects_stage_idx" ON "projects" ("current_stage_id");

-- One row per project step: done, by whom and when.
CREATE TABLE IF NOT EXISTS "project_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
	"stage_id" uuid NOT NULL REFERENCES "project_stages"("id") ON DELETE RESTRICT,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"done_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"done_by_name" text,
	"done_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_steps_project_stage_uq" ON "project_steps" ("project_id", "stage_id");
CREATE INDEX IF NOT EXISTS "project_steps_stage_idx" ON "project_steps" ("stage_id");

-- The timeline: every event of a project, kept for good (the Activity log is cleaned up after a while; this is not).
CREATE TABLE IF NOT EXISTS "project_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by_user_id" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"summary" text NOT NULL,
	"reason" text,
	"promise_date" date,
	"data" jsonb
);
CREATE INDEX IF NOT EXISTS "project_events_project_idx" ON "project_events" ("project_id", "at");

-- ---- Material in and the inward register ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "inward_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
	"number" text NOT NULL,
	"received_on" date NOT NULL,
	"received_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"received_by_name" text NOT NULL,
	"note" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "inward_entries_number_uq" ON "inward_entries" ("number");
CREATE INDEX IF NOT EXISTS "inward_entries_project_idx" ON "inward_entries" ("project_id");
CREATE INDEX IF NOT EXISTS "inward_entries_date_idx" ON "inward_entries" ("received_on");

CREATE TABLE IF NOT EXISTS "inward_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL REFERENCES "inward_entries"("id") ON DELETE CASCADE,
	"description" text NOT NULL,
	"quantity" numeric(14,3) NOT NULL,
	"unit" text,
	"returnable" boolean DEFAULT false NOT NULL,
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
CREATE INDEX IF NOT EXISTS "inward_items_entry_idx" ON "inward_items" ("entry_id");

-- ---- Planning: a plan per project and department, its activities, and the planning negotiation notes -----------------------
CREATE TABLE IF NOT EXISTS "project_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
	"dept_code" text NOT NULL REFERENCES "departments"("code"),
	"started_at" timestamp with time zone,
	"started_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"started_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_plans_project_dept_uq" ON "project_plans" ("project_id", "dept_code");

CREATE TABLE IF NOT EXISTS "project_plan_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL REFERENCES "project_plans"("id") ON DELETE CASCADE,
	"facility_id" uuid REFERENCES "quote_facilities"("id") ON DELETE SET NULL,
	"facility_name" text NOT NULL,
	"activity" text NOT NULL,
	"plan_date" date NOT NULL,
	"starts_at" time,
	"ends_at" time,
	"note" text,
	"status" text DEFAULT 'PLANNED' NOT NULL,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "project_plan_entries_plan_idx" ON "project_plan_entries" ("plan_id");
CREATE INDEX IF NOT EXISTS "project_plan_entries_date_idx" ON "project_plan_entries" ("plan_date");

CREATE TABLE IF NOT EXISTS "project_plan_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
	"round_no" integer DEFAULT 1 NOT NULL,
	"held_on" date NOT NULL,
	"note" text NOT NULL,
	"email_id" uuid REFERENCES "crm_lead_emails"("id") ON DELETE SET NULL,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "project_plan_notes_project_idx" ON "project_plan_notes" ("project_id");

-- ---- Returnable challans (outsourced jobs) ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "project_challans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
	"direction" text NOT NULL,
	"number" text NOT NULL,
	"challan_date" date NOT NULL,
	"vendor_id" uuid REFERENCES "vendors"("id") ON DELETE SET NULL,
	"vendor_name" text NOT NULL,
	"purpose" text,
	"expected_return_on" date,
	"out_challan_id" uuid REFERENCES "project_challans"("id") ON DELETE SET NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"note" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_challans_number_uq" ON "project_challans" ("number");
CREATE INDEX IF NOT EXISTS "project_challans_project_idx" ON "project_challans" ("project_id");
CREATE INDEX IF NOT EXISTS "project_challans_status_idx" ON "project_challans" ("direction", "status");

CREATE TABLE IF NOT EXISTS "project_challan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"challan_id" uuid NOT NULL REFERENCES "project_challans"("id") ON DELETE CASCADE,
	"description" text NOT NULL,
	"quantity" numeric(14,3) NOT NULL,
	"unit" text,
	"out_item_id" uuid REFERENCES "project_challan_items"("id") ON DELETE SET NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
CREATE INDEX IF NOT EXISTS "project_challan_items_challan_idx" ON "project_challan_items" ("challan_id");

-- ---- Material out / delivery ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "project_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
	"number" text NOT NULL,
	"delivered_on" date NOT NULL,
	"sent_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"sent_by_name" text NOT NULL,
	"items_note" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_deliveries_number_uq" ON "project_deliveries" ("number");
CREATE INDEX IF NOT EXISTS "project_deliveries_project_idx" ON "project_deliveries" ("project_id");

COMMIT;
