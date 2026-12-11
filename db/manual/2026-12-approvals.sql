-- ERPOne: the Approval System's tables (apr_*), from db/schema-approvals.ts (drizzle-kit export, apr_ statements only).
-- Additive only: new types, tables, indexes and constraints. People are ERP users; departments and branches mirror Settings > Lists;
-- file parts are kept in the ERP's file storage (apr_file_chunks holds where, not the bytes).
BEGIN;
CREATE TYPE "public"."apr_attachment_slot" AS ENUM('file_upload', 'file_upload_2', 'tax_invoice', 'quotation', 'supporting');
CREATE TYPE "public"."apr_event_action" AS ENUM('submitted', 'assigned', 'approved', 'rejected', 'withdrawn', 'resubmitted', 'reassigned', 'comment', 'viewed', 'returned');
CREATE TYPE "public"."apr_request_status" AS ENUM('draft', 'pending', 'approved', 'rejected', 'withdrawn', 'returned', 'historical');
CREATE TYPE "public"."apr_request_type" AS ENUM('hr', 'expenditure_small', 'expenditure_large', 'budget');
CREATE TYPE "public"."apr_step_status" AS ENUM('waiting', 'pending', 'approved', 'rejected', 'skipped', 'returned');
CREATE TABLE "apr_admin_audit" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_user_id" uuid,
	"actor_name" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"action" text NOT NULL,
	"summary" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_approval_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"action" "apr_event_action" NOT NULL,
	"step_no" integer,
	"actor_user_id" uuid,
	"actor_name" text NOT NULL,
	"from_status" "apr_request_status",
	"to_status" "apr_request_status",
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_approver_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_type" "apr_request_type" NOT NULL,
	"step_no" integer NOT NULL,
	"step_label" text NOT NULL,
	"min_amount_paise" bigint DEFAULT 0 NOT NULL,
	"max_amount_paise" bigint,
	"approver_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "apr_approver_rules_type_step_min_uq" UNIQUE("request_type","step_no","min_amount_paise")
);
CREATE TABLE "apr_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"slot" "apr_attachment_slot" NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"storage_key" text NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"erp_id" uuid,
	CONSTRAINT "apr_branches_erp_id_unique" UNIQUE("erp_id")
);
CREATE TABLE "apr_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"financial_year" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"allocated_paise" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apr_budgets_fy_branch_category_uq" UNIQUE("financial_year","branch_id","category_id")
);
CREATE TABLE "apr_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"duplicate_group" text,
	"merged_into_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_category_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"financial_year" text NOT NULL,
	"category_id" uuid NOT NULL,
	"allocated_paise" bigint NOT NULL,
	"updated_by_name" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apr_category_budgets_fy_category_uq" UNIQUE("financial_year","category_id")
);
CREATE TABLE "apr_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_value" integer DEFAULT 0 NOT NULL
);
CREATE TABLE "apr_departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"erp_code" text,
	CONSTRAINT "apr_departments_erp_code_unique" UNIQUE("erp_code")
);
CREATE TABLE "apr_expenditure_details" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"category_id" uuid NOT NULL,
	"nature_of_expenditure" text,
	"branch_id" uuid,
	"budget_allocated_paise" bigint,
	"budget_available_paise" bigint,
	"budget_remaining_paise" bigint,
	"difference_paise" bigint,
	"vendor_name" text,
	"tax_invoice_date" date,
	"expense_date" date,
	"publication_type_id" uuid,
	"publication_id" uuid
);
CREATE TABLE "apr_file_chunks" (
	"file_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"size" integer NOT NULL,
	"storage_path" text NOT NULL,
	CONSTRAINT "apr_file_chunks_file_id_idx_pk" PRIMARY KEY("file_id","idx")
);
CREATE TABLE "apr_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"chunk_count" integer NOT NULL,
	"attached" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_form_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"builtin" boolean DEFAULT false NOT NULL,
	"kind" text DEFAULT 'text' NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"options" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apr_form_fields_form_key_uq" UNIQUE("form","key")
);
CREATE TABLE "apr_historical_records" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"batch_id" uuid NOT NULL,
	"source_system" text NOT NULL,
	"legacy_id" text NOT NULL,
	"source_status" text NOT NULL,
	"requester" jsonb NOT NULL,
	"category" jsonb NOT NULL,
	"source_dates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timeline" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text[] DEFAULT '{}'::text[] NOT NULL,
	"extra" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_record" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apr_historical_records_source_legacy_uq" UNIQUE("source_system","legacy_id")
);
CREATE TABLE "apr_hr_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_hr_details" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"hr_category_id" uuid NOT NULL,
	"description" text,
	"branch_id" uuid,
	"budget_category_id" uuid,
	"budget_allocated_paise" bigint,
	"budget_available_paise" bigint,
	"budget_remaining_paise" bigint
);
CREATE TABLE "apr_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_key" text NOT NULL,
	"source_system" text NOT NULL,
	"file_name" text NOT NULL,
	"file_sha256" text NOT NULL,
	"record_count" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"imported_by_id" uuid,
	"imported_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	"undone_by_name" text
);
CREATE TABLE "apr_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"request_id" uuid,
	"title" text NOT NULL,
	"body" text,
	"link" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_publication_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"publication_type_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_rate_limits" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"bucket" text NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_request_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"step_no" integer NOT NULL,
	"step_label" text NOT NULL,
	"approver_user_id" uuid NOT NULL,
	"approver_name" text NOT NULL,
	"status" "apr_step_status" DEFAULT 'waiting' NOT NULL,
	"comment" text,
	"assigned_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	CONSTRAINT "apr_request_steps_request_step_uq" UNIQUE("request_id","step_no")
);
CREATE TABLE "apr_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_no" text,
	"type" "apr_request_type" NOT NULL,
	"status" "apr_request_status" DEFAULT 'draft' NOT NULL,
	"requester_user_id" uuid NOT NULL,
	"requester_name" text NOT NULL,
	"requester_email" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"financial_year" text,
	"current_step" integer DEFAULT 0 NOT NULL,
	"total_steps" integer DEFAULT 0 NOT NULL,
	"current_approver_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"amount_paise" bigint,
	"custom_values" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"over_budget" boolean DEFAULT false NOT NULL,
	"resubmitted_from_id" uuid,
	"budget_details" jsonb,
	"parent_request_id" uuid,
	"revision_no" integer,
	"legacy_id" text,
	"reminder_last_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apr_requests_request_no_unique" UNIQUE("request_no"),
	CONSTRAINT "apr_requests_legacy_id_unique" UNIQUE("legacy_id"),
	CONSTRAINT "apr_requests_parent_revision_uq" UNIQUE("parent_request_id","revision_no")
);
CREATE TABLE "apr_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "apr_user_roles" (
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"granted_by_id" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apr_user_roles_user_id_role_pk" PRIMARY KEY("user_id","role")
);
CREATE TABLE "apr_watchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_type" text,
	"user_id" uuid NOT NULL,
	"category" text,
	"watched_user_id" uuid,
	"added_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "apr_watchers_one_kind" CHECK ((form_type is not null and watched_user_id is null) or (form_type is null and watched_user_id is not null and category is null))
);
ALTER TABLE "apr_approval_events" ADD CONSTRAINT "apr_approval_events_request_id_apr_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."apr_requests"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_attachments" ADD CONSTRAINT "apr_attachments_request_id_apr_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."apr_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apr_branches" ADD CONSTRAINT "apr_branches_erp_id_branches_id_fk" FOREIGN KEY ("erp_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "apr_budgets" ADD CONSTRAINT "apr_budgets_branch_id_apr_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."apr_branches"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_budgets" ADD CONSTRAINT "apr_budgets_category_id_apr_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."apr_categories"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_category_budgets" ADD CONSTRAINT "apr_category_budgets_category_id_apr_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."apr_categories"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_departments" ADD CONSTRAINT "apr_departments_erp_code_departments_code_fk" FOREIGN KEY ("erp_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "apr_expenditure_details" ADD CONSTRAINT "apr_expenditure_details_request_id_apr_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."apr_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apr_expenditure_details" ADD CONSTRAINT "apr_expenditure_details_category_id_apr_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."apr_categories"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_expenditure_details" ADD CONSTRAINT "apr_expenditure_details_branch_id_apr_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."apr_branches"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_expenditure_details" ADD CONSTRAINT "apr_expenditure_details_publication_type_id_apr_publication_types_id_fk" FOREIGN KEY ("publication_type_id") REFERENCES "public"."apr_publication_types"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_expenditure_details" ADD CONSTRAINT "apr_expenditure_details_publication_id_apr_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."apr_publications"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_file_chunks" ADD CONSTRAINT "apr_file_chunks_file_id_apr_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."apr_files"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apr_historical_records" ADD CONSTRAINT "apr_historical_records_request_id_apr_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."apr_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apr_historical_records" ADD CONSTRAINT "apr_historical_records_batch_id_apr_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."apr_import_batches"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_hr_details" ADD CONSTRAINT "apr_hr_details_request_id_apr_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."apr_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apr_hr_details" ADD CONSTRAINT "apr_hr_details_hr_category_id_apr_hr_categories_id_fk" FOREIGN KEY ("hr_category_id") REFERENCES "public"."apr_hr_categories"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_hr_details" ADD CONSTRAINT "apr_hr_details_branch_id_apr_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."apr_branches"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_hr_details" ADD CONSTRAINT "apr_hr_details_budget_category_id_apr_categories_id_fk" FOREIGN KEY ("budget_category_id") REFERENCES "public"."apr_categories"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_notifications" ADD CONSTRAINT "apr_notifications_request_id_apr_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."apr_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "apr_publications" ADD CONSTRAINT "apr_publications_publication_type_id_apr_publication_types_id_fk" FOREIGN KEY ("publication_type_id") REFERENCES "public"."apr_publication_types"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "apr_request_steps" ADD CONSTRAINT "apr_request_steps_request_id_apr_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."apr_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "apr_watchers" ADD CONSTRAINT "apr_watchers_watched_user_id_app_users_id_fk" FOREIGN KEY ("watched_user_id") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "apr_admin_audit_created_idx" ON "apr_admin_audit" USING btree ("created_at");
CREATE INDEX "apr_approval_events_request_idx" ON "apr_approval_events" USING btree ("request_id","created_at");
CREATE INDEX "apr_attachments_request_idx" ON "apr_attachments" USING btree ("request_id");
CREATE UNIQUE INDEX "apr_branches_name_uq" ON "apr_branches" USING btree (lower("name"));
CREATE UNIQUE INDEX "apr_categories_name_uq" ON "apr_categories" USING btree (lower("name"));
CREATE UNIQUE INDEX "apr_departments_name_uq" ON "apr_departments" USING btree (lower("name"));
CREATE INDEX "apr_files_uploader_idx" ON "apr_files" USING btree ("uploaded_by","created_at");
CREATE INDEX "apr_historical_records_batch_idx" ON "apr_historical_records" USING btree ("batch_id");
CREATE UNIQUE INDEX "apr_hr_categories_name_uq" ON "apr_hr_categories" USING btree (lower("name"));
CREATE INDEX "apr_import_batches_created_idx" ON "apr_import_batches" USING btree ("created_at");
CREATE INDEX "apr_notifications_user_idx" ON "apr_notifications" USING btree ("user_id","created_at");
CREATE UNIQUE INDEX "apr_publication_types_name_uq" ON "apr_publication_types" USING btree (lower("name"));
CREATE UNIQUE INDEX "apr_publications_name_uq" ON "apr_publications" USING btree ("publication_type_id",lower("name"));
CREATE INDEX "apr_rate_limits_idx" ON "apr_rate_limits" USING btree ("bucket","user_id","created_at");
CREATE INDEX "apr_request_steps_approver_idx" ON "apr_request_steps" USING btree ("approver_user_id","status");
CREATE INDEX "apr_requests_status_idx" ON "apr_requests" USING btree ("status");
CREATE INDEX "apr_requests_type_idx" ON "apr_requests" USING btree ("type");
CREATE INDEX "apr_requests_requester_idx" ON "apr_requests" USING btree ("requester_user_id");
CREATE INDEX "apr_requests_approver_idx" ON "apr_requests" USING btree ("current_approver_user_id");
CREATE INDEX "apr_requests_requested_at_idx" ON "apr_requests" USING btree ("requested_at");
CREATE INDEX "apr_requests_fy_idx" ON "apr_requests" USING btree ("financial_year");
CREATE INDEX "apr_requests_parent_idx" ON "apr_requests" USING btree ("parent_request_id");
CREATE UNIQUE INDEX "apr_requests_one_open_revision_uq" ON "apr_requests" USING btree ("parent_request_id") WHERE "apr_requests"."parent_request_id" is not null and "apr_requests"."status" in ('draft', 'pending');
CREATE UNIQUE INDEX "apr_watchers_rule_uq" ON "apr_watchers" USING btree ("form_type","user_id",coalesce("category", ''));
CREATE UNIQUE INDEX "apr_watchers_user_rule_uq" ON "apr_watchers" USING btree ("user_id","watched_user_id") WHERE watched_user_id is not null;
CREATE INDEX "apr_watchers_user_idx" ON "apr_watchers" USING btree ("user_id");
CREATE INDEX "apr_watchers_watched_idx" ON "apr_watchers" USING btree ("watched_user_id");
COMMIT;
