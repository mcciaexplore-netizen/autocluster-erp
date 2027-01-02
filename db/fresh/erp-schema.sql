-- ERPOne: every table, type, index and constraint of a NEW, empty ERP database (public schema), in one file.
-- Made offline with `npx drizzle-kit export --sql` from db/schema.ts, db/schema-payadv.ts and db/schema-approvals.ts
-- (no database involved). Used only by `npm run setup:fresh`, which runs it in one transaction on an EMPTY database,
-- followed by db/manual/2026-12-hrstudio.sql for HR Studio's own schema.
-- Re-make it after any schema change:  npm run db:fresh-sql
-- scripts/db-manual-proof.sh checks it still matches the schema files.

CREATE TYPE "public"."company_category" AS ENUM('OEM', 'TIER1', 'TIER2', 'MSME');
CREATE TYPE "public"."crm_activity_type" AS ENUM('CALL', 'MEETING', 'EMAIL', 'WHATSAPP', 'SITE_VISIT', 'FOLLOW_UP');
CREATE TYPE "public"."crm_stage_type" AS ENUM('OPEN', 'WON', 'LOST');
CREATE TYPE "public"."customer_status" AS ENUM('DRAFT', 'ACTIVE');
CREATE TYPE "public"."export_method" AS ENUM('EXCEL_MANUAL', 'TALLY');
CREATE TYPE "public"."file_kind" AS ENUM('PO', 'INVOICE', 'BILL', 'JOB', 'WEBSITE', 'CRM');
CREATE TYPE "public"."follow_up_method" AS ENUM('CALL', 'WHATSAPP', 'EMAIL', 'VISIT', 'OTHER');
CREATE TYPE "public"."inv_count_status" AS ENUM('IN_PROGRESS', 'COMPLETED');
CREATE TYPE "public"."inv_doc_type" AS ENUM('IN', 'OUT', 'ADJ');
CREATE TYPE "public"."job_priority" AS ENUM('NORMAL', 'URGENT');
CREATE TYPE "public"."job_status" AS ENUM('TO_PLAN', 'PLANNED', 'RUNNING', 'ON_HOLD', 'DONE', 'HANDED_OVER', 'CANCELLED');
CREATE TYPE "public"."machine_block_type" AS ENUM('MAINTENANCE', 'CALIBRATION', 'BREAKDOWN', 'INTERNAL', 'OTHER');
CREATE TYPE "public"."machine_status" AS ENUM('AVAILABLE', 'MAINTENANCE', 'BREAKDOWN', 'INACTIVE');
CREATE TYPE "public"."payment_mode" AS ENUM('BANK', 'UPI', 'CHEQUE', 'CASH');
CREATE TYPE "public"."quotation_status" AS ENUM('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED');
CREATE TYPE "public"."ticket_stage" AS ENUM('WAITING_PO', 'BILLING', 'PAYMENT', 'PAID', 'CANCELLED');
CREATE TYPE "public"."unit_type" AS ENUM('PER_CC', 'PER_HOUR', 'PER_SAMPLE', 'PER_HOUR_3_SAMPLES', 'PER_DAY', 'PER_KG', 'PER_MONTH', 'FULL_CHAMBER', 'PER_HOUR_SAMPLES');
CREATE TYPE "public"."apr_attachment_slot" AS ENUM('file_upload', 'file_upload_2', 'tax_invoice', 'quotation', 'supporting');
CREATE TYPE "public"."apr_event_action" AS ENUM('submitted', 'assigned', 'approved', 'rejected', 'withdrawn', 'resubmitted', 'reassigned', 'comment', 'viewed', 'returned');
CREATE TYPE "public"."apr_request_status" AS ENUM('draft', 'pending', 'approved', 'rejected', 'withdrawn', 'returned', 'historical');
CREATE TYPE "public"."apr_request_type" AS ENUM('hr', 'expenditure_small', 'expenditure_large', 'budget');
CREATE TYPE "public"."apr_step_status" AS ENUM('waiting', 'pending', 'approved', 'rejected', 'skipped', 'returned');
CREATE TYPE "public"."att_accrual_type" AS ENUM('full_year', 'monthly');
CREATE TYPE "public"."att_check_in_method" AS ENUM('gps', 'ip', 'manual', 'wfh');
CREATE TYPE "public"."att_compoff_status" AS ENUM('pending', 'approved', 'rejected', 'used', 'expired', 'cancelled');
CREATE TYPE "public"."att_compoff_type" AS ENUM('full', 'half');
CREATE TYPE "public"."att_day_status" AS ENUM('present', 'absent', 'half_day', 'holiday', 'weekly_off', 'leave', 'wfh');
CREATE TYPE "public"."att_employment_type" AS ENUM('intern', 'consultant', 'staff');
CREATE TYPE "public"."att_half_day" AS ENUM('none', 'first', 'second');
CREATE TYPE "public"."att_missed_punch" AS ENUM('checkin', 'checkout', 'both');
CREATE TYPE "public"."att_punch_place" AS ENUM('in_office', 'remote');
CREATE TYPE "public"."att_request_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled');
CREATE TYPE "public"."att_timesheet_status" AS ENUM('draft', 'submitted', 'approved', 'rejected');
CREATE TABLE "activity_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"on_behalf_of_user_id" uuid,
	"area" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"summary" text NOT NULL,
	"data" jsonb,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "api_rate_hits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bucket" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "api_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_id" text NOT NULL,
	"signature" text NOT NULL,
	"idempotency_key" text,
	"endpoint" text NOT NULL,
	"status" integer,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "app_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_user_id" text,
	"team_member_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"email" text,
	"mobile" text,
	"can_sign_in" boolean DEFAULT false NOT NULL,
	"all_departments" boolean DEFAULT true NOT NULL,
	"branch_id" uuid,
	"designation_id" uuid,
	"keep_out_of_hr" boolean DEFAULT false NOT NULL,
	"max_machines" integer,
	"pin_hash" text,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"today_view" text DEFAULT 'MINE' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"deactivated_at" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_users_auth_user_id_unique" UNIQUE("auth_user_id"),
	CONSTRAINT "app_users_team_member_id_unique" UNIQUE("team_member_id"),
	CONSTRAINT "app_users_email_unique" UNIQUE("email")
);

CREATE TABLE "approval_rules" (
	"key" text PRIMARY KEY NOT NULL,
	"sort_no" integer NOT NULL,
	"action" text NOT NULL,
	"requested_by" text[] DEFAULT '{}'::text[] NOT NULL,
	"first_approvers" text[] DEFAULT '{}'::text[] NOT NULL,
	"final_approvers" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "auth_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "auth_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"impersonated_by" text,
	CONSTRAINT "auth_sessions_token_unique" UNIQUE("token")
);

CREATE TABLE "auth_users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" text,
	"banned" boolean DEFAULT false,
	"ban_reason" text,
	"ban_expires" timestamp with time zone,
	CONSTRAINT "auth_users_email_unique" UNIQUE("email")
);

CREATE TABLE "auth_verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "billing_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_ids" jsonb NOT NULL,
	"method" "export_method" NOT NULL,
	"status" text DEFAULT 'DONE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branches_name_unique" UNIQUE("name")
);

CREATE TABLE "company_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"note" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"type" "crm_activity_type" NOT NULL,
	"due_date" date NOT NULL,
	"due_time" time,
	"note" text,
	"assigned_to" uuid,
	"done_at" timestamp with time zone,
	"outcome" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
	"issued_on" date,
	"expires_on" date,
	"file_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"address_line1" text,
	"address_line2" text,
	"city" text,
	"state_code" text,
	"country" text DEFAULT 'India' NOT NULL,
	"pincode" text,
	"gst_registered" boolean,
	"gstin" text,
	"pan" text,
	"udyam_no" text,
	"website" text,
	"notes" text,
	"customer_id" uuid,
	"red_flag" boolean DEFAULT false NOT NULL,
	"red_flag_reason" text,
	"red_flag_at" timestamp with time zone,
	"red_flag_request_id" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_company_tags" (
	"company_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "crm_company_tags_company_id_tag_id_pk" PRIMARY KEY("company_id","tag_id")
);

CREATE TABLE "crm_company_types" (
	"company_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	CONSTRAINT "crm_company_types_company_id_type_id_pk" PRIMARY KEY("company_id","type_id")
);

CREATE TABLE "crm_contact_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contact_id" uuid NOT NULL,
	"email" text NOT NULL,
	"label" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "crm_contact_phones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contact_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text DEFAULT 'MOBILE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "crm_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"designation" text,
	"kind" text DEFAULT 'GENERAL' NOT NULL,
	"is_senior" boolean DEFAULT false NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"possible_match_of" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_customer_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "crm_customer_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "crm_lead_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"subject" text NOT NULL,
	"from_name" text,
	"from_email" text,
	"received_at" timestamp with time zone,
	"body" text DEFAULT '' NOT NULL,
	"has_attachments" boolean DEFAULT false NOT NULL,
	"web_link" text,
	"attached_by" text DEFAULT 'Demo User' NOT NULL,
	"attached_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_lead_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	"service_id" integer,
	"description" text NOT NULL,
	"quantity" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "crm_lost_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"kind" text DEFAULT 'OTHER' NOT NULL,
	CONSTRAINT "crm_lost_reasons_kind_check" CHECK ("crm_lost_reasons"."kind" in ('NOT_FEASIBLE', 'NOT_CONVERTED', 'OTHER'))
);

CREATE TABLE "crm_ndas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"lead_id" uuid,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"shared_on" date,
	"signed_on" date,
	"file_id" uuid,
	"note" text,
	"created_by" text DEFAULT 'Demo User' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_payment_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "crm_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "crm_stage_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"details" jsonb,
	"created_by" text DEFAULT 'Demo User' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT 'grey' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"type" "crm_stage_type" DEFAULT 'OPEN' NOT NULL,
	"probability" integer DEFAULT 10 NOT NULL,
	"is_folded" boolean DEFAULT false NOT NULL,
	"key" text,
	"owner_level" smallint,
	"owner_user_id" uuid,
	"asks" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "crm_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "customer_departments" (
	"customer_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	CONSTRAINT "customer_departments_customer_id_dept_code_pk" PRIMARY KEY("customer_id","dept_code")
);

CREATE TABLE "customer_services" (
	"customer_id" uuid NOT NULL,
	"service_id" integer NOT NULL,
	CONSTRAINT "customer_services_customer_id_service_id_pk" PRIMARY KEY("customer_id","service_id")
);

CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_name" text NOT NULL,
	"category" "company_category" NOT NULL,
	"udyam_no" text,
	"address_line1" text NOT NULL,
	"address_line2" text,
	"city" text NOT NULL,
	"state" text NOT NULL,
	"state_code" text NOT NULL,
	"pincode" text NOT NULL,
	"gst_registered" boolean DEFAULT true NOT NULL,
	"gstin" text,
	"pan" text NOT NULL,
	"tan" text,
	"poc_name" text NOT NULL,
	"poc_designation" text,
	"poc_phone" text NOT NULL,
	"poc_email" text NOT NULL,
	"is_mccia_member" boolean DEFAULT false NOT NULL,
	"mccia_membership_id" text,
	"status" "customer_status" DEFAULT 'DRAFT' NOT NULL,
	"credit_days" integer DEFAULT 30 NOT NULL,
	"crm_company_id" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "departments" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_lab" boolean DEFAULT false NOT NULL
);

CREATE TABLE "dept_people" (
	"dept_code" text NOT NULL,
	"user_id" uuid NOT NULL,
	"position" text NOT NULL,
	CONSTRAINT "dept_people_dept_code_user_id_position_pk" PRIMARY KEY("dept_code","user_id","position")
);

CREATE TABLE "designations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designations_name_unique" UNIQUE("name")
);

CREATE TABLE "email_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"lead_id" uuid,
	"booking_id" uuid,
	"to_address" text NOT NULL,
	"subject" text NOT NULL,
	"status" text NOT NULL,
	"detail" text,
	"provider_id" text,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "event_pages" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'visual' NOT NULL,
	"html" text DEFAULT '' NOT NULL,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "event_posters" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"content_type" text NOT NULL,
	"data" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"category" text,
	"summary" text,
	"description" text,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"start_time" text,
	"end_time" text,
	"venue" text,
	"address" text,
	"poster_url" text,
	"price" integer,
	"registration_url" text,
	"show_on_website" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'SCHEDULED' NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_slug_unique" UNIQUE("slug")
);

CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "file_kind" NOT NULL,
	"blob_path" text NOT NULL,
	"file_name" text NOT NULL,
	"size" integer NOT NULL,
	"mime" text NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "flow_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_key" text NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text,
	"subject_label" text NOT NULL,
	"link" text,
	"dept_code" text,
	"summary" text NOT NULL,
	"reason" text NOT NULL,
	"payload" jsonb,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"stage" text DEFAULT 'FIRST' NOT NULL,
	"first_tokens" text[] DEFAULT '{}'::text[] NOT NULL,
	"final_tokens" text[] DEFAULT '{}'::text[] NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE TABLE "flow_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"action" text NOT NULL,
	"user_id" uuid,
	"reason" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "follow_up_popup_seen" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"seen_on" date NOT NULL
);

CREATE TABLE "follow_ups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"method" "follow_up_method" NOT NULL,
	"note" text NOT NULL,
	"promised_date" date,
	"next_follow_up_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "gst_companies" (
	"gstin" text PRIMARY KEY NOT NULL,
	"legal_name" text DEFAULT '' NOT NULL,
	"trade_name" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"pincode" text DEFAULT '' NOT NULL,
	"gst_status" text DEFAULT '' NOT NULL,
	"source" text NOT NULL,
	"last_verified_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "holidays" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"kind" text,
	CONSTRAINT "holidays_date_unique" UNIQUE("date")
);

CREATE TABLE "inv_adjust_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "inv_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_no" text NOT NULL,
	"expiry_date" date,
	"qty_on_hand" numeric(14, 3) DEFAULT '0' NOT NULL,
	"received_on" date NOT NULL
);

CREATE TABLE "inv_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "inv_count_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"count_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid,
	"system_qty" numeric(14, 3) NOT NULL,
	"counted_qty" numeric(14, 3),
	"counted_at" timestamp with time zone
);

CREATE TABLE "inv_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "inv_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_no" text NOT NULL,
	"status" "inv_count_status" DEFAULT 'IN_PROGRESS' NOT NULL,
	"filter" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"adjustment_doc_id" uuid,
	"done_by" uuid
);

CREATE TABLE "inv_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"type" "inv_doc_type" NOT NULL,
	"doc_date" date NOT NULL,
	"supplier_id" uuid,
	"supplier_bill_no" text,
	"supplier_bill_date" date,
	"file_id" uuid,
	"ticket_id" uuid,
	"purpose_id" uuid,
	"reverses_doc_id" uuid,
	"reversed_by_doc_id" uuid,
	"done_by" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inv_item_departments" (
	"item_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	CONSTRAINT "inv_item_departments_item_id_dept_code_pk" PRIMARY KEY("item_id","dept_code")
);

CREATE TABLE "inv_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"category_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"pack_name" text,
	"pack_size" numeric(14, 3),
	"reorder_level" numeric(14, 3) DEFAULT '0' NOT NULL,
	"reorder_qty" numeric(14, 3) DEFAULT '0' NOT NULL,
	"lead_time_days" integer,
	"preferred_supplier_id" uuid,
	"storage_place" text,
	"track_batches" boolean DEFAULT false NOT NULL,
	"hsn_code" text,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"qty_on_hand" numeric(14, 3) DEFAULT '0' NOT NULL,
	"avg_cost" numeric(14, 4) DEFAULT '0' NOT NULL,
	"last_purchase_rate" numeric(14, 4),
	"ordered_on" date,
	"ordered_supplier_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inv_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid,
	"qty_in" numeric(14, 3) DEFAULT '0' NOT NULL,
	"qty_out" numeric(14, 3) DEFAULT '0' NOT NULL,
	"unit_cost" numeric(14, 4) NOT NULL,
	"value" bigint NOT NULL,
	"reason_id" uuid,
	"is_opening" boolean DEFAULT false NOT NULL,
	"note" text,
	"balance_after" numeric(14, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inv_purposes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "inv_reorder_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid,
	"items" jsonb NOT NULL,
	"method" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_by" uuid
);

CREATE TABLE "inv_service_materials" (
	"service_id" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"qty_per_unit" numeric(14, 4) NOT NULL,
	CONSTRAINT "inv_service_materials_service_id_item_id_pk" PRIMARY KEY("service_id","item_id")
);

CREATE TABLE "inv_supplier_items" (
	"supplier_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"last_rate" numeric(14, 4),
	"last_rate_date" date,
	"lead_time_days" integer,
	CONSTRAINT "inv_supplier_items_supplier_id_item_id_pk" PRIMARY KEY("supplier_id","item_id")
);

CREATE TABLE "inv_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"gstin" text,
	"address" text,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"vendor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inv_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "invoice_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "invoice_doc_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"sales_order_line_id" uuid,
	"description" text NOT NULL,
	"hsn_sac" text DEFAULT '' NOT NULL,
	"uom" text DEFAULT '' NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"gst_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"taxable" numeric(14, 2) NOT NULL,
	"tax" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL
);

CREATE TABLE "invoice_docs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"doc_date" date NOT NULL,
	"sales_order_id" uuid,
	"quotation_id" uuid,
	"project_id" uuid,
	"company_id" uuid NOT NULL,
	"customer_id" uuid,
	"dept_code" text NOT NULL,
	"bill_to" jsonb NOT NULL,
	"ship_to" jsonb NOT NULL,
	"place_of_supply_code" text DEFAULT '' NOT NULL,
	"tax_mode" text DEFAULT 'CGST_SGST' NOT NULL,
	"unregistered_buyer" boolean DEFAULT false NOT NULL,
	"kind_attention" text DEFAULT '' NOT NULL,
	"buyer_ref" text DEFAULT '' NOT NULL,
	"buyer_ref_date" date,
	"internal_ref" text DEFAULT '' NOT NULL,
	"internal_ref_date" date,
	"payment_terms" text DEFAULT '' NOT NULL,
	"delivery_terms" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"credit_days" integer DEFAULT 0 NOT NULL,
	"due_date" date,
	"subtotal" numeric(14, 2) DEFAULT '0' NOT NULL,
	"discount_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"taxable_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"cgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"sgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"igst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"round_off" numeric(14, 2) DEFAULT '0' NOT NULL,
	"grand_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"invoice_id" uuid,
	"ref_doc_id" uuid,
	"replaces_id" uuid,
	"proforma_id" uuid,
	"irn" text,
	"ack_no" text,
	"ack_at" timestamp with time zone,
	"signed_qr" text,
	"eway_no" text,
	"eway_at" timestamp with time zone,
	"transport_mode" text,
	"einvoice_by" uuid,
	"einvoice_at" timestamp with time zone,
	"raised_at" timestamp with time zone,
	"raised_by" uuid,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_request_id" uuid,
	"override_reason" text,
	"override_by" uuid,
	"override_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_docs_kind_ck" CHECK ("invoice_docs"."kind" IN ('TAX', 'PROFORMA', 'CREDIT', 'DEBIT')),
	CONSTRAINT "invoice_docs_status_ck" CHECK ("invoice_docs"."status" IN ('DRAFT', 'RAISED', 'CANCELLED')),
	CONSTRAINT "invoice_docs_tax_mode_ck" CHECK ("invoice_docs"."tax_mode" IN ('CGST_SGST', 'IGST'))
);

CREATE TABLE "invoice_facility_codes" (
	"facility_id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "invoice_number_rules" (
	"kind" text PRIMARY KEY NOT NULL,
	"prefix" text DEFAULT '' NOT NULL,
	"pattern" text DEFAULT '' NOT NULL,
	"scope" text,
	"reset" text,
	"start_no" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_number_rules_kind_ck" CHECK ("invoice_number_rules"."kind" IN ('SALES_ORDER', 'TAX_INVOICE', 'PROFORMA', 'CREDIT_NOTE', 'DEBIT_NOTE')),
	CONSTRAINT "invoice_number_rules_start_ck" CHECK ("invoice_number_rules"."start_no" >= 1)
);

CREATE TABLE "invoice_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_id" uuid NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);

CREATE TABLE "invoice_payment_voids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"doc_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"tds_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tds_section" text,
	"tds_certificate" text,
	"paid_on" date NOT NULL,
	"mode" text NOT NULL,
	"reference" text,
	"notes" text,
	"recorded_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "invoice_reminders" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"sent_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_reminders_kind_ck" CHECK ("invoice_reminders"."kind" IN ('BEFORE_DUE', 'OVERDUE'))
);

CREATE TABLE "invoice_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"pan" text DEFAULT '' NOT NULL,
	"bank_account_name" text DEFAULT '' NOT NULL,
	"bank_name" text DEFAULT '' NOT NULL,
	"bank_branch" text DEFAULT '' NOT NULL,
	"bank_account_no" text DEFAULT '' NOT NULL,
	"bank_ifsc" text DEFAULT '' NOT NULL,
	"logo_file_id" uuid,
	"seal_file_id" uuid,
	"signature_file_id" uuid,
	"signatory_label" text DEFAULT 'Authorised Signatory' NOT NULL,
	"footer_line" text DEFAULT '' NOT NULL,
	"rounding" text DEFAULT 'NONE' NOT NULL,
	"words_only" boolean DEFAULT true NOT NULL,
	"show_place_of_supply" boolean DEFAULT true NOT NULL,
	"show_eway" boolean DEFAULT false NOT NULL,
	"show_transport" boolean DEFAULT false NOT NULL,
	"payment_receipts" boolean DEFAULT true NOT NULL,
	"show_tax_summary" boolean DEFAULT false NOT NULL,
	"gst_rates" jsonb DEFAULT '[0,5,12,18,28]'::jsonb NOT NULL,
	"copies" jsonb DEFAULT '["Original for Recipient","Duplicate for Transporter","Triplicate for Supplier"]'::jsonb NOT NULL,
	"default_payment_terms" text DEFAULT '' NOT NULL,
	"default_delivery_terms" text DEFAULT '' NOT NULL,
	"default_notes" text DEFAULT '' NOT NULL,
	"tax_note" text DEFAULT '' NOT NULL,
	"declaration_text" text DEFAULT '' NOT NULL,
	"certificate_text" text DEFAULT '' NOT NULL,
	"computer_generated_text" text DEFAULT '' NOT NULL,
	"reminders_on" boolean DEFAULT true NOT NULL,
	"remind_days_before" integer DEFAULT 3 NOT NULL,
	"remind_every_days" integer DEFAULT 7 NOT NULL,
	"fy_start_month" integer DEFAULT 4 NOT NULL,
	"einvoice_mode" text DEFAULT 'manual' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_settings_one_row" CHECK ("invoice_settings"."id" = 1),
	CONSTRAINT "invoice_settings_rounding_ck" CHECK ("invoice_settings"."rounding" IN ('NONE', 'NEAREST', 'UP', 'DOWN')),
	CONSTRAINT "invoice_settings_fy_start_month_ck" CHECK ("invoice_settings"."fy_start_month" BETWEEN 1 AND 12),
	CONSTRAINT "invoice_settings_einvoice_mode_ck" CHECK ("invoice_settings"."einvoice_mode" IN ('manual'))
);

CREATE TABLE "invoice_tax_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"dept_code" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"code" text DEFAULT '' NOT NULL,
	"uom" text DEFAULT '' NOT NULL,
	"gst_rate" numeric(5, 2),
	"item_no" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"source" text DEFAULT 'MANUAL' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"invoice_number" text NOT NULL,
	"invoice_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"credit_days" integer NOT NULL,
	"due_date" date NOT NULL,
	"file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inward_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"number" text NOT NULL,
	"received_on" date NOT NULL,
	"received_by" uuid,
	"received_by_name" text NOT NULL,
	"file_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"note" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inward_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" text,
	"returnable" boolean DEFAULT false NOT NULL,
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "inward_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inward_item_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "job_application_counters" (
	"fy" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "job_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"opening_id" uuid,
	"position" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"college_or_company" text DEFAULT '' NOT NULL,
	"applicant_type" text DEFAULT '' NOT NULL,
	"qualification" text DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"cv_file_id" uuid,
	"status" text DEFAULT 'NEW' NOT NULL,
	"status_changed_at" timestamp with time zone,
	"status_changed_by" text,
	"consent_at" timestamp with time zone,
	"came_from" text,
	"moved_from" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "job_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"machine_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"hours" numeric(10, 2) NOT NULL,
	"operator_id" uuid,
	"is_tentative" boolean DEFAULT false NOT NULL,
	"hold_until" date,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone
);

CREATE TABLE "job_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"type" text NOT NULL,
	"message" text NOT NULL,
	"data" jsonb,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "job_files" (
	"job_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	CONSTRAINT "job_files_job_id_file_id_pk" PRIMARY KEY("job_id","file_id")
);

CREATE TABLE "job_openings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"qualification" text DEFAULT '' NOT NULL,
	"experience" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"vacancies" integer,
	"department" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"employment_type" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "job_time_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"booking_id" uuid,
	"machine_id" uuid,
	"operator_id" uuid,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"pause_reason" text
);

CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"status" "job_status" DEFAULT 'TO_PLAN' NOT NULL,
	"hours_needed" numeric(10, 2),
	"promised_date" date,
	"priority" "job_priority" DEFAULT 'NORMAL' NOT NULL,
	"operator_id" uuid,
	"instructions" text,
	"hold_reason" text,
	"done_at" timestamp with time zone,
	"done_note" text,
	"qty_done" text,
	"handed_over_at" date,
	"handed_over_to" text,
	"check_work_done" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_ticket_id_unique" UNIQUE("ticket_id")
);

CREATE TABLE "lab_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"no" integer NOT NULL,
	"reason" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "lab_dept_report_settings" (
	"dept_code" text PRIMARY KEY NOT NULL,
	"email" text,
	"report_format" text DEFAULT 'CONSOLIDATED' NOT NULL,
	"field_choices" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"alternate_signatory_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_feasibility" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"form_date" date NOT NULL,
	"dept_code" text,
	"customer_name" text DEFAULT '' NOT NULL,
	"customer_address" text DEFAULT '' NOT NULL,
	"contact_person" text DEFAULT '' NOT NULL,
	"contact_number" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"technical_requirement" text DEFAULT '' NOT NULL,
	"is_outsourced" boolean DEFAULT false NOT NULL,
	"decision" text DEFAULT '' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"reason_note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"prepared_by" uuid,
	"prepared_by_name" text DEFAULT '' NOT NULL,
	"checked_by" uuid,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_feasibility_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"scope_of_work" text DEFAULT '' NOT NULL,
	"technical_requirement" text DEFAULT '' NOT NULL,
	"capability_available" text DEFAULT '' NOT NULL,
	"capability_details" text DEFAULT '' NOT NULL,
	"capability_specification" text DEFAULT '' NOT NULL,
	"special_requirements" text DEFAULT '' NOT NULL,
	"with_vendor" boolean DEFAULT false NOT NULL,
	"drawing_file_id" uuid
);

CREATE TABLE "lab_forms" (
	"form_key" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"form_no" text,
	"issue_no" text,
	"issue_date" date,
	"amend_no" text,
	"amend_date" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_job_card_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "lab_job_card_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"row_key" text NOT NULL,
	"yes" boolean,
	"remark" text DEFAULT '' NOT NULL,
	"manual_date" date
);

CREATE TABLE "lab_job_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"card_date" date NOT NULL,
	"test_name" text DEFAULT '' NOT NULL,
	"material_spec" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"report_base" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"rework_no" integer DEFAULT 0 NOT NULL,
	"rework_remarks" text,
	"prepared_by" uuid,
	"prepared_by_name" text DEFAULT '' NOT NULL,
	"checked_by" uuid,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_lists" (
	"id" serial PRIMARY KEY NOT NULL,
	"list_key" text NOT NULL,
	"value" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "lab_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);

CREATE TABLE "lab_report_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"amend_no" integer NOT NULL,
	"content" jsonb NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"issued_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"nabl" jsonb
);

CREATE TABLE "lab_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"dept_code" text,
	"sheet_id" uuid,
	"number" text NOT NULL,
	"report_base" text NOT NULL,
	"sample_no" integer NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"content" jsonb NOT NULL,
	"issued_amend_no" integer,
	"inward_no" text,
	"inward_on" date,
	"outward_on" date,
	"tested_by" uuid,
	"tested_by_name" text DEFAULT '' NOT NULL,
	"review_request_id" uuid,
	"edit_request_id" uuid,
	"calibration_note" text,
	"calibration_note_by" text,
	"calibration_note_for" integer,
	"reviewed_by" uuid,
	"reviewed_by_name" text,
	"reviewed_at" timestamp with time zone,
	"authorised_by" uuid,
	"authorised_by_name" text,
	"authorised_at" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"issued_by" uuid,
	"issued_by_name" text,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"disposed_at" timestamp with time zone,
	"disposed_by_name" text,
	"disposal_note" text,
	"reminded_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"report_prefix" text,
	"report_pattern" text DEFAULT '{prefix}/{dept}/{mm}{yy}/{seq4}' NOT NULL,
	"report_scope" text,
	"report_reset" text,
	"sample_retention_months" integer DEFAULT 1 NOT NULL,
	"place_of_issue" text,
	"allow_expired_calibration" boolean DEFAULT true NOT NULL,
	"report_org_name" text,
	"report_support_line" text DEFAULT 'Supported by Govt. of India, Ministry of Commerce & Industry New Delhi, PCMC & MCCIA',
	"report_iso_line" text DEFAULT 'ISO 9001:2015 CERTIFIED',
	"report_phone" text,
	"report_disclaimer" text,
	"report_keeping_text" text,
	"report_sample_condition" text,
	"report_trf_date_label" text,
	"report_logo_file_id" uuid,
	"report_seal_file_id" uuid,
	"report_sign_sample_left" text,
	"report_sign_sample_right" text,
	"report_sign_cons_left" text,
	"report_sign_cons_right" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_sheet_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sheet_id" uuid NOT NULL,
	"table_key" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE "lab_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"test_name" text NOT NULL,
	"header_values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"test_values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"amend_no" integer DEFAULT 0 NOT NULL,
	"tested_by" uuid,
	"tested_by_name" text DEFAULT '' NOT NULL,
	"checked_by" uuid,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_signoffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_key" text NOT NULL,
	"position" smallint NOT NULL,
	"label" text NOT NULL,
	"token" text DEFAULT '' NOT NULL,
	"signature_file_id" uuid
);

CREATE TABLE "lab_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"dept_code" text,
	"is_general" boolean DEFAULT false NOT NULL,
	"form_no" text,
	"issue_no" text,
	"issue_date" date,
	"amend_no" text,
	"amend_date" date,
	"definition" jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lab_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dept_code" text NOT NULL,
	"name" text NOT NULL,
	"standard" text,
	"template_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "lab_ulr_prefixes" (
	"dept_code" text PRIMARY KEY NOT NULL,
	"prefix" text DEFAULT '' NOT NULL
);

CREATE TABLE "lead_counters" (
	"fy" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "lead_customer_types" (
	"lead_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	CONSTRAINT "lead_customer_types_lead_id_type_id_pk" PRIMARY KEY("lead_id","type_id")
);

CREATE TABLE "lead_departments" (
	"lead_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	CONSTRAINT "lead_departments_lead_id_dept_code_pk" PRIMARY KEY("lead_id","dept_code")
);

CREATE TABLE "lead_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"type" text NOT NULL,
	"message" text NOT NULL,
	"data" jsonb,
	"created_by" text DEFAULT 'Demo User' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lead_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"label" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lead_inwards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"number" text NOT NULL,
	"received_on" date NOT NULL,
	"received_by" uuid,
	"received_by_name" text NOT NULL,
	"file_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"note" text,
	"items" jsonb NOT NULL,
	"returned_on" date,
	"returned_by_name" text,
	"inward_entry_id" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "lead_services" (
	"lead_id" uuid NOT NULL,
	"service_id" integer NOT NULL,
	CONSTRAINT "lead_services_lead_id_service_id_pk" PRIMARY KEY("lead_id","service_id")
);

CREATE TABLE "lead_tags" (
	"lead_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "lead_tags_lead_id_tag_id_pk" PRIMARY KEY("lead_id","tag_id")
);

CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"title" text NOT NULL,
	"customer_id" uuid,
	"company_name" text NOT NULL,
	"contact_name" text NOT NULL,
	"designation" text,
	"phone" text,
	"email" text,
	"city" text,
	"category" "company_category",
	"is_mccia_member" boolean,
	"mccia_membership_id" text,
	"source_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"expected_value" bigint,
	"expected_close_date" date,
	"assigned_to" uuid,
	"notes" text,
	"lost_reason_id" uuid,
	"lost_note" text,
	"won_at" timestamp with time zone,
	"lost_at" timestamp with time zone,
	"stage_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"website_ref" text,
	"website_topic" text,
	"website_details" jsonb,
	"consent_at" timestamp with time zone,
	"came_from" text,
	"website_nudged_at" timestamp with time zone,
	"company_id" uuid,
	"contact_id" uuid,
	"senior_contact_id" uuid,
	"enquiry_date" date,
	"pending_details" text,
	"source_other_reason" text,
	"customer_type_other" text,
	"confirmation_kind" text,
	"confirmation_note" text,
	"confirmed_at" timestamp with time zone,
	"po_number" text,
	"po_date" date,
	"po_amount" numeric(14, 2),
	"po_file_id" uuid,
	"po_recorded_by" uuid,
	"po_query" text,
	"po_query_settled_at" timestamp with time zone,
	"po_query_note" text,
	"is_outsourced" boolean DEFAULT false NOT NULL,
	"outsourced_reason" text,
	"outsourced_detail" text,
	"outsourced_at" timestamp with time zone,
	"outsourced_by" uuid,
	"project_stage_id" uuid,
	"project_started_at" timestamp with time zone,
	"project_closed_at" timestamp with time zone,
	"trf_sent_on" date,
	"trf_received_on" date,
	"trf_reminded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "machine_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"machine_id" uuid NOT NULL,
	"type" "machine_block_type" NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"note" text,
	"inv_document_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "machine_services" (
	"machine_id" uuid NOT NULL,
	"service_id" integer NOT NULL,
	CONSTRAINT "machine_services_machine_id_service_id_pk" PRIMARY KEY("machine_id","service_id")
);

CREATE TABLE "machines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"dept_code" text NOT NULL,
	"location" text,
	"make_model" text,
	"key_specs" text,
	"test_standards" text,
	"nabl_accredited" boolean DEFAULT false NOT NULL,
	"status" "machine_status" DEFAULT 'AVAILABLE' NOT NULL,
	"parallel_jobs" integer DEFAULT 1 NOT NULL,
	"runs_nonstop" boolean DEFAULT false NOT NULL,
	"operator_must_stay" boolean DEFAULT false NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mnt_amc_machines" (
	"amc_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	CONSTRAINT "mnt_amc_machines_amc_id_equipment_id_pk" PRIMARY KEY("amc_id","equipment_id")
);

CREATE TABLE "mnt_amc_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"amc_id" uuid NOT NULL,
	"visited_on" date NOT NULL,
	"done" text NOT NULL,
	"report_file_id" uuid,
	"created_by" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mnt_amcs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_no" text DEFAULT '' NOT NULL,
	"vendor_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"frequency" text DEFAULT 'QUARTERLY' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"amount" numeric(14, 2),
	"file_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_amcs_range_check" CHECK ("mnt_amcs"."ends_on" >= "mnt_amcs"."starts_on"),
	CONSTRAINT "mnt_amcs_frequency_check" CHECK ("mnt_amcs"."frequency" in ('MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'ON_CALL')),
	CONSTRAINT "mnt_amcs_status_check" CHECK ("mnt_amcs"."status" in ('ACTIVE', 'CANCELLED'))
);

CREATE TABLE "mnt_calibrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"calibrated_on" date NOT NULL,
	"next_due_on" date NOT NULL,
	"interval_months" integer NOT NULL,
	"due_manual" boolean DEFAULT false NOT NULL,
	"due_reason" text,
	"agency_vendor_id" uuid,
	"agency_name" text DEFAULT '' NOT NULL,
	"certificate_no" text DEFAULT '' NOT NULL,
	"nabl_ref" text DEFAULT '' NOT NULL,
	"certificate_file_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"voided_by_name" text,
	"created_by" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_calibrations_due_check" CHECK ("mnt_calibrations"."next_due_on" >= "mnt_calibrations"."calibrated_on"),
	CONSTRAINT "mnt_calibrations_void_check" CHECK (("mnt_calibrations"."voided_at" is null) = ("mnt_calibrations"."void_reason" is null))
);

CREATE TABLE "mnt_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "mnt_downtime" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"reason" text NOT NULL,
	"request_id" uuid,
	"created_by" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	"ended_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_downtime_range_check" CHECK ("mnt_downtime"."ends_at" is null or "mnt_downtime"."ends_at" >= "mnt_downtime"."starts_at")
);

CREATE TABLE "mnt_equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" text NOT NULL,
	"name" text NOT NULL,
	"dept_code" text NOT NULL,
	"make_model" text DEFAULT '' NOT NULL,
	"serial_no" text DEFAULT '' NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'IN_SERVICE' NOT NULL,
	"purchase_date" date,
	"facility_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"photo_file_id" uuid,
	"needs_calibration" boolean DEFAULT true NOT NULL,
	"interval_months" integer,
	"last_calibrated_on" date,
	"next_due_on" date,
	"due_manual" boolean DEFAULT false NOT NULL,
	"due_reason" text,
	"retired_at" timestamp with time zone,
	"retired_reason" text,
	"retired_by_name" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_equipment_status_check" CHECK ("mnt_equipment"."status" in ('IN_SERVICE', 'UNDER_MAINTENANCE', 'OUT_OF_CALIBRATION', 'RETIRED')),
	CONSTRAINT "mnt_equipment_interval_check" CHECK ("mnt_equipment"."interval_months" is null or ("mnt_equipment"."interval_months" >= 1 and "mnt_equipment"."interval_months" <= 120))
);

CREATE TABLE "mnt_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"reason" text,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "mnt_pm_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"title" text NOT NULL,
	"every_n" integer NOT NULL,
	"unit" text DEFAULT 'MONTHS' NOT NULL,
	"next_due_on" date NOT NULL,
	"last_done_on" date,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_pm_schedules_every_check" CHECK ("mnt_pm_schedules"."every_n" >= 1 and "mnt_pm_schedules"."every_n" <= 999),
	CONSTRAINT "mnt_pm_schedules_unit_check" CHECK ("mnt_pm_schedules"."unit" in ('DAYS', 'MONTHS'))
);

CREATE TABLE "mnt_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_no" text NOT NULL,
	"equipment_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	"kind" text DEFAULT 'BREAKDOWN' NOT NULL,
	"problem" text NOT NULL,
	"urgency" text DEFAULT 'NORMAL' NOT NULL,
	"noticed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"machine_down" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"raised_by" uuid,
	"raised_by_name" text DEFAULT '' NOT NULL,
	"assigned_to" uuid,
	"assigned_to_name" text,
	"assigned_at" timestamp with time zone,
	"action_taken" text DEFAULT '' NOT NULL,
	"parts_used" text DEFAULT '' NOT NULL,
	"vendor_id" uuid,
	"vendor_name" text DEFAULT '' NOT NULL,
	"fixed_at" timestamp with time zone,
	"closed_by_name" text,
	"cancel_reason" text,
	"pm_schedule_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_requests_kind_check" CHECK ("mnt_requests"."kind" in ('BREAKDOWN', 'MAINTENANCE', 'PREVENTIVE')),
	CONSTRAINT "mnt_requests_urgency_check" CHECK ("mnt_requests"."urgency" in ('LOW', 'NORMAL', 'URGENT')),
	CONSTRAINT "mnt_requests_status_check" CHECK ("mnt_requests"."status" in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'))
);

CREATE TABLE "mnt_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"equipment_id_pattern" text DEFAULT '' NOT NULL,
	"request_prefix" text DEFAULT 'MR' NOT NULL,
	"default_interval_months" integer DEFAULT 12 NOT NULL,
	"calibration_lead_days" integer DEFAULT 30 NOT NULL,
	"amc_lead_days" integer DEFAULT 30 NOT NULL,
	"pm_lead_days" integer DEFAULT 7 NOT NULL,
	"hard_block_policy" text DEFAULT 'WARN' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mnt_settings_one_row" CHECK ("mnt_settings"."id" = 1),
	CONSTRAINT "mnt_settings_policy_check" CHECK ("mnt_settings"."hard_block_policy" in ('OFF', 'WARN', 'BLOCK'))
);

CREATE TABLE "org_leaders" (
	"position" text NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "org_leaders_position_user_id_pk" PRIMARY KEY("position","user_id")
);

CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"tds_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tds_section" text,
	"tds_certificate" text,
	"paid_on" date NOT NULL,
	"mode" "payment_mode" NOT NULL,
	"reference" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_challan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"challan_id" uuid NOT NULL,
	"description" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" text,
	"out_item_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "project_challans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"number" text NOT NULL,
	"challan_date" date NOT NULL,
	"vendor_id" uuid,
	"vendor_name" text NOT NULL,
	"purpose" text,
	"expected_return_on" date,
	"out_challan_id" uuid,
	"order_id" uuid,
	"pcs_id" uuid,
	"no_order_reason" text,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"note" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_columns" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "project_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "project_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"number" text NOT NULL,
	"delivered_on" date NOT NULL,
	"sent_by" uuid,
	"sent_by_name" text NOT NULL,
	"items_note" text,
	"note" text,
	"sent_with" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"summary" text NOT NULL,
	"reason" text,
	"promise_date" date,
	"data" jsonb
);

CREATE TABLE "project_plan_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"facility_id" uuid,
	"facility_name" text NOT NULL,
	"activity" text NOT NULL,
	"plan_date" date NOT NULL,
	"starts_at" time,
	"ends_at" time,
	"note" text,
	"status" text DEFAULT 'PLANNED' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_plan_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"round_no" integer DEFAULT 1 NOT NULL,
	"held_on" date NOT NULL,
	"note" text NOT NULL,
	"email_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	"started_at" timestamp with time zone,
	"started_by" uuid,
	"started_by_name" text,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"ended_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_settings" (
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
	CONSTRAINT "project_settings_one_row" CHECK ("project_settings"."id" = 1)
);

CREATE TABLE "project_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"color" text DEFAULT 'grey' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"path" text DEFAULT 'ALL' NOT NULL,
	"owner_level" smallint,
	"owner_levels" smallint[] DEFAULT '{}'::smallint[] NOT NULL,
	"owner_user_id" uuid,
	"board_column" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"done_by" uuid,
	"done_by_name" text,
	"done_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "project_vendor_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"challan_id" uuid,
	"grn_id" uuid,
	"added_by" uuid,
	"added_by_name" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_reason" text
);

CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"quotation_id" uuid,
	"company_id" uuid,
	"ref" text NOT NULL,
	"dept_code" text,
	"is_outsourced" boolean DEFAULT false NOT NULL,
	"owner_user_id" uuid,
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
	"current_stage_id" uuid,
	"opened_by" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"po_number" text NOT NULL,
	"po_date" date NOT NULL,
	"po_amount" numeric(14, 2) NOT NULL,
	"file_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "quotation_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"quotation_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"service_id" integer,
	"dept_code" text,
	"description" text NOT NULL,
	"unit_type" "unit_type",
	"unit_label" text NOT NULL,
	"hours" numeric(12, 3),
	"samples" integer,
	"cc_per_part" numeric(12, 3),
	"parts" integer,
	"billable_qty" numeric(14, 3) NOT NULL,
	"list_rate" numeric(14, 2) NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"final_rate" numeric(14, 2) NOT NULL,
	"is_custom_rate" boolean DEFAULT false NOT NULL,
	"is_custom_item" boolean DEFAULT false NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"notes" text,
	"facility" text,
	"unit_code" text,
	"rate_source" text,
	"rate_kind" text,
	"authorised_rate" numeric(14, 2),
	"pcs_id" uuid,
	"vendor_price" numeric(14, 2),
	"hsn_sac" text
);

CREATE TABLE "quotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"customer_id" uuid NOT NULL,
	"customer_snapshot" jsonb NOT NULL,
	"price_type" text NOT NULL,
	"member_discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"gst_pct" numeric(5, 2) DEFAULT '18' NOT NULL,
	"subject" text NOT NULL,
	"quote_date" date NOT NULL,
	"valid_until" date NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"discount_total" numeric(14, 2) NOT NULL,
	"taxable_value" numeric(14, 2) NOT NULL,
	"cgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"sgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"igst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"round_off" numeric(14, 2) DEFAULT '0' NOT NULL,
	"grand_total" numeric(14, 2) NOT NULL,
	"status" "quotation_status" DEFAULT 'DRAFT' NOT NULL,
	"notes" text,
	"terms" text NOT NULL,
	"lead_id" uuid,
	"layout" text DEFAULT 'STANDARD' NOT NULL,
	"company_id" uuid,
	"contact_id" uuid,
	"dept_code" text,
	"company_snapshot" jsonb,
	"sac_code" text,
	"lead_time_days" integer,
	"tax_rate" numeric(5, 2),
	"rate_kind" text,
	"tax_total" numeric(14, 2) DEFAULT 0 NOT NULL,
	"ref_email_subject" text,
	"ref_email_date" date,
	"kind_attention" text,
	"contact_details" text,
	"contact_email" text,
	"payment_term_id" uuid,
	"payment_terms_text" text,
	"terms_overridden" boolean DEFAULT false NOT NULL,
	"discount_kinds" text[] DEFAULT '{}'::text[] NOT NULL,
	"special_discount_pct" numeric(5, 2),
	"witness_pct" numeric(5, 2),
	"witness_base" text,
	"witness_charge" numeric(14, 2) DEFAULT 0 NOT NULL,
	"rev_label" text DEFAULT '' NOT NULL,
	"revision_no" integer DEFAULT 0 NOT NULL,
	"approval_state" text DEFAULT 'NONE' NOT NULL,
	"approval_request_id" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"deleted_at" timestamp with time zone,
	"sent_on" date,
	"follow_up_reminded_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "quote_counters" (
	"fy" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "quote_dept_settings" (
	"dept_code" text PRIMARY KEY NOT NULL,
	"terms" text,
	"trf_intro" text,
	"trf_extra_questions" text
);

CREATE TABLE "quote_discount_kinds" (
	"key" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"pct" numeric(5, 2),
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "quote_facilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dept_code" text NOT NULL,
	"name" text NOT NULL,
	"rate_per_hour" numeric(14, 2),
	"rate_msme" numeric(14, 2),
	"unit_code" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"machine_code" text,
	"calibration_due_on" date
);

CREATE TABLE "quote_negotiations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL,
	"lead_id" uuid,
	"round_no" integer DEFAULT 1 NOT NULL,
	"held_on" date NOT NULL,
	"note" text NOT NULL,
	"email_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "quote_rate_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"title" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"note" text,
	"file_id" uuid,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"request_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "quote_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"dept_code" text,
	"facility" text NOT NULL,
	"rate_per_hour" numeric(14, 2) NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"note" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"request_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "quote_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"no" integer DEFAULT 0 NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'APPLIED' NOT NULL,
	"reason" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"email_id" uuid,
	"email_file_id" uuid,
	"po_file_id" uuid,
	"request_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "quote_signoffs" (
	"position" smallint PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"token" text NOT NULL,
	"signature_file_id" uuid
);

CREATE TABLE "role_permissions" (
	"role_id" integer NOT NULL,
	"permission" text NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_pk" PRIMARY KEY("role_id","permission")
);

CREATE TABLE "roles" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"scope_own_departments" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"authority_level" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_name_unique" UNIQUE("name")
);

CREATE TABLE "sales_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sales_order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"description" text NOT NULL,
	"hsn_sac" text DEFAULT '' NOT NULL,
	"due_on" date NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"uom" text DEFAULT '' NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"gst_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"taxable" numeric(14, 2) NOT NULL,
	"tax" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL
);

CREATE TABLE "sales_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"so_date" date NOT NULL,
	"quotation_id" uuid NOT NULL,
	"revision_id" uuid,
	"project_id" uuid,
	"company_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	"bill_to" jsonb NOT NULL,
	"ship_to" jsonb NOT NULL,
	"place_of_supply_code" text DEFAULT '' NOT NULL,
	"tax_mode" text DEFAULT 'CGST_SGST' NOT NULL,
	"kind_attention" text DEFAULT '' NOT NULL,
	"payment_terms" text DEFAULT '' NOT NULL,
	"delivery_terms" text DEFAULT '' NOT NULL,
	"other_reference" text DEFAULT '' NOT NULL,
	"dispatch_through" text DEFAULT '' NOT NULL,
	"destination" text DEFAULT '' NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"po_number" text DEFAULT '' NOT NULL,
	"po_date" date,
	"po_amount" numeric(14, 2),
	"po_file_id" uuid,
	"purchase_order_id" uuid,
	"po_history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subtotal" numeric(14, 2) DEFAULT '0' NOT NULL,
	"discount_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"taxable_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"cgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"sgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"igst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"round_off" numeric(14, 2) DEFAULT '0' NOT NULL,
	"grand_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_request_id" uuid,
	"override_reason" text,
	"override_by" uuid,
	"override_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_orders_status_ck" CHECK ("sales_orders"."status" IN ('DRAFT', 'CONFIRMED', 'CANCELLED')),
	CONSTRAINT "sales_orders_tax_mode_ck" CHECK ("sales_orders"."tax_mode" IN ('CGST_SGST', 'IGST'))
);

CREATE TABLE "services" (
	"id" serial PRIMARY KEY NOT NULL,
	"dept_code" text NOT NULL,
	"name" text NOT NULL,
	"unit_type" "unit_type" NOT NULL,
	"unit_label" text NOT NULL,
	"rate_msme" numeric(14, 2) NOT NULL,
	"rate_oem" numeric(14, 2) NOT NULL,
	"effective_from" date NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"setup_minutes" integer,
	"minutes_per_unit" numeric(10, 2),
	"no_materials_needed" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"org_name" text NOT NULL,
	"org_address" text NOT NULL,
	"org_gstin" text NOT NULL,
	"org_phone" text NOT NULL,
	"org_email" text NOT NULL,
	"logo_url" text,
	"show_org_name" boolean DEFAULT true NOT NULL,
	"disabled_modules" text[] DEFAULT '{}'::text[] NOT NULL,
	"known_modules" text[] DEFAULT '{}'::text[] NOT NULL,
	"emergency_receipt_limit" integer DEFAULT 5000 NOT NULL,
	"certificate_alert_days" integer DEFAULT 30 NOT NULL,
	"quote_number_pattern" text DEFAULT '{prefix}/{dept}/{mm}{yy}/{seq}' NOT NULL,
	"quote_number_prefix" text DEFAULT '' NOT NULL,
	"quote_counter_scope" text,
	"quote_counter_reset" text,
	"quote_iso_line" text DEFAULT '' NOT NULL,
	"quote_letterhead" text DEFAULT '' NOT NULL,
	"quote_website" text DEFAULT '' NOT NULL,
	"quote_registered_office" text DEFAULT '' NOT NULL,
	"quote_cin" text DEFAULT '' NOT NULL,
	"quote_cheque_payee" text DEFAULT '' NOT NULL,
	"quote_sac_code" text DEFAULT '' NOT NULL,
	"quote_signoff_mode" text DEFAULT 'APPROVERS' NOT NULL,
	"quote_tax_rate" numeric(5, 2),
	"quote_lead_time_days" integer,
	"quote_max_discount_pct" numeric(5, 2),
	"quote_witness_pct" numeric(5, 2) DEFAULT '10',
	"quote_witness_base" text DEFAULT 'AFTER_DISCOUNT' NOT NULL,
	"quote_default_terms" text DEFAULT '' NOT NULL,
	"trf_reminder_days" integer,
	"trf_terms" text DEFAULT '' NOT NULL,
	"nda_template_file_id" uuid,
	"crm_m3_defaults_at" timestamp with time zone,
	"meals_admin_url" text,
	"meals_scanner_url" text,
	"member_discount_pct" numeric(5, 2) DEFAULT '10' NOT NULL,
	"apply_discount_to_non_msme" boolean DEFAULT true NOT NULL,
	"gst_pct" numeric(5, 2) DEFAULT '18' NOT NULL,
	"home_state_code" text DEFAULT '27' NOT NULL,
	"quote_validity_days" integer DEFAULT 30 NOT NULL,
	"quote_prefix" text DEFAULT 'ACDRI/QT' NOT NULL,
	"default_terms" text NOT NULL,
	"ticket_prefix" text DEFAULT 'ACDRI/TK' NOT NULL,
	"default_credit_days" integer DEFAULT 30 NOT NULL,
	"whatsapp_template" text DEFAULT 'Dear {contact_name}, this is a gentle reminder from {org_name}. Invoice {invoice_no} dated {invoice_date} for ₹{amount_due} is due on {due_date}. Kindly arrange the payment. Thank you.' NOT NULL,
	"email_subject_template" text DEFAULT 'Payment reminder: Invoice {invoice_no} from {org_name}' NOT NULL,
	"email_body_template" text DEFAULT 'Dear {contact_name},

This is a gentle reminder that Invoice {invoice_no} dated {invoice_date} for ₹{amount_due} from {org_name} is due on {due_date}.

Kindly arrange the payment at the earliest. If it has already been made, please share the payment reference so we can update our records.

Thank you.

Accounts Team
{org_name}' NOT NULL,
	"lead_prefix" text DEFAULT 'ACDRI/EN' NOT NULL,
	"lead_whatsapp_template" text DEFAULT 'Dear {contact_name}, thank you for your enquiry with {org_name} about {enquiry_title}. We will be happy to help. Please let us know a convenient time to discuss.' NOT NULL,
	"lead_email_subject_template" text DEFAULT 'Your enquiry with {org_name}: {enquiry_title}' NOT NULL,
	"lead_email_body_template" text DEFAULT 'Dear {contact_name},

Thank you for your enquiry with {org_name} about {enquiry_title}.

We will be happy to help {company}. Please let us know a convenient time to discuss your requirement, or reply to this email with any drawings or details.

Thank you.

{org_name}' NOT NULL,
	"quote_created_move_to_stage_id" uuid,
	"inv_in_prefix" text DEFAULT 'ACDRI/IN' NOT NULL,
	"inv_out_prefix" text DEFAULT 'ACDRI/OUT' NOT NULL,
	"inv_adj_prefix" text DEFAULT 'ACDRI/ADJ' NOT NULL,
	"inv_item_prefix" text DEFAULT 'ITM' NOT NULL,
	"inv_expiry_warning_days" integer DEFAULT 30 NOT NULL,
	"inv_avg_use_days" integer DEFAULT 90 NOT NULL,
	"inv_safety_days" integer DEFAULT 7 NOT NULL,
	"inv_default_lead_time_days" integer DEFAULT 14 NOT NULL,
	"inv_price_rise_alert_pct" integer DEFAULT 10 NOT NULL,
	"inv_material_share_alert_pct" integer DEFAULT 40 NOT NULL,
	"inv_order_whatsapp_template" text DEFAULT 'Dear {contact_name},

Please send the following items to {org_name}:
{items}

Kindly confirm the rates and delivery date. Thank you.' NOT NULL,
	"inv_order_email_subject_template" text DEFAULT 'Order from {org_name} ({date})' NOT NULL,
	"inv_order_email_body_template" text DEFAULT 'Dear {contact_name},

Please supply the following items to {org_name}:

{items}

Kindly confirm the rates and the delivery date. Please mention our order date on the bill.

Thank you.

Stores, {org_name}' NOT NULL,
	"working_days" integer[] DEFAULT '{1,2,3,4,5,6}'::integer[] NOT NULL,
	"shift_start" text DEFAULT '09:00' NOT NULL,
	"shift_end" text DEFAULT '18:00' NOT NULL,
	"break_start" text DEFAULT '13:00',
	"break_end" text DEFAULT '13:30',
	"tentative_hold_days" integer DEFAULT 7 NOT NULL,
	"overrun_warning_pct" integer DEFAULT 50 NOT NULL,
	"activity_keep_months" integer DEFAULT 24 NOT NULL,
	"sign_in_keep_days" integer DEFAULT 90 NOT NULL,
	"actual_vs_quoted_alert_pct" integer DEFAULT 10 NOT NULL,
	"max_machines_per_person" integer DEFAULT 4 NOT NULL,
	"ready_whatsapp_template" text DEFAULT 'Dear {contact_name},

Your job {job_no} ({service}) for {company} is ready. Please let us know when you would like to collect it, or if you need the report sent first.

Thank you,
{org_name}' NOT NULL,
	"website_ack_enabled" boolean DEFAULT true NOT NULL,
	"website_ack_subject" text DEFAULT 'We have received your enquiry ({reference})' NOT NULL,
	"website_ack_body" text DEFAULT 'Dear {contact_name},

Thank you for contacting {org_name} about {topic}.

We have received your enquiry. Your reference is {reference}. Please quote it if you write or call us.

Our team will get back to you soon.

{org_name}' NOT NULL,
	"website_stage_emails_enabled" boolean DEFAULT false NOT NULL,
	"website_stage_subject" text DEFAULT 'Update on your enquiry {reference}' NOT NULL,
	"website_stage_body" text DEFAULT 'Dear {contact_name},

Your enquiry {reference} with {org_name} about {topic} is now: {stage}.

If you have any questions, please reply to this email or call us.

{org_name}' NOT NULL,
	"website_nudge_enabled" boolean DEFAULT true NOT NULL,
	"website_nudge_hours" integer DEFAULT 48 NOT NULL,
	"venue_payment_mode" text DEFAULT 'AT_BOOKING' NOT NULL,
	"venue_pencil_hold_hours" integer DEFAULT 48 NOT NULL,
	"venue_pencil_remind_hours" integer DEFAULT 24 NOT NULL,
	"venue_checkout_hold_minutes" integer DEFAULT 15 NOT NULL,
	"venue_deposit_min_pct" integer DEFAULT 50 NOT NULL,
	"venue_balance_due_days" integer DEFAULT 7 NOT NULL,
	"venue_approval_pay_days" integer DEFAULT 3 NOT NULL,
	"venue_security_refund_days" integer DEFAULT 7 NOT NULL,
	"venue_event_reminder_days" integer DEFAULT 2 NOT NULL,
	"venue_refund_slabs" jsonb DEFAULT '[{"minDays":30,"pct":90},{"minDays":15,"pct":50},{"minDays":0,"pct":0}]'::jsonb NOT NULL,
	"venue_terms" text DEFAULT '' NOT NULL,
	"venue_booking_prefix" text DEFAULT 'VB' NOT NULL,
	"venue_team_email" text,
	"venue_emails" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"venue_online_payments" boolean DEFAULT false NOT NULL,
	"venue_request_hold_days" integer DEFAULT 3 NOT NULL,
	"venue_bank_account_name" text,
	"venue_bank_name" text,
	"venue_bank_branch" text,
	"venue_bank_account_no" text,
	"venue_bank_ifsc" text,
	"venue_upi_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "shared_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"dept_codes" text[] DEFAULT '{}'::text[] NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "shared_devices_token_hash_unique" UNIQUE("token_hash")
);

CREATE TABLE "sign_in_attempts" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text,
	"ip" text,
	"success" boolean NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "ticket_counters" (
	"fy" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "ticket_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticket_id" uuid NOT NULL,
	"type" text NOT NULL,
	"message" text NOT NULL,
	"data" jsonb,
	"created_by" text DEFAULT 'Demo User' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"quotation_id" uuid NOT NULL,
	"quotation_item_id" integer NOT NULL,
	"customer_id" uuid NOT NULL,
	"snapshot" jsonb NOT NULL,
	"list_amount" numeric(14, 2) NOT NULL,
	"discount_amount" numeric(14, 2) NOT NULL,
	"taxable_value" numeric(14, 2) NOT NULL,
	"cgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"sgst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"igst" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total_amount" numeric(14, 2) NOT NULL,
	"stage" "ticket_stage" DEFAULT 'WAITING_PO' NOT NULL,
	"stage_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"po_id" uuid,
	"invoice_id" uuid,
	"cancel_reason" text,
	"auto_cancelled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "trf_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"dept_code" text,
	"data" jsonb NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "trf_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trf_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);

CREATE TABLE "user_departments" (
	"user_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	CONSTRAINT "user_departments_user_id_dept_code_pk" PRIMARY KEY("user_id","dept_code")
);

CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_id" integer NOT NULL,
	CONSTRAINT "user_roles_user_id_role_id_pk" PRIMARY KEY("user_id","role_id")
);

CREATE TABLE "vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"address" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "venue_booking_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"booking_id" uuid NOT NULL,
	"type" text NOT NULL,
	"message" text NOT NULL,
	"by" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "venue_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"code" text NOT NULL,
	"hall_id" uuid NOT NULL,
	"source" text NOT NULL,
	"payment_choice" text NOT NULL,
	"status" text NOT NULL,
	"event_start" date NOT NULL,
	"event_end" date NOT NULL,
	"blocked_start" date NOT NULL,
	"blocked_end" date NOT NULL,
	"tier_hours" integer,
	"start_time" text,
	"end_time" text,
	"internal" boolean DEFAULT false NOT NULL,
	"meal_included" boolean DEFAULT false NOT NULL,
	"rate_kind" text DEFAULT 'STANDARD' NOT NULL,
	"event_name" text NOT NULL,
	"event_description" text,
	"expo_type" text,
	"layout" text,
	"guests" integer,
	"needs" text,
	"daily_schedule" jsonb,
	"customer_id" uuid,
	"company_name" text NOT NULL,
	"gstin" text,
	"company_address" text,
	"company_state" text,
	"pincode" text,
	"contact_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"price_lines" jsonb NOT NULL,
	"subtotal_paise" bigint NOT NULL,
	"gst_pct" numeric(5, 2) NOT NULL,
	"gst_paise" bigint NOT NULL,
	"security_deposit_paise" bigint DEFAULT 0 NOT NULL,
	"total_paise" bigint NOT NULL,
	"amount_paid_paise" bigint DEFAULT 0 NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"pencil_expires_at" timestamp with time zone,
	"pay_by_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"declined_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"refund_due_paise" bigint,
	"completed_at" timestamp with time zone,
	"released_by_booking_id" uuid,
	"security_refunded_at" timestamp with time zone,
	"expiring_sent_at" timestamp with time zone,
	"balance_reminder_at" timestamp with time zone,
	"event_reminder_at" timestamp with time zone,
	"notes" text,
	"created_by" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_bookings_rate_kind_check" CHECK ("venue_bookings"."rate_kind" in ('STANDARD', 'EXHIBITION'))
);

CREATE TABLE "venue_counters" (
	"fy" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "venue_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hall_id" uuid NOT NULL,
	"date" date NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"reason" text,
	"price_paise" bigint,
	"tier_prices" jsonb,
	"price_note" text,
	"booking_id" uuid,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "venue_hall_images" (
	"hall_id" uuid PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "venue_halls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"capacity" integer,
	"area" text,
	"description" text,
	"layouts" text[] DEFAULT '{}'::text[] NOT NULL,
	"amenities" text[] DEFAULT '{}'::text[] NOT NULL,
	"hall_type" text DEFAULT 'standard' NOT NULL,
	"pricing_mode" text DEFAULT 'day' NOT NULL,
	"day_price_paise" bigint,
	"exhibition_day_price_paise" bigint,
	"setup_day_price_paise" bigint,
	"hourly_tiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"open_from" text DEFAULT '08:00' NOT NULL,
	"open_to" text DEFAULT '20:00' NOT NULL,
	"gst_pct" numeric(5, 2) DEFAULT '18' NOT NULL,
	"security_deposit_paise" bigint DEFAULT 0 NOT NULL,
	"pencil_allowed" boolean DEFAULT true NOT NULL,
	"part_of_hall_id" uuid,
	"show_on_website" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"rate_note" text,
	"image_url" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "venue_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"method" text NOT NULL,
	"status" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"razorpay_order_id" text,
	"razorpay_payment_id" text,
	"reference" text,
	"note" text,
	"paid_at" timestamp with time zone,
	"recorded_by" text,
	"recorded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "venue_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"payment_id" uuid,
	"amount_paise" bigint NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"method" text NOT NULL,
	"status" text NOT NULL,
	"razorpay_refund_id" text,
	"reference" text,
	"created_by" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);

CREATE TABLE "website_files" (
	"token" text PRIMARY KEY NOT NULL,
	"file_id" uuid NOT NULL,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "website_routes" (
	"service_id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"dept_code" text,
	"assignee_id" uuid,
	"notify_email" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pa_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"doc_type" text NOT NULL,
	"file_name" text NOT NULL,
	"blob_pathname" text NOT NULL,
	"blob_url" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pa_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_id" uuid,
	"refund_id" uuid,
	"vendor_request_id" uuid,
	"action" text NOT NULL,
	"actor" text NOT NULL,
	"actor_user_id" uuid,
	"ip_address" text,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pa_authorities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"employee_id" uuid,
	"is_executive" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pa_branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"erp_id" uuid,
	CONSTRAINT "pa_branches_org_name" UNIQUE("org_id","name"),
	CONSTRAINT "pa_branches_org_erp" UNIQUE("org_id","erp_id")
);

CREATE TABLE "pa_cash_voucher_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"description" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"bill_no" text,
	"bill_date" date,
	"attachment_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pa_departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"head_employee_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"erp_code" text,
	CONSTRAINT "pa_departments_org_name" UNIQUE("org_id","name"),
	CONSTRAINT "pa_departments_org_erp" UNIQUE("org_id","erp_code")
);

CREATE TABLE "pa_designations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"erp_id" uuid,
	CONSTRAINT "pa_designations_org_name" UNIQUE("org_id","name"),
	CONSTRAINT "pa_designations_org_erp" UNIQUE("org_id","erp_id")
);

CREATE TABLE "pa_document_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_type" text NOT NULL,
	"doc_type" text NOT NULL,
	"label" text NOT NULL,
	"min_count" integer DEFAULT 0 NOT NULL,
	"max_count" integer DEFAULT 1 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pa_document_rules_uq" UNIQUE("org_id","request_type","doc_type")
);

CREATE TABLE "pa_employee_authorities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"authority_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "pa_employee_authorities_uq" UNIQUE("employee_id","authority_id")
);

CREATE TABLE "pa_employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"email" text,
	"department_id" uuid,
	"branch_id" uuid,
	"designation_id" uuid,
	"reporting_manager_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	"app_user_id" uuid,
	CONSTRAINT "pa_employees_org_user" UNIQUE("org_id","app_user_id")
);

CREATE TABLE "pa_member_roles" (
	"org_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"scope_value" text,
	CONSTRAINT "pa_member_roles_member_id_role_id_pk" PRIMARY KEY("member_id","role_id")
);

CREATE TABLE "pa_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"list_key" text NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "pa_options_uq" UNIQUE("org_id","list_key","value")
);

CREATE TABLE "pa_org_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"app_user_id" uuid NOT NULL,
	"employee_id" uuid,
	"authority_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_org_members_uq" UNIQUE("org_id","app_user_id")
);

CREATE TABLE "pa_organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"email" text,
	"phone" text,
	"gstin" text,
	"logo_url" text,
	"letterhead_title" text,
	"form_number" text,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_organizations_code_unique" UNIQUE("code")
);

CREATE TABLE "pa_payment_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"remarks" text NOT NULL,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pa_refund_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"serial_no" text NOT NULL,
	"financial_year" text NOT NULL,
	"request_date" date NOT NULL,
	"submitted_by_name" text NOT NULL,
	"submitted_by_email" text NOT NULL,
	"submitted_by_department" text NOT NULL,
	"branch" text NOT NULL,
	"recommending_authority" text NOT NULL,
	"authority_id" uuid,
	"payee_name" text NOT NULL,
	"payee_address" text,
	"payee_contact_person" text,
	"payee_contact_phone" text,
	"payee_email" text,
	"payee_gstin" text,
	"payee_udyam_number" text,
	"basic_amount" numeric(14, 2) NOT NULL,
	"gst_amount" numeric(14, 2) NOT NULL,
	"total_amount" numeric(14, 2) NOT NULL,
	"nature_of_expenditure" text NOT NULL,
	"from_date" date NOT NULL,
	"bank_name" text,
	"beneficiary_name" text,
	"bank_account_no" text,
	"bank_ifsc" text,
	"enclosures" text,
	"special_remarks" text,
	"documents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"submitted_by_member_id" uuid,
	"workflow_id" uuid,
	"stage_plan" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_refund_requests_serial_uq" UNIQUE("org_id","serial_no"),
	CONSTRAINT "pa_refund_basic_check" CHECK ("pa_refund_requests"."basic_amount" >= 0),
	CONSTRAINT "pa_refund_gst_check" CHECK ("pa_refund_requests"."gst_amount" >= 0),
	CONSTRAINT "pa_refund_total_positive_check" CHECK ("pa_refund_requests"."total_amount" > 0),
	CONSTRAINT "pa_refund_total_matches_check" CHECK ("pa_refund_requests"."total_amount" = "pa_refund_requests"."basic_amount" + "pa_refund_requests"."gst_amount"),
	CONSTRAINT "pa_refund_from_date_check" CHECK ("pa_refund_requests"."from_date" <= "pa_refund_requests"."request_date"),
	CONSTRAINT "pa_refund_ifsc_check" CHECK ("pa_refund_requests"."bank_ifsc" is null or "pa_refund_requests"."bank_ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
	CONSTRAINT "pa_refund_gstin_check" CHECK ("pa_refund_requests"."payee_gstin" is null or "pa_refund_requests"."payee_gstin" ~ '^[0-9A-Z]{15}$'),
	CONSTRAINT "pa_refund_documents_check" CHECK (jsonb_typeof("pa_refund_requests"."documents") = 'array')
);

CREATE TABLE "pa_refund_review_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"refund_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"decision" text NOT NULL,
	"decided_by_name" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"remarks" text
);

CREATE TABLE "pa_refund_reviews" (
	"refund_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"decided_by_name" text NOT NULL,
	"decided_by_authority_id" uuid,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"remarks" text,
	CONSTRAINT "pa_refund_reviews_decision_check" CHECK ("pa_refund_reviews"."decision" in ('RECOMMENDED', 'SENT_BACK', 'REJECTED')),
	CONSTRAINT "pa_refund_reviews_reason_check" CHECK ("pa_refund_reviews"."decision" = 'RECOMMENDED' or ("pa_refund_reviews"."remarks" is not null and length(btrim("pa_refund_reviews"."remarks")) > 0))
);

CREATE TABLE "pa_request_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_id" uuid,
	"refund_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"stage_id" text NOT NULL,
	"stage_name" text NOT NULL,
	"position" integer NOT NULL,
	"decision" text NOT NULL,
	"acted_by_name" text NOT NULL,
	"acted_by_member_id" uuid,
	"remarks" text,
	"acted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_request_approvals_target_check" CHECK (("pa_request_approvals"."request_id" is not null) <> ("pa_request_approvals"."refund_id" is not null)),
	CONSTRAINT "pa_request_approvals_decision_check" CHECK ("pa_request_approvals"."decision" in ('APPROVED', 'SENT_BACK', 'REJECTED'))
);

CREATE TABLE "pa_request_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"type" text NOT NULL,
	"label" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"serial_prefix" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pa_request_types_uq" UNIQUE("org_id","type")
);

CREATE TABLE "pa_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"request_type" text NOT NULL,
	"serial_no" text NOT NULL,
	"financial_year" text NOT NULL,
	"status" text NOT NULL,
	"form_date" date NOT NULL,
	"vendor_id" uuid,
	"pending_vendor_request_id" uuid,
	"payee_name" text NOT NULL,
	"payee_address" text NOT NULL,
	"payee_email" text,
	"payee_contact_person" text,
	"payee_contact_phone" text,
	"payee_gstin" text,
	"payee_udyam_number" text,
	"po_number" text,
	"po_date" date,
	"delivery_challan_no" text,
	"delivery_challan_date" date,
	"bill_no" text NOT NULL,
	"bill_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"bill_passed_for" numeric(14, 2),
	"basic_amount" numeric(14, 2),
	"gst_amount" numeric(14, 2),
	"gst_settled" boolean DEFAULT false NOT NULL,
	"gst_settled_by" text,
	"gst_settled_at" timestamp with time zone,
	"arrears_amount" numeric(14, 2),
	"arrears_tds_percent" numeric(5, 2),
	"current_tds_percent" numeric(5, 2),
	"payable_amount" numeric(14, 2),
	"total_paid" numeric(14, 2) DEFAULT '0' NOT NULL,
	"nature_of_expenditure" text NOT NULL,
	"enclosures" text,
	"special_remarks" text,
	"payment_mode" text NOT NULL,
	"bank_account_no" text,
	"bank_ifsc" text,
	"beneficiary_name" text,
	"bank_name" text,
	"bank_details_mismatch" boolean DEFAULT false NOT NULL,
	"cash_voucher_no" text,
	"submitted_by_name" text NOT NULL,
	"submitted_by_email" text NOT NULL,
	"submitted_by_department" text NOT NULL,
	"branch" text,
	"submitted_by_member_id" uuid,
	"recommending_authority_id" uuid NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by_name" text,
	"sent_back_at" timestamp with time zone,
	"admin_remarks" text,
	"edit_token" text,
	"edit_token_expires_at" timestamp with time zone,
	"revision_count" integer DEFAULT 0 NOT NULL,
	"rejected_at" timestamp with time zone,
	"rejected_by" text,
	"rejection_remarks" text,
	"authority_approved_at" timestamp with time zone,
	"authority_rejected_at" timestamp with time zone,
	"authority_remarks" text,
	"authority_token" text,
	"authority_token_expires_at" timestamp with time zone,
	"finance_received_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"verified_by" text,
	"payment_done_at" timestamp with time zone,
	"payment_done_by" text,
	"workflow_id" uuid,
	"stage_plan" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "pa_requests_edit_token_unique" UNIQUE("edit_token"),
	CONSTRAINT "pa_requests_authority_token_unique" UNIQUE("authority_token"),
	CONSTRAINT "pa_requests_serial_uq" UNIQUE("org_id","serial_no"),
	CONSTRAINT "pa_requests_type_check" CHECK ("pa_requests"."request_type" in ('PAYMENT_ADVICE', 'CASH_VOUCHER', 'REIMBURSEMENT'))
);

CREATE TABLE "pa_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"dashboard_scope" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_roles_org_name" UNIQUE("org_id","name")
);

CREATE TABLE "pa_serial_counters" (
	"org_id" uuid NOT NULL,
	"financial_year" text NOT NULL,
	"series" text NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pa_serial_counters_org_id_financial_year_series_pk" PRIMARY KEY("org_id","financial_year","series")
);

CREATE TABLE "pa_vendor_bank_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"bank_account_no" text NOT NULL,
	"bank_ifsc" text NOT NULL,
	"beneficiary_name" text NOT NULL,
	"source_request_id" uuid,
	"last_used_at" timestamp with time zone,
	"restricted_to_emails" text[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_vendor_bank_accounts_uq" UNIQUE("vendor_id","bank_account_no","bank_ifsc")
);

CREATE TABLE "pa_vendor_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"requested_name" text NOT NULL,
	"requested_address" text NOT NULL,
	"requested_gstin" text,
	"msme_status" text,
	"msme_document_url" text,
	"msme_document_type" text,
	"requested_vendor_email" text NOT NULL,
	"requested_by_name" text NOT NULL,
	"requested_by_email" text NOT NULL,
	"msme_email_sent_at" timestamp with time zone,
	"msme_email_message_id" text,
	"request_id" uuid NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"approved_vendor_id" uuid,
	"sent_back_at" timestamp with time zone,
	"sent_back_by" text,
	"sent_back_remarks" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pa_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"company_name" text NOT NULL,
	"contact_person" text,
	"contact_phone" text,
	"address" text,
	"email" text,
	"gstin" text,
	"udyam_number" text,
	"is_msme" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	"inv_supplier_id" uuid,
	CONSTRAINT "pa_vendors_org_supplier" UNIQUE("org_id","inv_supplier_id")
);

CREATE TABLE "pa_workflow_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"approver_mode" text,
	"approver_member_id" uuid,
	"approver_role_id" uuid,
	"alternate_member_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "pa_workflow_stages_pos" UNIQUE("workflow_id","position")
);

CREATE TABLE "pa_workflows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"request_type" text NOT NULL,
	"department_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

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

CREATE TABLE "att_announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_by" uuid NOT NULL,
	"title" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_attendance" (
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

CREATE TABLE "att_compoff_requests" (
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

CREATE TABLE "att_early_departures" (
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

CREATE TABLE "att_holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"is_optional" boolean DEFAULT false NOT NULL,
	"year" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "hr_notifications" (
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

CREATE TABLE "att_leave_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"days" numeric(6, 2) NOT NULL,
	"remark" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_leave_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"entitled" numeric(6, 2) DEFAULT 0 NOT NULL,
	"carried" numeric(6, 2) DEFAULT 0 NOT NULL,
	"adjusted" numeric(6, 2) DEFAULT 0 NOT NULL,
	"booked" numeric(6, 2) DEFAULT 0 NOT NULL,
	"pending" numeric(6, 2) DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_leave_requests" (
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
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_leave_types" (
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

CREATE TABLE "att_push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text DEFAULT '' NOT NULL,
	"auth" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_regularization_requests" (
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

CREATE TABLE "att_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_shifts" (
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

CREATE TABLE "att_time_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"date" date NOT NULL,
	"hours" numeric(6, 2) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"week_start_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_time_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "att_timesheets" (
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

CREATE TABLE "att_user_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"shift_id" uuid,
	"employment_type" "att_employment_type" DEFAULT 'staff' NOT NULL,
	"date_of_joining" date,
	"date_of_birth" date,
	"reporting_manager_id" uuid,
	"designation" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "att_user_profiles_user_id_unique" UNIQUE("user_id")
);

CREATE TABLE "att_wfh_requests" (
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

CREATE TABLE "att_wishes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"event_date" date NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pur_bands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"amount_from_paise" bigint DEFAULT 0 NOT NULL,
	"amount_to_paise" bigint,
	"method" text DEFAULT '' NOT NULL,
	"signatories" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_bands_from_ck" CHECK ("pur_bands"."amount_from_paise" >= 0),
	CONSTRAINT "pur_bands_range_ck" CHECK ("pur_bands"."amount_to_paise" is null or "pur_bands"."amount_to_paise" > "pur_bands"."amount_from_paise")
);

CREATE TABLE "pur_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "pur_dept_margins" (
	"dept_code" text PRIMARY KEY NOT NULL,
	"margin_pct" numeric(6, 2) DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_dept_margins_pct_ck" CHECK ("pur_dept_margins"."margin_pct" >= 0 and "pur_dept_margins"."margin_pct" <= 1000)
);

CREATE TABLE "pur_enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"no" integer NOT NULL,
	"question" text NOT NULL,
	"reply_by" date,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"closed_note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_enquiries_status_ck" CHECK ("pur_enquiries"."status" in ('OPEN', 'CLOSED', 'CANCELLED'))
);

CREATE TABLE "pur_enquiry_files" (
	"enquiry_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_enquiry_files_enquiry_id_file_id_pk" PRIMARY KEY("enquiry_id","file_id")
);

CREATE TABLE "pur_enquiry_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"status" text DEFAULT 'TO_SEND' NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"feasible" text,
	"price_paise" bigint,
	"lead_days" integer,
	"valid_till" date,
	"remark" text DEFAULT '' NOT NULL,
	"reply_file_id" uuid,
	"replied_at" timestamp with time zone,
	"replied_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_enquiry_vendors_status_ck" CHECK ("pur_enquiry_vendors"."status" in ('TO_SEND', 'SENT', 'REPLIED')),
	CONSTRAINT "pur_enquiry_vendors_feasible_ck" CHECK ("pur_enquiry_vendors"."feasible" is null or "pur_enquiry_vendors"."feasible" in ('YES', 'PARTLY', 'NO')),
	CONSTRAINT "pur_enquiry_vendors_price_ck" CHECK ("pur_enquiry_vendors"."price_paise" is null or "pur_enquiry_vendors"."price_paise" > 0),
	CONSTRAINT "pur_enquiry_vendors_days_ck" CHECK ("pur_enquiry_vendors"."lead_days" is null or "pur_enquiry_vendors"."lead_days" between 0 and 3650)
);

CREATE TABLE "pur_grn_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grn_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"order_line_id" uuid,
	"item_id" uuid,
	"description" text NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	"received_qty" numeric(14, 3) NOT NULL,
	"accepted_qty" numeric(14, 3) DEFAULT '0' NOT NULL,
	"rejected_qty" numeric(14, 3) DEFAULT '0' NOT NULL,
	"rate" numeric(14, 4) DEFAULT '0' NOT NULL,
	"batch_no" text,
	"expiry_date" date,
	CONSTRAINT "pur_grn_lines_qty_ck" CHECK ("pur_grn_lines"."received_qty" >= 0 and "pur_grn_lines"."accepted_qty" >= 0 and "pur_grn_lines"."rejected_qty" >= 0 and "pur_grn_lines"."accepted_qty" + "pur_grn_lines"."rejected_qty" <= "pur_grn_lines"."received_qty"),
	CONSTRAINT "pur_grn_lines_rate_ck" CHECK ("pur_grn_lines"."rate" >= 0)
);

CREATE TABLE "pur_grns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grn_no" text NOT NULL,
	"order_id" uuid,
	"vendor_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	"emergency" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"received_on" date NOT NULL,
	"challan_no" text,
	"challan_date" date,
	"bill_no" text,
	"bill_date" date,
	"challan_file_id" uuid,
	"inspection_result" text DEFAULT 'NOT_DONE' NOT NULL,
	"inspection_remark" text DEFAULT '' NOT NULL,
	"inspection_file_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"total_paise" bigint DEFAULT 0 NOT NULL,
	"inv_document_id" uuid,
	"flow_request_id" uuid,
	"reversal_flow_request_id" uuid,
	"reversal_reason" text,
	"reversal_document_id" uuid,
	"received_by" uuid,
	"received_by_name" text DEFAULT '' NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_grns_status_ck" CHECK ("pur_grns"."status" in ('DRAFT', 'ASKED', 'ACCEPTED', 'REJECTED', 'REVERSAL_ASKED', 'REVERSED', 'CANCELLED')),
	CONSTRAINT "pur_grns_inspection_ck" CHECK ("pur_grns"."inspection_result" in ('NOT_DONE', 'PASSED', 'PARTLY', 'FAILED')),
	CONSTRAINT "pur_grns_total_ck" CHECK ("pur_grns"."total_paise" >= 0)
);

CREATE TABLE "pur_negotiations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_id" uuid NOT NULL,
	"round_no" integer NOT NULL,
	"was_paise" bigint NOT NULL,
	"offered_paise" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"by_user" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_negotiations_offer_ck" CHECK ("pur_negotiations"."was_paise" >= 0 and "pur_negotiations"."offered_paise" >= 0)
);

CREATE TABLE "pur_number_series" (
	"series" text PRIMARY KEY NOT NULL,
	"prefix" text,
	"pattern" text DEFAULT '{prefix}/{fy}/{seq4}' NOT NULL,
	"scope" text,
	"reset" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_number_series_series_ck" CHECK ("pur_number_series"."series" in ('REQUEST', 'PCS', 'PO', 'GRN')),
	CONSTRAINT "pur_number_series_scope_ck" CHECK ("pur_number_series"."scope" is null or "pur_number_series"."scope" in ('INSTITUTE', 'DEPARTMENT')),
	CONSTRAINT "pur_number_series_reset_ck" CHECK ("pur_number_series"."reset" is null or "pur_number_series"."reset" in ('YEAR', 'MONTH'))
);

CREATE TABLE "pur_order_amendments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"base_version" integer NOT NULL,
	"proposal" jsonb NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'ASKED' NOT NULL,
	"flow_request_id" uuid,
	"asked_by" uuid,
	"asked_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "pur_order_amendments_status_ck" CHECK ("pur_order_amendments"."status" in ('ASKED', 'APPROVED', 'REJECTED', 'CANCELLED'))
);

CREATE TABLE "pur_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" uuid,
	"description" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	"rate" numeric(14, 4) NOT NULL,
	"tax_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"delivery_date" date,
	CONSTRAINT "pur_order_lines_qty_ck" CHECK ("pur_order_lines"."quantity" > 0),
	CONSTRAINT "pur_order_lines_rate_ck" CHECK ("pur_order_lines"."rate" >= 0),
	CONSTRAINT "pur_order_lines_tax_ck" CHECK ("pur_order_lines"."tax_pct" between 0 and 100)
);

CREATE TABLE "pur_order_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"changed_by" uuid,
	"changed_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "pur_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"po_no" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"request_id" uuid,
	"pcs_id" uuid,
	"vendor_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"delivery_date" date,
	"payment_terms" text DEFAULT '' NOT NULL,
	"delivery_terms" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"total_paise" bigint DEFAULT 0 NOT NULL,
	"contract_id" uuid,
	"file_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"closed_reason" text,
	"closed_at" timestamp with time zone,
	"flow_request_id" uuid,
	"created_by" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_orders_status_ck" CHECK ("pur_orders"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED', 'CLOSED', 'CANCELLED')),
	CONSTRAINT "pur_orders_total_ck" CHECK ("pur_orders"."total_paise" >= 0)
);

CREATE TABLE "pur_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "pur_outbox_status_ck" CHECK ("pur_outbox"."status" in ('WAITING', 'SENT', 'FAILED'))
);

CREATE TABLE "pur_payment_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_request_id" uuid NOT NULL,
	"order_id" uuid,
	"grn_id" uuid,
	"linked_by" uuid,
	"linked_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_payment_links_target_ck" CHECK (("pur_payment_links"."order_id" is null) <> ("pur_payment_links"."grn_id" is null))
);

CREATE TABLE "pur_pcs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pcs_no" text NOT NULL,
	"request_id" uuid NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"chosen_quote_id" uuid,
	"fewer_reason" text,
	"not_lowest_reason" text,
	"customer_name" text,
	"project_cost_paise" bigint,
	"vendor_cost_paise" bigint,
	"acdri_cost_paise" bigint,
	"remark" text DEFAULT '' NOT NULL,
	"flow_request_id" uuid,
	"created_by" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_pcs_status_ck" CHECK ("pur_pcs"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED')),
	CONSTRAINT "pur_pcs_costs_ck" CHECK (("pur_pcs"."project_cost_paise" is null or "pur_pcs"."project_cost_paise" >= 0) and ("pur_pcs"."vendor_cost_paise" is null or "pur_pcs"."vendor_cost_paise" >= 0) and ("pur_pcs"."acdri_cost_paise" is null or "pur_pcs"."acdri_cost_paise" >= 0))
);

CREATE TABLE "pur_pcs_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pcs_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"status" text DEFAULT 'REPLACED' NOT NULL,
	"vendor_name" text NOT NULL,
	"vendor_paise" bigint NOT NULL,
	"snapshot" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"flow_request_id" uuid,
	"reason" text NOT NULL,
	"by_user" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_pcs_versions_status_ck" CHECK ("pur_pcs_versions"."status" in ('REPLACED', 'KEPT'))
);

CREATE TABLE "pur_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"base_paise" bigint NOT NULL,
	"payment_days" integer,
	"warranty_months" integer,
	"freight_paise" bigint DEFAULT 0 NOT NULL,
	"tax_paise" bigint DEFAULT 0 NOT NULL,
	"packing_paise" bigint DEFAULT 0 NOT NULL,
	"lead_weeks" numeric(6, 1),
	"remark" text DEFAULT '' NOT NULL,
	"file_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_quotes_amounts_ck" CHECK ("pur_quotes"."base_paise" >= 0 and "pur_quotes"."freight_paise" >= 0 and "pur_quotes"."tax_paise" >= 0 and "pur_quotes"."packing_paise" >= 0),
	CONSTRAINT "pur_quotes_terms_ck" CHECK (("pur_quotes"."payment_days" is null or "pur_quotes"."payment_days" >= 0) and ("pur_quotes"."warranty_months" is null or "pur_quotes"."warranty_months" >= 0) and ("pur_quotes"."lead_weeks" is null or "pur_quotes"."lead_weeks" >= 0))
);

CREATE TABLE "pur_request_files" (
	"request_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_request_files_request_id_file_id_pk" PRIMARY KEY("request_id","file_id")
);

CREATE TABLE "pur_request_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" uuid,
	"description" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	CONSTRAINT "pur_request_lines_qty_ck" CHECK ("pur_request_lines"."quantity" > 0)
);

CREATE TABLE "pur_request_vendors" (
	"request_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_request_vendors_request_id_vendor_id_pk" PRIMARY KEY("request_id","vendor_id")
);

CREATE TABLE "pur_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_no" text NOT NULL,
	"dept_code" text NOT NULL,
	"requested_by" uuid,
	"requested_by_name" text DEFAULT '' NOT NULL,
	"title" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"urgency" text DEFAULT 'NORMAL' NOT NULL,
	"required_by" date,
	"estimated_paise" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"project_id" uuid,
	"lead_id" uuid,
	"flow_request_id" uuid,
	"asked_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_requests_status_ck" CHECK ("pur_requests"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED', 'CONVERTED')),
	CONSTRAINT "pur_requests_urgency_ck" CHECK ("pur_requests"."urgency" in ('NORMAL', 'URGENT')),
	CONSTRAINT "pur_requests_amount_ck" CHECK ("pur_requests"."estimated_paise" >= 0)
);

CREATE TABLE "pur_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"min_suppliers" integer DEFAULT 3 NOT NULL,
	"pcs_required_above_paise" bigint,
	"wait_days" integer DEFAULT 3 NOT NULL,
	"contract_warn_first_days" integer DEFAULT 30 NOT NULL,
	"contract_warn_second_days" integer DEFAULT 7 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_settings_one_row" CHECK ("pur_settings"."id" = 1),
	CONSTRAINT "pur_settings_min_suppliers_ck" CHECK ("pur_settings"."min_suppliers" between 1 and 3),
	CONSTRAINT "pur_settings_pcs_above_ck" CHECK ("pur_settings"."pcs_required_above_paise" is null or "pur_settings"."pcs_required_above_paise" > 0),
	CONSTRAINT "pur_settings_wait_days_ck" CHECK ("pur_settings"."wait_days" between 1 and 60),
	CONSTRAINT "pur_settings_contract_warn_ck" CHECK ("pur_settings"."contract_warn_first_days" between 1 and 365 and "pur_settings"."contract_warn_second_days" between 1 and 365 and "pur_settings"."contract_warn_second_days" < "pur_settings"."contract_warn_first_days")
);

CREATE TABLE "pur_vendor_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"dept_code" text,
	"title" text NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"rate" numeric(14, 4),
	"unit" text DEFAULT '' NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"file_id" uuid,
	"flow_request_id" uuid,
	"ended_reason" text,
	"created_by" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_vendor_contracts_status_ck" CHECK ("pur_vendor_contracts"."status" in ('WAITING', 'ACTIVE', 'REJECTED', 'ENDED', 'CANCELLED')),
	CONSTRAINT "pur_vendor_contracts_period_ck" CHECK ("pur_vendor_contracts"."valid_to" >= "pur_vendor_contracts"."valid_from"),
	CONSTRAINT "pur_vendor_contracts_rate_ck" CHECK ("pur_vendor_contracts"."rate" is null or "pur_vendor_contracts"."rate" >= 0)
);

CREATE TABLE "pur_vendor_profiles" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"contact_person" text,
	"designation" text,
	"mobile" text,
	"landline" text,
	"turnover" text,
	"employees" integer,
	"scope_of_supply" text,
	"certification" text,
	"pan" text,
	"cin" text,
	"gstin" text,
	"customer_details" text,
	"machinery_details" text,
	"terms_payment" text,
	"terms_delivery" text,
	"terms_forwarding" text,
	"terms_testing" text,
	"terms_other" text,
	"audit_observation" text,
	"quality_system" text,
	"order_handling" text,
	"material_handling" text,
	"post_audit_score" numeric(7, 2),
	"approval_comments" text,
	"audited_by" text,
	"approved_by_name" text,
	"agreement_file_id" uuid,
	"agreement_signed_on" date,
	"inactive_reason" text,
	"registered_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_vendor_profiles_status_ck" CHECK ("pur_vendor_profiles"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED')),
	CONSTRAINT "pur_vendor_profiles_score_ck" CHECK ("pur_vendor_profiles"."post_audit_score" is null or "pur_vendor_profiles"."post_audit_score" >= 0),
	CONSTRAINT "pur_vendor_profiles_employees_ck" CHECK ("pur_vendor_profiles"."employees" is null or "pur_vendor_profiles"."employees" >= 0)
);

CREATE TABLE "pur_vendor_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"label" text NOT NULL,
	"category_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "dash_figures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"dept_code" text,
	"period_kind" text NOT NULL,
	"period_start" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"set_by" uuid,
	"set_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dash_figures_kind_check" CHECK ("dash_figures"."kind" in ('REVENUE_TARGET', 'EXPENDITURE_TARGET', 'BUDGET')),
	CONSTRAINT "dash_figures_period_kind_check" CHECK ("dash_figures"."period_kind" in ('MONTH', 'YEAR')),
	CONSTRAINT "dash_figures_amount_check" CHECK ("dash_figures"."amount_paise" >= 0),
	CONSTRAINT "dash_figures_narration_check" CHECK (char_length("dash_figures"."narration") <= 500)
);

CREATE TABLE "dash_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"figure_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"reason" text,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "dash_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"fy_start_month" integer DEFAULT 4 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dash_settings_one_row" CHECK ("dash_settings"."id" = 1),
	CONSTRAINT "dash_settings_fy_month_check" CHECK ("dash_settings"."fy_start_month" between 1 and 12)
);

CREATE TABLE "adm_agreement_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"monthly_rent_paise" bigint NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_agreement_periods_range_check" CHECK ("adm_agreement_periods"."to_date" >= "adm_agreement_periods"."from_date"),
	CONSTRAINT "adm_agreement_periods_rent_check" CHECK ("adm_agreement_periods"."monthly_rent_paise" > 0)
);

CREATE TABLE "adm_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"space_id" uuid NOT NULL,
	"agreement_no" text DEFAULT '' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"area_sq_ft" numeric(10, 2),
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"ended_on" date,
	"end_reason" text,
	"file_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"reminder_first_at" timestamp with time zone,
	"reminder_second_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_agreements_range_check" CHECK ("adm_agreements"."ends_on" >= "adm_agreements"."starts_on"),
	CONSTRAINT "adm_agreements_status_check" CHECK ("adm_agreements"."status" in ('ACTIVE', 'ENDED'))
);

CREATE TABLE "adm_bill_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "adm_electricity_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"mode" text NOT NULL,
	"fixed_monthly_paise" bigint,
	"unit_rate_paise" numeric(14, 2),
	"reason" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_electricity_terms_range_check" CHECK ("adm_electricity_terms"."to_date" >= "adm_electricity_terms"."from_date"),
	CONSTRAINT "adm_electricity_terms_mode_check" CHECK (("adm_electricity_terms"."mode" = 'FIXED' and "adm_electricity_terms"."fixed_monthly_paise" is not null and "adm_electricity_terms"."fixed_monthly_paise" > 0 and "adm_electricity_terms"."unit_rate_paise" is null) or ("adm_electricity_terms"."mode" = 'METER' and "adm_electricity_terms"."unit_rate_paise" is not null and "adm_electricity_terms"."unit_rate_paise" > 0 and "adm_electricity_terms"."fixed_monthly_paise" is null))
);

CREATE TABLE "adm_expense_heads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "adm_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid,
	"head_id" uuid NOT NULL,
	"spent_on" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"file_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_expenses_amount_check" CHECK ("adm_expenses"."amount_paise" > 0)
);

CREATE TABLE "adm_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"reason" text,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"file_id" uuid
);

CREATE TABLE "adm_meter_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"read_on" date NOT NULL,
	"reading" numeric(14, 2) NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_meter_readings_reading_check" CHECK ("adm_meter_readings"."reading" >= 0)
);

CREATE TABLE "adm_rate_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"effective_from" date NOT NULL,
	"new_rent_paise" bigint,
	"new_mode" text,
	"new_fixed_monthly_paise" bigint,
	"new_unit_rate_paise" numeric(14, 2),
	"narration" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"flow_request_id" uuid,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "adm_rate_requests_status_check" CHECK ("adm_rate_requests"."status" in ('WAITING', 'APPROVED', 'REJECTED', 'CANCELLED')),
	CONSTRAINT "adm_rate_requests_kind_check" CHECK (("adm_rate_requests"."kind" = 'RENT' and "adm_rate_requests"."new_rent_paise" is not null and "adm_rate_requests"."new_rent_paise" > 0 and "adm_rate_requests"."new_mode" is null and "adm_rate_requests"."new_fixed_monthly_paise" is null and "adm_rate_requests"."new_unit_rate_paise" is null) or ("adm_rate_requests"."kind" = 'ELECTRICITY' and "adm_rate_requests"."new_rent_paise" is null and (("adm_rate_requests"."new_mode" = 'FIXED' and "adm_rate_requests"."new_fixed_monthly_paise" is not null and "adm_rate_requests"."new_fixed_monthly_paise" > 0 and "adm_rate_requests"."new_unit_rate_paise" is null) or ("adm_rate_requests"."new_mode" = 'METER' and "adm_rate_requests"."new_unit_rate_paise" is not null and "adm_rate_requests"."new_unit_rate_paise" > 0 and "adm_rate_requests"."new_fixed_monthly_paise" is null))))
);

CREATE TABLE "adm_rent_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"month" date NOT NULL,
	"doc_id" uuid NOT NULL,
	"rent_paise" bigint DEFAULT 0 NOT NULL,
	"electricity_paise" bigint DEFAULT 0 NOT NULL,
	"electricity_pending" boolean DEFAULT false NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"meter_from_reading" numeric(14, 2),
	"meter_from_on" date,
	"meter_to_reading" numeric(14, 2),
	"meter_to_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_rent_bills_month_check" CHECK (extract(day from "adm_rent_bills"."month") = 1),
	CONSTRAINT "adm_rent_bills_amounts_check" CHECK ("adm_rent_bills"."rent_paise" >= 0 and "adm_rent_bills"."electricity_paise" >= 0)
);

CREATE TABLE "adm_request_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_request_lists_kind_check" CHECK ("adm_request_lists"."kind" in ('CATEGORY', 'PLACE'))
);

CREATE TABLE "adm_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"no" serial NOT NULL,
	"category_id" uuid NOT NULL,
	"place_id" uuid,
	"where_text" text DEFAULT '' NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"action_taken" text DEFAULT '' NOT NULL,
	"done_on" date,
	"file_id" uuid,
	"raised_by" uuid,
	"raised_by_name" text DEFAULT '' NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_requests_status_check" CHECK ("adm_requests"."status" in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
	CONSTRAINT "adm_requests_done_check" CHECK ("adm_requests"."status" <> 'DONE' or "adm_requests"."done_on" is not null)
);

CREATE TABLE "adm_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"expiry_reminder_first_days" integer DEFAULT 60 NOT NULL,
	"expiry_reminder_second_days" integer DEFAULT 30 NOT NULL,
	"annual_escalation_pct" numeric(5, 2),
	"bill_dept_code" text,
	"bill_place_of_supply" text,
	"rent_hsn_sac" text DEFAULT '' NOT NULL,
	"rent_gst_pct" numeric(5, 2),
	"electricity_hsn_sac" text DEFAULT '' NOT NULL,
	"electricity_gst_pct" numeric(5, 2),
	"bill_credit_days" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_settings_one_row" CHECK ("adm_settings"."id" = 1),
	CONSTRAINT "adm_settings_bill_check" CHECK (("adm_settings"."rent_gst_pct" is null or ("adm_settings"."rent_gst_pct" >= 0 and "adm_settings"."rent_gst_pct" <= 100)) and ("adm_settings"."electricity_gst_pct" is null or ("adm_settings"."electricity_gst_pct" >= 0 and "adm_settings"."electricity_gst_pct" <= 100)) and ("adm_settings"."bill_credit_days" is null or ("adm_settings"."bill_credit_days" >= 0 and "adm_settings"."bill_credit_days" <= 365))),
	CONSTRAINT "adm_settings_escalation_check" CHECK ("adm_settings"."annual_escalation_pct" is null or ("adm_settings"."annual_escalation_pct" >= 0 and "adm_settings"."annual_escalation_pct" <= 100)),
	CONSTRAINT "adm_settings_reminder_days_check" CHECK ("adm_settings"."expiry_reminder_first_days" between 1 and 365 and "adm_settings"."expiry_reminder_second_days" between 1 and 365 and "adm_settings"."expiry_reminder_second_days" < "adm_settings"."expiry_reminder_first_days")
);

CREATE TABLE "adm_spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"area_sq_ft" numeric(10, 2),
	"location" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "adm_tenant_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"note" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "adm_tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"contact_name" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"pan" text DEFAULT '' NOT NULL,
	"gstin" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"company_id" uuid,
	"company_made" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_tenants_status_check" CHECK ("adm_tenants"."status" in ('ACTIVE', 'ENDED'))
);

CREATE TABLE "adm_vendor_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"month" date NOT NULL,
	"bill_no" text NOT NULL,
	"bill_date" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"file_id" uuid,
	"payment_request_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_vendor_bills_month_check" CHECK (extract(day from "adm_vendor_bills"."month") = 1),
	CONSTRAINT "adm_vendor_bills_amount_check" CHECK ("adm_vendor_bills"."amount_paise" > 0)
);

CREATE TABLE "doc_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"dept_code" text,
	"planned_on" date NOT NULL,
	"auditor" text DEFAULT '' NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'PLANNED' NOT NULL,
	"done_on" date,
	"summary" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_audits_status_check" CHECK ("doc_audits"."status" in ('PLANNED', 'DONE', 'CANCELLED'))
);

CREATE TABLE "doc_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"type_id" integer NOT NULL,
	"dept_code" text,
	"owner_id" uuid,
	"review_on" date,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "doc_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"no" serial NOT NULL,
	"audit_id" uuid,
	"kind" text DEFAULT 'NC' NOT NULL,
	"dept_code" text,
	"found_on" date NOT NULL,
	"description" text NOT NULL,
	"responsible_id" uuid,
	"due_on" date,
	"corrective_action" text DEFAULT '' NOT NULL,
	"action_by_name" text,
	"action_at" timestamp with time zone,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"closing_note" text,
	"closed_by" uuid,
	"closed_by_name" text,
	"closed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_findings_kind_check" CHECK ("doc_findings"."kind" in ('NC', 'OBSERVATION')),
	CONSTRAINT "doc_findings_status_check" CHECK ("doc_findings"."status" in ('OPEN', 'CLOSED'))
);

CREATE TABLE "doc_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "doc_nabl_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dept_code" text NOT NULL,
	"certificate_no" text NOT NULL,
	"valid_from" date,
	"valid_until" date NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "doc_nabl_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"certificate_id" uuid NOT NULL,
	"test_name" text NOT NULL,
	"standard" text DEFAULT '' NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "doc_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"quality_manager_id" uuid,
	"stamp_text" text DEFAULT 'Uncontrolled copy when printed' NOT NULL,
	"nabl_reminder_days" text DEFAULT '90, 60, 30' NOT NULL,
	"review_lead_days" integer DEFAULT 0 NOT NULL,
	"not_covered_text" text DEFAULT 'This test is not covered by the NABL scope.' NOT NULL,
	"nabl_mark_file_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_settings_one_row" CHECK ("doc_settings"."id" = 1),
	CONSTRAINT "doc_settings_review_check" CHECK ("doc_settings"."review_lead_days" between 0 and 365)
);

CREATE TABLE "doc_types" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

CREATE TABLE "doc_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"version" text NOT NULL,
	"file_id" uuid NOT NULL,
	"source_file_id" uuid,
	"change_note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"written_by" uuid,
	"written_by_name" text DEFAULT '' NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_by" uuid,
	"checked_by_name" text,
	"checked_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"returned_note" text,
	CONSTRAINT "doc_versions_status_check" CHECK ("doc_versions"."status" in ('DRAFT', 'CHECKING', 'APPROVING', 'CURRENT', 'SUPERSEDED'))
);

CREATE TABLE "trn_attendance" (
	"registration_id" uuid NOT NULL,
	"day" date NOT NULL,
	"present" boolean NOT NULL,
	"marked_by" uuid,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_attendance_pk" PRIMARY KEY("registration_id","day")
);

CREATE TABLE "trn_catalogue" (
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

CREATE TABLE "trn_committee" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "trn_counters" (
	"kind" text NOT NULL,
	"fy" text NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "trn_counters_pk" PRIMARY KEY("kind","fy")
);

CREATE TABLE "trn_faculty" (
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
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "trn_faculty_evaluations" (
	"programme_id" uuid NOT NULL,
	"faculty_id" uuid NOT NULL,
	"score" smallint NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_faculty_evaluations_pk" PRIMARY KEY("programme_id","faculty_id"),
	CONSTRAINT "trn_faculty_evaluations_score_check" CHECK ("trn_faculty_evaluations"."score" between 1 and 5)
);

CREATE TABLE "trn_faculty_feedback" (
	"programme_id" uuid NOT NULL,
	"faculty_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trn_faculty_feedback_pk" PRIMARY KEY("programme_id","faculty_id")
);

CREATE TABLE "trn_feedback" (
	"registration_id" uuid PRIMARY KEY NOT NULL,
	"answers" jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "trn_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "trn_late_requests" (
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
	CONSTRAINT "trn_late_requests_status_check" CHECK ("trn_late_requests"."status" in ('WAITING','APPROVED','REFUSED'))
);

CREATE TABLE "trn_money_lines" (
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
	CONSTRAINT "trn_money_lines_amount_check" CHECK (coalesce("trn_money_lines"."planned", 0) >= 0 and coalesce("trn_money_lines"."actual", 0) >= 0)
);

CREATE TABLE "trn_programme_faculty" (
	"programme_id" uuid NOT NULL,
	"faculty_id" uuid NOT NULL,
	CONSTRAINT "trn_programme_faculty_pk" PRIMARY KEY("programme_id","faculty_id")
);

CREATE TABLE "trn_programme_files" (
	"id" serial PRIMARY KEY NOT NULL,
	"programme_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);

CREATE TABLE "trn_programmes" (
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
	CONSTRAINT "trn_programmes_fee_check" CHECK ("trn_programmes"."fee" >= 0)
);

CREATE TABLE "trn_registrations" (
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
	CONSTRAINT "trn_registrations_fee_check" CHECK ("trn_registrations"."fee" >= 0)
);

CREATE TABLE "trn_settings" (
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

CREATE TABLE "inc_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"dept_code" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inc_counters" (
	"kind" text NOT NULL,
	"fy" text NOT NULL,
	"last" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "inc_counters_pk" PRIMARY KEY("kind","fy")
);

CREATE TABLE "inc_deposits" (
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
	CONSTRAINT "inc_deposits_refund_check" CHECK ("inc_deposits"."refunded_on" is null or ("inc_deposits"."received_on" is not null and "inc_deposits"."refund_paise" >= 0 and "inc_deposits"."deduct_paise" >= 0 and "inc_deposits"."refund_paise" + "inc_deposits"."deduct_paise" = "inc_deposits"."amount_paise"))
);

CREATE TABLE "inc_extensions" (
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
	CONSTRAINT "inc_extensions_months_check" CHECK ("inc_extensions"."months" between 1 and 60 and "inc_extensions"."new_ends_on" > "inc_extensions"."old_ends_on")
);

CREATE TABLE "inc_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inc_profiles" (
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
	CONSTRAINT "inc_profiles_status_check" CHECK ("inc_profiles"."status" in ('ACTIVE', 'GRADUATED', 'LEFT'))
);

CREATE TABLE "inc_requests" (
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
	CONSTRAINT "inc_requests_status_check" CHECK ("inc_requests"."status" in ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'))
);

CREATE TABLE "inc_settings" (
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

CREATE TABLE "inc_alumni" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"is_running" boolean DEFAULT true NOT NULL,
	"revenue" text DEFAULT '' NOT NULL,
	"employees" integer,
	"story" text DEFAULT '' NOT NULL,
	"as_of" date NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inc_applicants" (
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
	CONSTRAINT "inc_applicants_joined_check" CHECK (("inc_applicants"."status" = 'JOINED') = ("inc_applicants"."tenant_id" is not null))
);

CREATE TABLE "inc_discounts" (
	"facility_id" uuid PRIMARY KEY NOT NULL,
	"pct" numeric(5, 2) NOT NULL,
	CONSTRAINT "inc_discounts_pct_check" CHECK ("inc_discounts"."pct" > 0 and "inc_discounts"."pct" <= 100)
);

CREATE TABLE "inc_feedback" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"on_day" date NOT NULL,
	"answers" jsonb NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inc_fees" (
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
	CONSTRAINT "inc_fees_refund_check" CHECK ("inc_fees"."refunded_on" is null or "inc_fees"."received_on" is not null)
);

CREATE TABLE "inc_mentor_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"person_id" integer NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inc_need_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"need_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"file_id" uuid,
	"by_user_id" uuid,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inc_needs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"asked_on" date NOT NULL,
	"closed_on" date,
	"close_note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "inc_people" (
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

CREATE TABLE "inc_round_applicants" (
	"round_id" uuid NOT NULL,
	"applicant_id" uuid NOT NULL,
	"result" text,
	"marks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"remarks" text DEFAULT '' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "inc_round_applicants_pk" PRIMARY KEY("round_id","applicant_id"),
	CONSTRAINT "inc_round_applicants_result_check" CHECK ("inc_round_applicants"."result" is null or "inc_round_applicants"."result" in ('SELECTED', 'REJECTED', 'AGAIN'))
);

CREATE TABLE "inc_round_jury" (
	"round_id" uuid NOT NULL,
	"person_id" integer NOT NULL,
	"present" boolean DEFAULT true NOT NULL,
	CONSTRAINT "inc_round_jury_pk" PRIMARY KEY("round_id","person_id")
);

CREATE TABLE "inc_rounds" (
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
	CONSTRAINT "inc_rounds_status_check" CHECK ("inc_rounds"."status" in ('PLANNED', 'HELD', 'CANCELLED'))
);

CREATE TABLE "inc_session_asks" (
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
	CONSTRAINT "inc_session_asks_status_check" CHECK ("inc_session_asks"."status" in ('ASKED', 'MADE', 'DECLINED', 'WITHDRAWN') and ("inc_session_asks"."status" = 'MADE') = ("inc_session_asks"."programme_id" is not null))
);

CREATE TABLE "inc_usages" (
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
	CONSTRAINT "inc_usages_amount_check" CHECK ("inc_usages"."qty" > 0 and "inc_usages"."rate_paise" >= 0 and "inc_usages"."amount_paise" >= 0 and "inc_usages"."discount_pct" between 0 and 100)
);

ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_on_behalf_of_user_id_app_users_id_fk" FOREIGN KEY ("on_behalf_of_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_auth_user_id_auth_users_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."auth_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_team_member_id_team_members_id_fk" FOREIGN KEY ("team_member_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_designation_id_designations_id_fk" FOREIGN KEY ("designation_id") REFERENCES "public"."designations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_updated_by_app_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "company_issues" ADD CONSTRAINT "company_issues_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "company_issues" ADD CONSTRAINT "company_issues_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_assigned_to_team_members_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "crm_certificates" ADD CONSTRAINT "crm_certificates_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_certificates" ADD CONSTRAINT "crm_certificates_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "crm_companies" ADD CONSTRAINT "crm_companies_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "crm_company_tags" ADD CONSTRAINT "crm_company_tags_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_company_tags" ADD CONSTRAINT "crm_company_tags_tag_id_crm_customer_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."crm_customer_tags"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "crm_company_types" ADD CONSTRAINT "crm_company_types_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_company_types" ADD CONSTRAINT "crm_company_types_type_id_crm_customer_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."crm_customer_types"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "crm_contact_emails" ADD CONSTRAINT "crm_contact_emails_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_contact_phones" ADD CONSTRAINT "crm_contact_phones_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_possible_match_of_fkey" FOREIGN KEY ("possible_match_of") REFERENCES "public"."crm_contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "crm_lead_emails" ADD CONSTRAINT "crm_lead_emails_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_lead_items" ADD CONSTRAINT "crm_lead_items_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_lead_items" ADD CONSTRAINT "crm_lead_items_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "crm_lead_items" ADD CONSTRAINT "crm_lead_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "crm_ndas" ADD CONSTRAINT "crm_ndas_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "crm_ndas" ADD CONSTRAINT "crm_ndas_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "crm_ndas" ADD CONSTRAINT "crm_ndas_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "crm_stages" ADD CONSTRAINT "crm_stages_owner_user_id_app_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "customer_departments" ADD CONSTRAINT "customer_departments_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_departments" ADD CONSTRAINT "customer_departments_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "customer_services" ADD CONSTRAINT "customer_services_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_services" ADD CONSTRAINT "customer_services_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "customers" ADD CONSTRAINT "customers_crm_company_id_fkey" FOREIGN KEY ("crm_company_id") REFERENCES "public"."crm_companies"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "dept_people" ADD CONSTRAINT "dept_people_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "dept_people" ADD CONSTRAINT "dept_people_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "event_pages" ADD CONSTRAINT "event_pages_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "event_pages" ADD CONSTRAINT "event_pages_updated_by_id_app_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "event_posters" ADD CONSTRAINT "event_posters_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "events" ADD CONSTRAINT "events_created_by_id_app_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "flow_requests" ADD CONSTRAINT "flow_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "flow_steps" ADD CONSTRAINT "flow_steps_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "public"."flow_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "flow_steps" ADD CONSTRAINT "flow_steps_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "follow_up_popup_seen" ADD CONSTRAINT "follow_up_popup_seen_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_batches" ADD CONSTRAINT "inv_batches_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_count_lines" ADD CONSTRAINT "inv_count_lines_count_id_inv_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."inv_counts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inv_count_lines" ADD CONSTRAINT "inv_count_lines_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_count_lines" ADD CONSTRAINT "inv_count_lines_batch_id_inv_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inv_batches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_counts" ADD CONSTRAINT "inv_counts_adjustment_doc_id_inv_documents_id_fk" FOREIGN KEY ("adjustment_doc_id") REFERENCES "public"."inv_documents"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_counts" ADD CONSTRAINT "inv_counts_done_by_team_members_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_documents" ADD CONSTRAINT "inv_documents_supplier_id_inv_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."inv_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_documents" ADD CONSTRAINT "inv_documents_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_documents" ADD CONSTRAINT "inv_documents_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_documents" ADD CONSTRAINT "inv_documents_purpose_id_inv_purposes_id_fk" FOREIGN KEY ("purpose_id") REFERENCES "public"."inv_purposes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_documents" ADD CONSTRAINT "inv_documents_reverses_doc_id_inv_documents_id_fk" FOREIGN KEY ("reverses_doc_id") REFERENCES "public"."inv_documents"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_documents" ADD CONSTRAINT "inv_documents_reversed_by_doc_id_inv_documents_id_fk" FOREIGN KEY ("reversed_by_doc_id") REFERENCES "public"."inv_documents"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_documents" ADD CONSTRAINT "inv_documents_done_by_team_members_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_item_departments" ADD CONSTRAINT "inv_item_departments_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inv_item_departments" ADD CONSTRAINT "inv_item_departments_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_items" ADD CONSTRAINT "inv_items_category_id_inv_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."inv_categories"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_items" ADD CONSTRAINT "inv_items_unit_id_inv_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."inv_units"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_items" ADD CONSTRAINT "inv_items_preferred_supplier_id_inv_suppliers_id_fk" FOREIGN KEY ("preferred_supplier_id") REFERENCES "public"."inv_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_items" ADD CONSTRAINT "inv_items_ordered_supplier_id_inv_suppliers_id_fk" FOREIGN KEY ("ordered_supplier_id") REFERENCES "public"."inv_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_movements" ADD CONSTRAINT "inv_movements_document_id_inv_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."inv_documents"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_movements" ADD CONSTRAINT "inv_movements_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_movements" ADD CONSTRAINT "inv_movements_batch_id_inv_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inv_batches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_movements" ADD CONSTRAINT "inv_movements_reason_id_inv_adjust_reasons_id_fk" FOREIGN KEY ("reason_id") REFERENCES "public"."inv_adjust_reasons"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_reorder_sends" ADD CONSTRAINT "inv_reorder_sends_supplier_id_inv_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."inv_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_reorder_sends" ADD CONSTRAINT "inv_reorder_sends_done_by_team_members_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_service_materials" ADD CONSTRAINT "inv_service_materials_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_service_materials" ADD CONSTRAINT "inv_service_materials_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_supplier_items" ADD CONSTRAINT "inv_supplier_items_supplier_id_inv_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."inv_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_supplier_items" ADD CONSTRAINT "inv_supplier_items_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inv_suppliers" ADD CONSTRAINT "inv_suppliers_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_doc_lines" ADD CONSTRAINT "invoice_doc_lines_doc_id_invoice_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_doc_lines" ADD CONSTRAINT "invoice_doc_lines_sales_order_line_id_sales_order_lines_id_fk" FOREIGN KEY ("sales_order_line_id") REFERENCES "public"."sales_order_lines"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_ref_doc_id_invoice_docs_id_fk" FOREIGN KEY ("ref_doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_replaces_id_invoice_docs_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."invoice_docs"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_proforma_id_invoice_docs_id_fk" FOREIGN KEY ("proforma_id") REFERENCES "public"."invoice_docs"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_einvoice_by_app_users_id_fk" FOREIGN KEY ("einvoice_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_raised_by_app_users_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_override_by_app_users_id_fk" FOREIGN KEY ("override_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_docs" ADD CONSTRAINT "invoice_docs_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_facility_codes" ADD CONSTRAINT "invoice_facility_codes_facility_id_quote_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."quote_facilities"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_outbox" ADD CONSTRAINT "invoice_outbox_doc_id_invoice_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_outbox" ADD CONSTRAINT "invoice_outbox_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_payment_voids" ADD CONSTRAINT "invoice_payment_voids_doc_id_invoice_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_payment_voids" ADD CONSTRAINT "invoice_payment_voids_voided_by_app_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_reminders" ADD CONSTRAINT "invoice_reminders_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoice_settings" ADD CONSTRAINT "invoice_settings_logo_file_id_files_id_fk" FOREIGN KEY ("logo_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_settings" ADD CONSTRAINT "invoice_settings_seal_file_id_files_id_fk" FOREIGN KEY ("seal_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoice_settings" ADD CONSTRAINT "invoice_settings_signature_file_id_files_id_fk" FOREIGN KEY ("signature_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inward_entries" ADD CONSTRAINT "inward_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inward_entries" ADD CONSTRAINT "inward_entries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inward_entries" ADD CONSTRAINT "inward_entries_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inward_items" ADD CONSTRAINT "inward_items_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "public"."inward_entries"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inward_returns" ADD CONSTRAINT "inward_returns_inward_item_id_fkey" FOREIGN KEY ("inward_item_id") REFERENCES "public"."inward_items"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inward_returns" ADD CONSTRAINT "inward_returns_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "public"."project_deliveries"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_opening_id_job_openings_id_fk" FOREIGN KEY ("opening_id") REFERENCES "public"."job_openings"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_cv_file_id_files_id_fk" FOREIGN KEY ("cv_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_bookings" ADD CONSTRAINT "job_bookings_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_bookings" ADD CONSTRAINT "job_bookings_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_bookings" ADD CONSTRAINT "job_bookings_operator_id_team_members_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_events" ADD CONSTRAINT "job_events_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_files" ADD CONSTRAINT "job_files_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "job_files" ADD CONSTRAINT "job_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_booking_id_job_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."job_bookings"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "job_time_logs" ADD CONSTRAINT "job_time_logs_operator_id_team_members_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_operator_id_team_members_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lab_changes" ADD CONSTRAINT "lab_changes_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_dept_report_settings" ADD CONSTRAINT "lab_dept_report_settings_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lab_dept_report_settings" ADD CONSTRAINT "lab_dept_report_settings_alternate_signatory_id_app_users_id_fk" FOREIGN KEY ("alternate_signatory_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_feasibility" ADD CONSTRAINT "lab_feasibility_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "lab_feasibility" ADD CONSTRAINT "lab_feasibility_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lab_feasibility" ADD CONSTRAINT "lab_feasibility_prepared_by_app_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_feasibility" ADD CONSTRAINT "lab_feasibility_checked_by_app_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_feasibility" ADD CONSTRAINT "lab_feasibility_approved_by_app_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_feasibility_rows" ADD CONSTRAINT "lab_feasibility_rows_form_id_lab_feasibility_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."lab_feasibility"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lab_feasibility_rows" ADD CONSTRAINT "lab_feasibility_rows_drawing_file_id_files_id_fk" FOREIGN KEY ("drawing_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_job_card_files" ADD CONSTRAINT "lab_job_card_files_card_id_lab_job_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."lab_job_cards"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lab_job_card_files" ADD CONSTRAINT "lab_job_card_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "lab_job_card_rows" ADD CONSTRAINT "lab_job_card_rows_card_id_lab_job_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."lab_job_cards"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lab_job_cards" ADD CONSTRAINT "lab_job_cards_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "lab_job_cards" ADD CONSTRAINT "lab_job_cards_prepared_by_app_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_job_cards" ADD CONSTRAINT "lab_job_cards_checked_by_app_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_job_cards" ADD CONSTRAINT "lab_job_cards_approved_by_app_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_outbox" ADD CONSTRAINT "lab_outbox_report_id_lab_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."lab_reports"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lab_outbox" ADD CONSTRAINT "lab_outbox_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_report_versions" ADD CONSTRAINT "lab_report_versions_report_id_lab_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."lab_reports"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_card_id_lab_job_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."lab_job_cards"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_sheet_id_lab_sheets_id_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."lab_sheets"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_tested_by_app_users_id_fk" FOREIGN KEY ("tested_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_reviewed_by_app_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_authorised_by_app_users_id_fk" FOREIGN KEY ("authorised_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_issued_by_app_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_reports" ADD CONSTRAINT "lab_reports_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_settings" ADD CONSTRAINT "lab_settings_report_logo_file_id_files_id_fk" FOREIGN KEY ("report_logo_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_settings" ADD CONSTRAINT "lab_settings_report_seal_file_id_files_id_fk" FOREIGN KEY ("report_seal_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_sheet_rows" ADD CONSTRAINT "lab_sheet_rows_sheet_id_lab_sheets_id_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."lab_sheets"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lab_sheets" ADD CONSTRAINT "lab_sheets_card_id_lab_job_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."lab_job_cards"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "lab_sheets" ADD CONSTRAINT "lab_sheets_template_id_lab_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."lab_templates"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "lab_sheets" ADD CONSTRAINT "lab_sheets_tested_by_app_users_id_fk" FOREIGN KEY ("tested_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_sheets" ADD CONSTRAINT "lab_sheets_checked_by_app_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_sheets" ADD CONSTRAINT "lab_sheets_approved_by_app_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_signoffs" ADD CONSTRAINT "lab_signoffs_signature_file_id_files_id_fk" FOREIGN KEY ("signature_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_templates" ADD CONSTRAINT "lab_templates_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lab_tests" ADD CONSTRAINT "lab_tests_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lab_tests" ADD CONSTRAINT "lab_tests_template_id_lab_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."lab_templates"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lab_ulr_prefixes" ADD CONSTRAINT "lab_ulr_prefixes_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lead_customer_types" ADD CONSTRAINT "lead_customer_types_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lead_customer_types" ADD CONSTRAINT "lead_customer_types_type_id_crm_customer_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."crm_customer_types"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lead_departments" ADD CONSTRAINT "lead_departments_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lead_departments" ADD CONSTRAINT "lead_departments_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lead_files" ADD CONSTRAINT "lead_files_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lead_files" ADD CONSTRAINT "lead_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lead_inwards" ADD CONSTRAINT "lead_inwards_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lead_inwards" ADD CONSTRAINT "lead_inwards_inward_entry_id_fkey" FOREIGN KEY ("inward_entry_id") REFERENCES "public"."inward_entries"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lead_inwards" ADD CONSTRAINT "lead_inwards_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lead_inwards" ADD CONSTRAINT "lead_inwards_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "lead_services" ADD CONSTRAINT "lead_services_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lead_services" ADD CONSTRAINT "lead_services_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "lead_tags" ADD CONSTRAINT "lead_tags_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "lead_tags" ADD CONSTRAINT "lead_tags_tag_id_crm_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."crm_tags"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_source_id_crm_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crm_sources"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_stage_id_crm_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."crm_stages"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_assigned_to_team_members_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_lost_reason_id_crm_lost_reasons_id_fk" FOREIGN KEY ("lost_reason_id") REFERENCES "public"."crm_lost_reasons"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_senior_contact_id_crm_contacts_id_fk" FOREIGN KEY ("senior_contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_po_file_id_files_id_fk" FOREIGN KEY ("po_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_po_recorded_by_app_users_id_fk" FOREIGN KEY ("po_recorded_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_outsourced_by_app_users_id_fk" FOREIGN KEY ("outsourced_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "leads" ADD CONSTRAINT "leads_project_stage_id_project_stages_id_fk" FOREIGN KEY ("project_stage_id") REFERENCES "public"."project_stages"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "machine_blocks" ADD CONSTRAINT "machine_blocks_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "machine_blocks" ADD CONSTRAINT "machine_blocks_inv_document_id_inv_documents_id_fk" FOREIGN KEY ("inv_document_id") REFERENCES "public"."inv_documents"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "machine_services" ADD CONSTRAINT "machine_services_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "machine_services" ADD CONSTRAINT "machine_services_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "machines" ADD CONSTRAINT "machines_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "mnt_amc_machines" ADD CONSTRAINT "mnt_amc_machines_amc_id_mnt_amcs_id_fk" FOREIGN KEY ("amc_id") REFERENCES "public"."mnt_amcs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "mnt_amc_machines" ADD CONSTRAINT "mnt_amc_machines_equipment_id_mnt_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."mnt_equipment"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "mnt_amc_visits" ADD CONSTRAINT "mnt_amc_visits_amc_id_mnt_amcs_id_fk" FOREIGN KEY ("amc_id") REFERENCES "public"."mnt_amcs"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "mnt_amc_visits" ADD CONSTRAINT "mnt_amc_visits_report_file_id_files_id_fk" FOREIGN KEY ("report_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_amc_visits" ADD CONSTRAINT "mnt_amc_visits_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_amcs" ADD CONSTRAINT "mnt_amcs_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "mnt_amcs" ADD CONSTRAINT "mnt_amcs_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_amcs" ADD CONSTRAINT "mnt_amcs_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_calibrations" ADD CONSTRAINT "mnt_calibrations_equipment_id_mnt_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."mnt_equipment"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "mnt_calibrations" ADD CONSTRAINT "mnt_calibrations_agency_vendor_id_vendors_id_fk" FOREIGN KEY ("agency_vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_calibrations" ADD CONSTRAINT "mnt_calibrations_certificate_file_id_files_id_fk" FOREIGN KEY ("certificate_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_calibrations" ADD CONSTRAINT "mnt_calibrations_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_downtime" ADD CONSTRAINT "mnt_downtime_equipment_id_mnt_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."mnt_equipment"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "mnt_downtime" ADD CONSTRAINT "mnt_downtime_request_id_mnt_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."mnt_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_downtime" ADD CONSTRAINT "mnt_downtime_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_equipment" ADD CONSTRAINT "mnt_equipment_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "mnt_equipment" ADD CONSTRAINT "mnt_equipment_facility_id_quote_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."quote_facilities"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_equipment" ADD CONSTRAINT "mnt_equipment_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_equipment" ADD CONSTRAINT "mnt_equipment_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_history" ADD CONSTRAINT "mnt_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_pm_schedules" ADD CONSTRAINT "mnt_pm_schedules_equipment_id_mnt_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."mnt_equipment"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "mnt_requests" ADD CONSTRAINT "mnt_requests_equipment_id_mnt_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."mnt_equipment"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "mnt_requests" ADD CONSTRAINT "mnt_requests_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "mnt_requests" ADD CONSTRAINT "mnt_requests_raised_by_app_users_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_requests" ADD CONSTRAINT "mnt_requests_assigned_to_app_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_requests" ADD CONSTRAINT "mnt_requests_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "mnt_requests" ADD CONSTRAINT "mnt_requests_pm_schedule_id_mnt_pm_schedules_id_fk" FOREIGN KEY ("pm_schedule_id") REFERENCES "public"."mnt_pm_schedules"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "org_leaders" ADD CONSTRAINT "org_leaders_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "project_challan_items" ADD CONSTRAINT "project_challan_items_challan_id_fkey" FOREIGN KEY ("challan_id") REFERENCES "public"."project_challans"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_challan_items" ADD CONSTRAINT "project_challan_items_out_item_id_fkey" FOREIGN KEY ("out_item_id") REFERENCES "public"."project_challan_items"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_challans" ADD CONSTRAINT "project_challans_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_challans" ADD CONSTRAINT "project_challans_out_challan_id_fkey" FOREIGN KEY ("out_challan_id") REFERENCES "public"."project_challans"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_challans" ADD CONSTRAINT "project_challans_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_challans" ADD CONSTRAINT "project_challans_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_deliveries" ADD CONSTRAINT "project_deliveries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_deliveries" ADD CONSTRAINT "project_deliveries_sent_by_fkey" FOREIGN KEY ("sent_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_events" ADD CONSTRAINT "project_events_by_user_id_fkey" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_events" ADD CONSTRAINT "project_events_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_plan_entries" ADD CONSTRAINT "project_plan_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_plan_entries" ADD CONSTRAINT "project_plan_entries_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "public"."quote_facilities"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_plan_entries" ADD CONSTRAINT "project_plan_entries_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."project_plans"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_plan_notes" ADD CONSTRAINT "project_plan_notes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_plan_notes" ADD CONSTRAINT "project_plan_notes_email_id_fkey" FOREIGN KEY ("email_id") REFERENCES "public"."crm_lead_emails"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_plan_notes" ADD CONSTRAINT "project_plan_notes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_ended_by_app_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_dept_code_fkey" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_plans" ADD CONSTRAINT "project_plans_started_by_fkey" FOREIGN KEY ("started_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_stages" ADD CONSTRAINT "project_stages_owner_user_id_app_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_done_by_fkey" FOREIGN KEY ("done_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "public"."project_stages"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "project_vendor_reports" ADD CONSTRAINT "project_vendor_reports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "project_vendor_reports" ADD CONSTRAINT "project_vendor_reports_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "project_vendor_reports" ADD CONSTRAINT "project_vendor_reports_challan_id_project_challans_id_fk" FOREIGN KEY ("challan_id") REFERENCES "public"."project_challans"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "project_vendor_reports" ADD CONSTRAINT "project_vendor_reports_added_by_app_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "projects" ADD CONSTRAINT "projects_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "projects" ADD CONSTRAINT "projects_current_stage_id_fkey" FOREIGN KEY ("current_stage_id") REFERENCES "public"."project_stages"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "projects" ADD CONSTRAINT "projects_dept_code_fkey" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "projects" ADD CONSTRAINT "projects_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "projects" ADD CONSTRAINT "projects_opened_by_fkey" FOREIGN KEY ("opened_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "projects" ADD CONSTRAINT "projects_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "quotation_items" ADD CONSTRAINT "quotation_items_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "quotation_items" ADD CONSTRAINT "quotation_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_payment_term_id_fkey" FOREIGN KEY ("payment_term_id") REFERENCES "public"."crm_payment_terms"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_dept_settings" ADD CONSTRAINT "quote_dept_settings_dept_code_fkey" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "quote_facilities" ADD CONSTRAINT "quote_facilities_dept_code_fkey" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "quote_negotiations" ADD CONSTRAINT "quote_negotiations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_negotiations" ADD CONSTRAINT "quote_negotiations_email_id_fkey" FOREIGN KEY ("email_id") REFERENCES "public"."crm_lead_emails"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_negotiations" ADD CONSTRAINT "quote_negotiations_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_negotiations" ADD CONSTRAINT "quote_negotiations_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "quote_rate_contracts" ADD CONSTRAINT "quote_rate_contracts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "quote_rate_contracts" ADD CONSTRAINT "quote_rate_contracts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_rate_contracts" ADD CONSTRAINT "quote_rate_contracts_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_rates" ADD CONSTRAINT "quote_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "quote_rates" ADD CONSTRAINT "quote_rates_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_email_file_id_fkey" FOREIGN KEY ("email_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_email_id_fkey" FOREIGN KEY ("email_id") REFERENCES "public"."crm_lead_emails"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_po_file_id_fkey" FOREIGN KEY ("po_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "quote_signoffs" ADD CONSTRAINT "quote_signoffs_signature_file_id_fkey" FOREIGN KEY ("signature_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_sales_order_id_sales_orders_id_fk" FOREIGN KEY ("sales_order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_revision_id_quote_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."quote_revisions"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_po_file_id_files_id_fk" FOREIGN KEY ("po_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_confirmed_by_app_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_override_by_app_users_id_fk" FOREIGN KEY ("override_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "services" ADD CONSTRAINT "services_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "settings" ADD CONSTRAINT "settings_nda_template_file_id_files_id_fk" FOREIGN KEY ("nda_template_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "shared_devices" ADD CONSTRAINT "shared_devices_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_quotation_item_id_quotation_items_id_fk" FOREIGN KEY ("quotation_item_id") REFERENCES "public"."quotation_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trf_forms" ADD CONSTRAINT "trf_forms_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trf_forms" ADD CONSTRAINT "trf_forms_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "trf_outbox" ADD CONSTRAINT "trf_outbox_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "trf_outbox" ADD CONSTRAINT "trf_outbox_trf_id_fkey" FOREIGN KEY ("trf_id") REFERENCES "public"."trf_forms"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_departments" ADD CONSTRAINT "user_departments_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_departments" ADD CONSTRAINT "user_departments_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_booking_events" ADD CONSTRAINT "venue_booking_events_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_hall_id_venue_halls_id_fk" FOREIGN KEY ("hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_decided_by_user_id_app_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_created_by_user_id_app_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_days" ADD CONSTRAINT "venue_days_hall_id_venue_halls_id_fk" FOREIGN KEY ("hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "venue_days" ADD CONSTRAINT "venue_days_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "venue_hall_images" ADD CONSTRAINT "venue_hall_images_hall_id_venue_halls_id_fk" FOREIGN KEY ("hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "venue_halls" ADD CONSTRAINT "venue_halls_part_of_hall_id_venue_halls_id_fk" FOREIGN KEY ("part_of_hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "venue_payments" ADD CONSTRAINT "venue_payments_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_payments" ADD CONSTRAINT "venue_payments_recorded_by_user_id_app_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_refunds" ADD CONSTRAINT "venue_refunds_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_refunds" ADD CONSTRAINT "venue_refunds_payment_id_venue_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."venue_payments"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "venue_refunds" ADD CONSTRAINT "venue_refunds_created_by_user_id_app_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "website_files" ADD CONSTRAINT "website_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "website_routes" ADD CONSTRAINT "website_routes_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "website_routes" ADD CONSTRAINT "website_routes_assignee_id_team_members_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_attachments" ADD CONSTRAINT "pa_attachments_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_attachments" ADD CONSTRAINT "pa_attachments_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_vendor_request_id_pa_vendor_requests_id_fk" FOREIGN KEY ("vendor_request_id") REFERENCES "public"."pa_vendor_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_actor_user_id_app_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_authorities" ADD CONSTRAINT "pa_authorities_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_authorities" ADD CONSTRAINT "pa_authorities_employee_id_pa_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_branches" ADD CONSTRAINT "pa_branches_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_branches" ADD CONSTRAINT "pa_branches_erp_id_branches_id_fk" FOREIGN KEY ("erp_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_cash_voucher_items" ADD CONSTRAINT "pa_cash_voucher_items_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_cash_voucher_items" ADD CONSTRAINT "pa_cash_voucher_items_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_cash_voucher_items" ADD CONSTRAINT "pa_cash_voucher_items_attachment_id_pa_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."pa_attachments"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pa_departments" ADD CONSTRAINT "pa_departments_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_departments" ADD CONSTRAINT "pa_departments_head_employee_id_pa_employees_id_fk" FOREIGN KEY ("head_employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_departments" ADD CONSTRAINT "pa_departments_erp_code_departments_code_fk" FOREIGN KEY ("erp_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_designations" ADD CONSTRAINT "pa_designations_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_designations" ADD CONSTRAINT "pa_designations_erp_id_designations_id_fk" FOREIGN KEY ("erp_id") REFERENCES "public"."designations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_document_rules" ADD CONSTRAINT "pa_document_rules_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employee_authorities" ADD CONSTRAINT "pa_employee_authorities_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employee_authorities" ADD CONSTRAINT "pa_employee_authorities_employee_id_pa_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_employee_authorities" ADD CONSTRAINT "pa_employee_authorities_authority_id_pa_authorities_id_fk" FOREIGN KEY ("authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_department_id_pa_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."pa_departments"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_branch_id_pa_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."pa_branches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_designation_id_pa_designations_id_fk" FOREIGN KEY ("designation_id") REFERENCES "public"."pa_designations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_reporting_manager_id_pa_employees_id_fk" FOREIGN KEY ("reporting_manager_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_app_user_id_app_users_id_fk" FOREIGN KEY ("app_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_member_roles" ADD CONSTRAINT "pa_member_roles_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_member_roles" ADD CONSTRAINT "pa_member_roles_member_id_pa_org_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_member_roles" ADD CONSTRAINT "pa_member_roles_role_id_pa_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."pa_roles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_options" ADD CONSTRAINT "pa_options_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_app_user_id_app_users_id_fk" FOREIGN KEY ("app_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_employee_id_pa_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_authority_id_pa_authorities_id_fk" FOREIGN KEY ("authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_payment_entries" ADD CONSTRAINT "pa_payment_entries_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_payment_entries" ADD CONSTRAINT "pa_payment_entries_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_authority_id_pa_authorities_id_fk" FOREIGN KEY ("authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_submitted_by_member_id_pa_org_members_id_fk" FOREIGN KEY ("submitted_by_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_workflow_id_pa_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."pa_workflows"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_refund_review_history" ADD CONSTRAINT "pa_refund_review_history_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_refund_review_history" ADD CONSTRAINT "pa_refund_review_history_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_refund_reviews" ADD CONSTRAINT "pa_refund_reviews_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_refund_reviews" ADD CONSTRAINT "pa_refund_reviews_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_refund_reviews" ADD CONSTRAINT "pa_refund_reviews_decided_by_authority_id_pa_authorities_id_fk" FOREIGN KEY ("decided_by_authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_acted_by_member_id_pa_org_members_id_fk" FOREIGN KEY ("acted_by_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_request_types" ADD CONSTRAINT "pa_request_types_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_vendor_id_pa_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."pa_vendors"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_pending_vendor_request_id_pa_vendor_requests_id_fk" FOREIGN KEY ("pending_vendor_request_id") REFERENCES "public"."pa_vendor_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_submitted_by_member_id_pa_org_members_id_fk" FOREIGN KEY ("submitted_by_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_recommending_authority_id_pa_authorities_id_fk" FOREIGN KEY ("recommending_authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_workflow_id_pa_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."pa_workflows"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_roles" ADD CONSTRAINT "pa_roles_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_serial_counters" ADD CONSTRAINT "pa_serial_counters_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendor_bank_accounts" ADD CONSTRAINT "pa_vendor_bank_accounts_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendor_bank_accounts" ADD CONSTRAINT "pa_vendor_bank_accounts_vendor_id_pa_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."pa_vendors"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendor_bank_accounts" ADD CONSTRAINT "pa_vendor_bank_accounts_source_request_id_pa_requests_id_fk" FOREIGN KEY ("source_request_id") REFERENCES "public"."pa_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendor_requests" ADD CONSTRAINT "pa_vendor_requests_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendor_requests" ADD CONSTRAINT "pa_vendor_requests_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendor_requests" ADD CONSTRAINT "pa_vendor_requests_approved_vendor_id_pa_vendors_id_fk" FOREIGN KEY ("approved_vendor_id") REFERENCES "public"."pa_vendors"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendors" ADD CONSTRAINT "pa_vendors_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_vendors" ADD CONSTRAINT "pa_vendors_inv_supplier_id_inv_suppliers_id_fk" FOREIGN KEY ("inv_supplier_id") REFERENCES "public"."inv_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_workflow_id_pa_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."pa_workflows"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_approver_member_id_pa_org_members_id_fk" FOREIGN KEY ("approver_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_approver_role_id_pa_roles_id_fk" FOREIGN KEY ("approver_role_id") REFERENCES "public"."pa_roles"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_alternate_member_id_pa_org_members_id_fk" FOREIGN KEY ("alternate_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_workflows" ADD CONSTRAINT "pa_workflows_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "pa_workflows" ADD CONSTRAINT "pa_workflows_department_id_pa_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."pa_departments"("id") ON DELETE no action ON UPDATE no action;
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
ALTER TABLE "att_leave_adjustments" ADD CONSTRAINT "att_leave_adjustments_leave_type_id_att_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."att_leave_types"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "att_leave_balances" ADD CONSTRAINT "att_leave_balances_leave_type_id_att_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."att_leave_types"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "att_leave_requests" ADD CONSTRAINT "att_leave_requests_leave_type_id_att_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."att_leave_types"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "att_time_logs" ADD CONSTRAINT "att_time_logs_project_id_att_time_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."att_time_projects"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "att_user_profiles" ADD CONSTRAINT "att_user_profiles_shift_id_att_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."att_shifts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_dept_margins" ADD CONSTRAINT "pur_dept_margins_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_enquiries" ADD CONSTRAINT "pur_enquiries_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_enquiries" ADD CONSTRAINT "pur_enquiries_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_enquiry_files" ADD CONSTRAINT "pur_enquiry_files_enquiry_id_pur_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."pur_enquiries"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_enquiry_files" ADD CONSTRAINT "pur_enquiry_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_enquiry_files" ADD CONSTRAINT "pur_enquiry_files_added_by_app_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_enquiry_vendors" ADD CONSTRAINT "pur_enquiry_vendors_enquiry_id_pur_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."pur_enquiries"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_enquiry_vendors" ADD CONSTRAINT "pur_enquiry_vendors_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_enquiry_vendors" ADD CONSTRAINT "pur_enquiry_vendors_sent_by_app_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_enquiry_vendors" ADD CONSTRAINT "pur_enquiry_vendors_reply_file_id_files_id_fk" FOREIGN KEY ("reply_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_enquiry_vendors" ADD CONSTRAINT "pur_enquiry_vendors_replied_by_app_users_id_fk" FOREIGN KEY ("replied_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grn_lines" ADD CONSTRAINT "pur_grn_lines_grn_id_pur_grns_id_fk" FOREIGN KEY ("grn_id") REFERENCES "public"."pur_grns"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_grn_lines" ADD CONSTRAINT "pur_grn_lines_order_line_id_pur_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."pur_order_lines"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grn_lines" ADD CONSTRAINT "pur_grn_lines_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_order_id_pur_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."pur_orders"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_challan_file_id_files_id_fk" FOREIGN KEY ("challan_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_inspection_file_id_files_id_fk" FOREIGN KEY ("inspection_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_inv_document_id_inv_documents_id_fk" FOREIGN KEY ("inv_document_id") REFERENCES "public"."inv_documents"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_reversal_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("reversal_flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_reversal_document_id_inv_documents_id_fk" FOREIGN KEY ("reversal_document_id") REFERENCES "public"."inv_documents"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_grns" ADD CONSTRAINT "pur_grns_received_by_app_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_negotiations" ADD CONSTRAINT "pur_negotiations_quote_id_pur_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."pur_quotes"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_negotiations" ADD CONSTRAINT "pur_negotiations_by_user_app_users_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_order_amendments" ADD CONSTRAINT "pur_order_amendments_order_id_pur_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."pur_orders"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_order_amendments" ADD CONSTRAINT "pur_order_amendments_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_order_amendments" ADD CONSTRAINT "pur_order_amendments_asked_by_app_users_id_fk" FOREIGN KEY ("asked_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_order_lines" ADD CONSTRAINT "pur_order_lines_order_id_pur_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."pur_orders"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_order_lines" ADD CONSTRAINT "pur_order_lines_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_order_versions" ADD CONSTRAINT "pur_order_versions_order_id_pur_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."pur_orders"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_order_versions" ADD CONSTRAINT "pur_order_versions_changed_by_app_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_request_id_pur_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pur_requests"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_pcs_id_pur_pcs_id_fk" FOREIGN KEY ("pcs_id") REFERENCES "public"."pur_pcs"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_contract_id_pur_vendor_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."pur_vendor_contracts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_outbox" ADD CONSTRAINT "pur_outbox_order_id_pur_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."pur_orders"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_outbox" ADD CONSTRAINT "pur_outbox_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_payment_links" ADD CONSTRAINT "pur_payment_links_payment_request_id_pa_requests_id_fk" FOREIGN KEY ("payment_request_id") REFERENCES "public"."pa_requests"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_payment_links" ADD CONSTRAINT "pur_payment_links_order_id_pur_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."pur_orders"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_payment_links" ADD CONSTRAINT "pur_payment_links_grn_id_pur_grns_id_fk" FOREIGN KEY ("grn_id") REFERENCES "public"."pur_grns"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_payment_links" ADD CONSTRAINT "pur_payment_links_linked_by_app_users_id_fk" FOREIGN KEY ("linked_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_pcs" ADD CONSTRAINT "pur_pcs_request_id_pur_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pur_requests"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_pcs" ADD CONSTRAINT "pur_pcs_chosen_quote_id_pur_quotes_id_fk" FOREIGN KEY ("chosen_quote_id") REFERENCES "public"."pur_quotes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_pcs" ADD CONSTRAINT "pur_pcs_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_pcs" ADD CONSTRAINT "pur_pcs_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_pcs_versions" ADD CONSTRAINT "pur_pcs_versions_pcs_id_pur_pcs_id_fk" FOREIGN KEY ("pcs_id") REFERENCES "public"."pur_pcs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_pcs_versions" ADD CONSTRAINT "pur_pcs_versions_by_user_app_users_id_fk" FOREIGN KEY ("by_user") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_quotes" ADD CONSTRAINT "pur_quotes_request_id_pur_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pur_requests"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_quotes" ADD CONSTRAINT "pur_quotes_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_quotes" ADD CONSTRAINT "pur_quotes_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_quotes" ADD CONSTRAINT "pur_quotes_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_request_files" ADD CONSTRAINT "pur_request_files_request_id_pur_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pur_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_request_files" ADD CONSTRAINT "pur_request_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_request_lines" ADD CONSTRAINT "pur_request_lines_request_id_pur_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pur_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_request_lines" ADD CONSTRAINT "pur_request_lines_item_id_inv_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inv_items"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_request_vendors" ADD CONSTRAINT "pur_request_vendors_request_id_pur_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pur_requests"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_request_vendors" ADD CONSTRAINT "pur_request_vendors_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_requests" ADD CONSTRAINT "pur_requests_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_requests" ADD CONSTRAINT "pur_requests_requested_by_app_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_requests" ADD CONSTRAINT "pur_requests_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_requests" ADD CONSTRAINT "pur_requests_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_requests" ADD CONSTRAINT "pur_requests_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_vendor_contracts" ADD CONSTRAINT "pur_vendor_contracts_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_vendor_contracts" ADD CONSTRAINT "pur_vendor_contracts_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_vendor_contracts" ADD CONSTRAINT "pur_vendor_contracts_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_vendor_contracts" ADD CONSTRAINT "pur_vendor_contracts_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_vendor_contracts" ADD CONSTRAINT "pur_vendor_contracts_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_vendor_profiles" ADD CONSTRAINT "pur_vendor_profiles_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pur_vendor_profiles" ADD CONSTRAINT "pur_vendor_profiles_agreement_file_id_files_id_fk" FOREIGN KEY ("agreement_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_vendor_profiles" ADD CONSTRAINT "pur_vendor_profiles_registered_by_app_users_id_fk" FOREIGN KEY ("registered_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pur_vendor_services" ADD CONSTRAINT "pur_vendor_services_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pur_vendor_services" ADD CONSTRAINT "pur_vendor_services_category_id_inv_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."inv_categories"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "dash_figures" ADD CONSTRAINT "dash_figures_dept_code_fkey" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "dash_figures" ADD CONSTRAINT "dash_figures_set_by_fkey" FOREIGN KEY ("set_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "dash_history" ADD CONSTRAINT "dash_history_by_user_id_fkey" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_agreement_periods" ADD CONSTRAINT "adm_agreement_periods_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."adm_agreements"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "adm_agreement_periods" ADD CONSTRAINT "adm_agreement_periods_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_agreements" ADD CONSTRAINT "adm_agreements_tenant_id_adm_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."adm_tenants"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_agreements" ADD CONSTRAINT "adm_agreements_space_id_adm_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."adm_spaces"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_agreements" ADD CONSTRAINT "adm_agreements_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_agreements" ADD CONSTRAINT "adm_agreements_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_bill_services" ADD CONSTRAINT "adm_bill_services_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_electricity_terms" ADD CONSTRAINT "adm_electricity_terms_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."adm_agreements"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "adm_electricity_terms" ADD CONSTRAINT "adm_electricity_terms_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_expense_heads" ADD CONSTRAINT "adm_expense_heads_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_expenses" ADD CONSTRAINT "adm_expenses_space_id_adm_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."adm_spaces"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_expenses" ADD CONSTRAINT "adm_expenses_head_id_adm_expense_heads_id_fk" FOREIGN KEY ("head_id") REFERENCES "public"."adm_expense_heads"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_expenses" ADD CONSTRAINT "adm_expenses_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_expenses" ADD CONSTRAINT "adm_expenses_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_history" ADD CONSTRAINT "adm_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_history" ADD CONSTRAINT "adm_history_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_meter_readings" ADD CONSTRAINT "adm_meter_readings_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."adm_agreements"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_meter_readings" ADD CONSTRAINT "adm_meter_readings_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_rate_requests" ADD CONSTRAINT "adm_rate_requests_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."adm_agreements"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_rate_requests" ADD CONSTRAINT "adm_rate_requests_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_rate_requests" ADD CONSTRAINT "adm_rate_requests_requested_by_app_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_rent_bills" ADD CONSTRAINT "adm_rent_bills_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."adm_agreements"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_rent_bills" ADD CONSTRAINT "adm_rent_bills_doc_id_invoice_docs_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "adm_rent_bills" ADD CONSTRAINT "adm_rent_bills_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_request_lists" ADD CONSTRAINT "adm_request_lists_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_requests" ADD CONSTRAINT "adm_requests_category_id_adm_request_lists_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."adm_request_lists"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_requests" ADD CONSTRAINT "adm_requests_place_id_adm_request_lists_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."adm_request_lists"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_requests" ADD CONSTRAINT "adm_requests_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_requests" ADD CONSTRAINT "adm_requests_raised_by_app_users_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_settings" ADD CONSTRAINT "adm_settings_bill_dept_code_departments_code_fk" FOREIGN KEY ("bill_dept_code") REFERENCES "public"."departments"("code") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_spaces" ADD CONSTRAINT "adm_spaces_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_tenant_notes" ADD CONSTRAINT "adm_tenant_notes_tenant_id_adm_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."adm_tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "adm_tenant_notes" ADD CONSTRAINT "adm_tenant_notes_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_tenants" ADD CONSTRAINT "adm_tenants_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_tenants" ADD CONSTRAINT "adm_tenants_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_vendor_bills" ADD CONSTRAINT "adm_vendor_bills_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_vendor_bills" ADD CONSTRAINT "adm_vendor_bills_service_id_adm_bill_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."adm_bill_services"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "adm_vendor_bills" ADD CONSTRAINT "adm_vendor_bills_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_vendor_bills" ADD CONSTRAINT "adm_vendor_bills_payment_request_id_pa_requests_id_fk" FOREIGN KEY ("payment_request_id") REFERENCES "public"."pa_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "adm_vendor_bills" ADD CONSTRAINT "adm_vendor_bills_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_audits" ADD CONSTRAINT "doc_audits_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_audits" ADD CONSTRAINT "doc_audits_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_documents" ADD CONSTRAINT "doc_documents_type_id_doc_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."doc_types"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_documents" ADD CONSTRAINT "doc_documents_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_documents" ADD CONSTRAINT "doc_documents_owner_id_app_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_documents" ADD CONSTRAINT "doc_documents_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_findings" ADD CONSTRAINT "doc_findings_audit_id_doc_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."doc_audits"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_findings" ADD CONSTRAINT "doc_findings_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_findings" ADD CONSTRAINT "doc_findings_responsible_id_app_users_id_fk" FOREIGN KEY ("responsible_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_findings" ADD CONSTRAINT "doc_findings_closed_by_app_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_findings" ADD CONSTRAINT "doc_findings_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_history" ADD CONSTRAINT "doc_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_nabl_certificates" ADD CONSTRAINT "doc_nabl_certificates_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_nabl_tests" ADD CONSTRAINT "doc_nabl_tests_certificate_id_doc_nabl_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."doc_nabl_certificates"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "doc_settings" ADD CONSTRAINT "doc_settings_quality_manager_id_app_users_id_fk" FOREIGN KEY ("quality_manager_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_settings" ADD CONSTRAINT "doc_settings_nabl_mark_file_id_files_id_fk" FOREIGN KEY ("nabl_mark_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_versions" ADD CONSTRAINT "doc_versions_document_id_doc_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."doc_documents"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "doc_versions" ADD CONSTRAINT "doc_versions_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_versions" ADD CONSTRAINT "doc_versions_source_file_id_files_id_fk" FOREIGN KEY ("source_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "doc_versions" ADD CONSTRAINT "doc_versions_written_by_app_users_id_fk" FOREIGN KEY ("written_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_versions" ADD CONSTRAINT "doc_versions_checked_by_app_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "doc_versions" ADD CONSTRAINT "doc_versions_approved_by_app_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_attendance" ADD CONSTRAINT "trn_attendance_registration_id_trn_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."trn_registrations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_attendance" ADD CONSTRAINT "trn_attendance_marked_by_app_users_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_faculty" ADD CONSTRAINT "trn_faculty_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_faculty_evaluations" ADD CONSTRAINT "trn_faculty_evaluations_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_faculty_evaluations" ADD CONSTRAINT "trn_faculty_evaluations_faculty_id_trn_faculty_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "public"."trn_faculty"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_faculty_evaluations" ADD CONSTRAINT "trn_faculty_evaluations_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_faculty_feedback" ADD CONSTRAINT "trn_faculty_feedback_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_faculty_feedback" ADD CONSTRAINT "trn_faculty_feedback_faculty_id_trn_faculty_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "public"."trn_faculty"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_faculty_feedback" ADD CONSTRAINT "trn_faculty_feedback_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_feedback" ADD CONSTRAINT "trn_feedback_registration_id_trn_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."trn_registrations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_feedback" ADD CONSTRAINT "trn_feedback_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_history" ADD CONSTRAINT "trn_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_late_requests" ADD CONSTRAINT "trn_late_requests_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_late_requests" ADD CONSTRAINT "trn_late_requests_requested_by_app_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_late_requests" ADD CONSTRAINT "trn_late_requests_decided_by_app_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_money_lines" ADD CONSTRAINT "trn_money_lines_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_money_lines" ADD CONSTRAINT "trn_money_lines_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_programme_faculty" ADD CONSTRAINT "trn_programme_faculty_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "trn_programme_faculty" ADD CONSTRAINT "trn_programme_faculty_faculty_id_trn_faculty_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "public"."trn_faculty"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_programme_files" ADD CONSTRAINT "trn_programme_files_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_programme_files" ADD CONSTRAINT "trn_programme_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_programme_files" ADD CONSTRAINT "trn_programme_files_added_by_app_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_programmes" ADD CONSTRAINT "trn_programmes_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_programmes" ADD CONSTRAINT "trn_programmes_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_programmes" ADD CONSTRAINT "trn_programmes_invoice_doc_id_invoice_docs_id_fk" FOREIGN KEY ("invoice_doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_programmes" ADD CONSTRAINT "trn_programmes_venue_booking_id_venue_bookings_id_fk" FOREIGN KEY ("venue_booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_programmes" ADD CONSTRAINT "trn_programmes_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_registrations" ADD CONSTRAINT "trn_registrations_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_registrations" ADD CONSTRAINT "trn_registrations_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."crm_companies"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "trn_registrations" ADD CONSTRAINT "trn_registrations_invoice_doc_id_invoice_docs_id_fk" FOREIGN KEY ("invoice_doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "trn_registrations" ADD CONSTRAINT "trn_registrations_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_categories" ADD CONSTRAINT "inc_categories_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE cascade;
ALTER TABLE "inc_deposits" ADD CONSTRAINT "inc_deposits_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."adm_agreements"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_deposits" ADD CONSTRAINT "inc_deposits_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_extensions" ADD CONSTRAINT "inc_extensions_agreement_id_adm_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."adm_agreements"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_extensions" ADD CONSTRAINT "inc_extensions_flow_request_id_flow_requests_id_fk" FOREIGN KEY ("flow_request_id") REFERENCES "public"."flow_requests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_extensions" ADD CONSTRAINT "inc_extensions_requested_by_app_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_history" ADD CONSTRAINT "inc_history_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_profiles" ADD CONSTRAINT "inc_profiles_tenant_id_adm_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."adm_tenants"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_profiles" ADD CONSTRAINT "inc_profiles_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_requests" ADD CONSTRAINT "inc_requests_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_requests" ADD CONSTRAINT "inc_requests_category_id_inc_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."inc_categories"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_requests" ADD CONSTRAINT "inc_requests_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE cascade;
ALTER TABLE "inc_requests" ADD CONSTRAINT "inc_requests_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_alumni" ADD CONSTRAINT "inc_alumni_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_applicants" ADD CONSTRAINT "inc_applicants_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_applicants" ADD CONSTRAINT "inc_applicants_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_discounts" ADD CONSTRAINT "inc_discounts_facility_id_quote_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."quote_facilities"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inc_feedback" ADD CONSTRAINT "inc_feedback_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_feedback" ADD CONSTRAINT "inc_feedback_recorded_by_app_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_fees" ADD CONSTRAINT "inc_fees_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_fees" ADD CONSTRAINT "inc_fees_invoice_doc_id_invoice_docs_id_fk" FOREIGN KEY ("invoice_doc_id") REFERENCES "public"."invoice_docs"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_mentor_links" ADD CONSTRAINT "inc_mentor_links_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_mentor_links" ADD CONSTRAINT "inc_mentor_links_person_id_inc_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."inc_people"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_need_notes" ADD CONSTRAINT "inc_need_notes_need_id_inc_needs_id_fk" FOREIGN KEY ("need_id") REFERENCES "public"."inc_needs"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_need_notes" ADD CONSTRAINT "inc_need_notes_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_need_notes" ADD CONSTRAINT "inc_need_notes_by_user_id_app_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_needs" ADD CONSTRAINT "inc_needs_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_needs" ADD CONSTRAINT "inc_needs_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_round_applicants" ADD CONSTRAINT "inc_round_applicants_round_id_inc_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."inc_rounds"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_round_applicants" ADD CONSTRAINT "inc_round_applicants_applicant_id_inc_applicants_id_fk" FOREIGN KEY ("applicant_id") REFERENCES "public"."inc_applicants"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_round_applicants" ADD CONSTRAINT "inc_round_applicants_decided_by_app_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_round_jury" ADD CONSTRAINT "inc_round_jury_round_id_inc_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."inc_rounds"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_round_jury" ADD CONSTRAINT "inc_round_jury_person_id_inc_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."inc_people"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_rounds" ADD CONSTRAINT "inc_rounds_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_session_asks" ADD CONSTRAINT "inc_session_asks_programme_id_trn_programmes_id_fk" FOREIGN KEY ("programme_id") REFERENCES "public"."trn_programmes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inc_session_asks" ADD CONSTRAINT "inc_session_asks_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_usages" ADD CONSTRAINT "inc_usages_tenant_id_inc_profiles_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."inc_profiles"("tenant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inc_usages" ADD CONSTRAINT "inc_usages_facility_id_quote_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."quote_facilities"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inc_usages" ADD CONSTRAINT "inc_usages_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX "activity_log_created_idx" ON "activity_log" USING btree ("created_at");
CREATE INDEX "activity_log_user_idx" ON "activity_log" USING btree ("user_id","created_at");
CREATE INDEX "activity_log_entity_idx" ON "activity_log" USING btree ("entity_type","entity_id");
CREATE UNIQUE INDEX "api_rate_hits_bucket_idx" ON "api_rate_hits" USING btree ("bucket","window_start");
CREATE INDEX "api_rate_hits_window_idx" ON "api_rate_hits" USING btree ("window_start");
CREATE UNIQUE INDEX "api_requests_signature_idx" ON "api_requests" USING btree ("key_id","signature");
CREATE UNIQUE INDEX "api_requests_idempotency_idx" ON "api_requests" USING btree ("key_id","idempotency_key");
CREATE INDEX "api_requests_created_idx" ON "api_requests" USING btree ("created_at");
CREATE INDEX "auth_accounts_user_idx" ON "auth_accounts" USING btree ("user_id");
CREATE INDEX "auth_sessions_user_idx" ON "auth_sessions" USING btree ("user_id");
CREATE INDEX "company_issues_company_idx" ON "company_issues" USING btree ("company_id");
CREATE INDEX "crm_activities_lead_idx" ON "crm_activities" USING btree ("lead_id");
CREATE INDEX "crm_activities_due_idx" ON "crm_activities" USING btree ("due_date");
CREATE INDEX "crm_certificates_company_idx" ON "crm_certificates" USING btree ("company_id");
CREATE INDEX "crm_companies_name_idx" ON "crm_companies" USING btree ("name");
CREATE INDEX "crm_companies_customer_idx" ON "crm_companies" USING btree ("customer_id");
CREATE INDEX "crm_contact_emails_contact_idx" ON "crm_contact_emails" USING btree ("contact_id");
CREATE INDEX "crm_contact_emails_email_idx" ON "crm_contact_emails" USING btree ("email");
CREATE INDEX "crm_contact_phones_contact_idx" ON "crm_contact_phones" USING btree ("contact_id");
CREATE INDEX "crm_contact_phones_number_idx" ON "crm_contact_phones" USING btree ("number");
CREATE INDEX "crm_contacts_company_idx" ON "crm_contacts" USING btree ("company_id");
CREATE INDEX "crm_contacts_match_idx" ON "crm_contacts" USING btree ("possible_match_of") WHERE "crm_contacts"."possible_match_of" is not null;
CREATE UNIQUE INDEX "crm_lead_emails_message_idx" ON "crm_lead_emails" USING btree ("message_id");
CREATE INDEX "crm_lead_emails_lead_idx" ON "crm_lead_emails" USING btree ("lead_id");
CREATE INDEX "crm_lead_items_lead_idx" ON "crm_lead_items" USING btree ("lead_id");
CREATE INDEX "crm_ndas_company_idx" ON "crm_ndas" USING btree ("company_id");
CREATE INDEX "crm_ndas_lead_idx" ON "crm_ndas" USING btree ("lead_id");
CREATE INDEX "crm_stages_sort_idx" ON "crm_stages" USING btree ("sort_order");
CREATE UNIQUE INDEX "crm_stages_key_uq" ON "crm_stages" USING btree ("key") WHERE "crm_stages"."key" is not null;
CREATE INDEX "customers_name_idx" ON "customers" USING btree ("company_name");
CREATE INDEX "customers_crm_company_idx" ON "customers" USING btree ("crm_company_id");
CREATE UNIQUE INDEX "email_log_dedupe_idx" ON "email_log" USING btree ("dedupe_key");
CREATE INDEX "email_log_lead_idx" ON "email_log" USING btree ("lead_id");
CREATE INDEX "email_log_booking_idx" ON "email_log" USING btree ("booking_id");
CREATE INDEX "email_log_created_idx" ON "email_log" USING btree ("created_at");
CREATE INDEX "events_start_idx" ON "events" USING btree ("start_date");
CREATE INDEX "events_web_idx" ON "events" USING btree ("show_on_website","end_date");
CREATE INDEX "flow_requests_status_idx" ON "flow_requests" USING btree ("status","stage");
CREATE INDEX "flow_requests_subject_idx" ON "flow_requests" USING btree ("subject_kind","subject_id");
CREATE INDEX "flow_requests_by_idx" ON "flow_requests" USING btree ("requested_by");
CREATE INDEX "flow_steps_request_idx" ON "flow_steps" USING btree ("request_id");
CREATE INDEX "follow_ups_invoice_idx" ON "follow_ups" USING btree ("invoice_id");
CREATE UNIQUE INDEX "inv_batches_item_batch_idx" ON "inv_batches" USING btree ("item_id","batch_no");
CREATE INDEX "inv_batches_expiry_idx" ON "inv_batches" USING btree ("expiry_date");
CREATE INDEX "inv_count_lines_count_idx" ON "inv_count_lines" USING btree ("count_id");
CREATE UNIQUE INDEX "inv_documents_no_idx" ON "inv_documents" USING btree ("doc_no");
CREATE UNIQUE INDEX "inv_documents_type_fy_seq_idx" ON "inv_documents" USING btree ("type","fy","seq");
CREATE INDEX "inv_documents_date_idx" ON "inv_documents" USING btree ("doc_date");
CREATE INDEX "inv_documents_ticket_idx" ON "inv_documents" USING btree ("ticket_id");
CREATE INDEX "inv_documents_supplier_idx" ON "inv_documents" USING btree ("supplier_id");
CREATE UNIQUE INDEX "inv_items_code_idx" ON "inv_items" USING btree ("code");
CREATE INDEX "inv_items_name_idx" ON "inv_items" USING btree ("name");
CREATE INDEX "inv_movements_item_idx" ON "inv_movements" USING btree ("item_id","id");
CREATE INDEX "inv_movements_document_idx" ON "inv_movements" USING btree ("document_id");
CREATE INDEX "inv_suppliers_name_idx" ON "inv_suppliers" USING btree ("name");
CREATE INDEX "inv_suppliers_vendor_idx" ON "inv_suppliers" USING btree ("vendor_id");
CREATE UNIQUE INDEX "invoice_doc_lines_doc_line_uq" ON "invoice_doc_lines" USING btree ("doc_id","line_no");
CREATE INDEX "invoice_doc_lines_so_line_idx" ON "invoice_doc_lines" USING btree ("sales_order_line_id");
CREATE UNIQUE INDEX "invoice_docs_kind_number_uq" ON "invoice_docs" USING btree ("kind","number");
CREATE INDEX "invoice_docs_company_idx" ON "invoice_docs" USING btree ("company_id");
CREATE INDEX "invoice_docs_sales_order_idx" ON "invoice_docs" USING btree ("sales_order_id");
CREATE INDEX "invoice_docs_status_idx" ON "invoice_docs" USING btree ("status");
CREATE INDEX "invoice_docs_ref_idx" ON "invoice_docs" USING btree ("ref_doc_id");
CREATE INDEX "invoice_outbox_status_idx" ON "invoice_outbox" USING btree ("status");
CREATE INDEX "invoice_payment_voids_doc_idx" ON "invoice_payment_voids" USING btree ("doc_id");
CREATE UNIQUE INDEX "invoice_reminders_once_uq" ON "invoice_reminders" USING btree ("invoice_id","kind","sent_on");
CREATE UNIQUE INDEX "invoice_tax_codes_dept_name_uq" ON "invoice_tax_codes" USING btree ("dept_code","name");
CREATE INDEX "invoice_tax_codes_code_idx" ON "invoice_tax_codes" USING btree ("code");
CREATE UNIQUE INDEX "invoices_number_idx" ON "invoices" USING btree ("invoice_number");
CREATE INDEX "invoices_customer_idx" ON "invoices" USING btree ("customer_id");
CREATE UNIQUE INDEX "inward_entries_number_uq" ON "inward_entries" USING btree ("number");
CREATE INDEX "inward_entries_project_idx" ON "inward_entries" USING btree ("project_id");
CREATE INDEX "inward_entries_date_idx" ON "inward_entries" USING btree ("received_on");
CREATE INDEX "inward_items_entry_idx" ON "inward_items" USING btree ("entry_id");
CREATE INDEX "inward_returns_item_idx" ON "inward_returns" USING btree ("inward_item_id");
CREATE INDEX "inward_returns_delivery_idx" ON "inward_returns" USING btree ("delivery_id");
CREATE UNIQUE INDEX "job_applications_no_idx" ON "job_applications" USING btree ("application_no");
CREATE UNIQUE INDEX "job_applications_fy_seq_idx" ON "job_applications" USING btree ("fy","seq");
CREATE INDEX "job_applications_opening_idx" ON "job_applications" USING btree ("opening_id");
CREATE INDEX "job_applications_created_idx" ON "job_applications" USING btree ("created_at");
CREATE INDEX "job_bookings_machine_idx" ON "job_bookings" USING btree ("machine_id","start_at");
CREATE INDEX "job_bookings_job_idx" ON "job_bookings" USING btree ("job_id");
CREATE INDEX "job_events_job_idx" ON "job_events" USING btree ("job_id","created_at");
CREATE INDEX "job_time_logs_job_idx" ON "job_time_logs" USING btree ("job_id");
CREATE INDEX "jobs_status_idx" ON "jobs" USING btree ("status");
CREATE INDEX "lab_changes_entity_idx" ON "lab_changes" USING btree ("entity_kind","entity_id");
CREATE UNIQUE INDEX "lab_feasibility_lead_uq" ON "lab_feasibility" USING btree ("lead_id");
CREATE INDEX "lab_feasibility_status_idx" ON "lab_feasibility" USING btree ("status");
CREATE INDEX "lab_feasibility_rows_form_idx" ON "lab_feasibility_rows" USING btree ("form_id");
CREATE INDEX "lab_job_card_files_card_idx" ON "lab_job_card_files" USING btree ("card_id");
CREATE UNIQUE INDEX "lab_job_card_rows_uq" ON "lab_job_card_rows" USING btree ("card_id","row_key");
CREATE UNIQUE INDEX "lab_job_cards_project_uq" ON "lab_job_cards" USING btree ("project_id");
CREATE INDEX "lab_job_cards_status_idx" ON "lab_job_cards" USING btree ("status");
CREATE UNIQUE INDEX "lab_lists_key_value_uq" ON "lab_lists" USING btree ("list_key","value");
CREATE INDEX "lab_outbox_status_idx" ON "lab_outbox" USING btree ("status");
CREATE INDEX "lab_report_versions_report_idx" ON "lab_report_versions" USING btree ("report_id");
CREATE UNIQUE INDEX "lab_reports_number_uq" ON "lab_reports" USING btree ("number");
CREATE UNIQUE INDEX "lab_reports_card_sample_uq" ON "lab_reports" USING btree ("card_id","sample_no");
CREATE INDEX "lab_reports_status_idx" ON "lab_reports" USING btree ("status");
CREATE INDEX "lab_reports_issued_at_idx" ON "lab_reports" USING btree ("issued_at");
CREATE INDEX "lab_sheet_rows_sheet_idx" ON "lab_sheet_rows" USING btree ("sheet_id","table_key");
CREATE INDEX "lab_sheets_card_idx" ON "lab_sheets" USING btree ("card_id");
CREATE UNIQUE INDEX "lab_sheets_card_test_uq" ON "lab_sheets" USING btree ("card_id","test_name");
CREATE UNIQUE INDEX "lab_signoffs_form_pos_uq" ON "lab_signoffs" USING btree ("form_key","position");
CREATE UNIQUE INDEX "lab_templates_name_uq" ON "lab_templates" USING btree ("name");
CREATE UNIQUE INDEX "lab_templates_code_uq" ON "lab_templates" USING btree ("code");
CREATE UNIQUE INDEX "lab_tests_dept_name_uq" ON "lab_tests" USING btree ("dept_code","name");
CREATE INDEX "lead_events_lead_idx" ON "lead_events" USING btree ("lead_id","created_at");
CREATE UNIQUE INDEX "lead_files_lead_file_idx" ON "lead_files" USING btree ("lead_id","file_id");
CREATE UNIQUE INDEX "lead_inwards_number_uq" ON "lead_inwards" USING btree ("number");
CREATE INDEX "lead_inwards_lead_idx" ON "lead_inwards" USING btree ("lead_id");
CREATE INDEX "leads_company_idx" ON "leads" USING btree ("company_id");
CREATE INDEX "leads_project_stage_idx" ON "leads" USING btree ("project_stage_id");
CREATE UNIQUE INDEX "leads_lead_no_idx" ON "leads" USING btree ("lead_no");
CREATE UNIQUE INDEX "leads_website_ref_idx" ON "leads" USING btree ("website_ref");
CREATE UNIQUE INDEX "leads_fy_seq_idx" ON "leads" USING btree ("fy","seq");
CREATE INDEX "leads_stage_idx" ON "leads" USING btree ("stage_id");
CREATE INDEX "leads_customer_idx" ON "leads" USING btree ("customer_id");
CREATE INDEX "leads_assigned_idx" ON "leads" USING btree ("assigned_to");
CREATE INDEX "machine_blocks_machine_idx" ON "machine_blocks" USING btree ("machine_id","start_at");
CREATE UNIQUE INDEX "machines_code_idx" ON "machines" USING btree ("code");
CREATE INDEX "machines_dept_idx" ON "machines" USING btree ("dept_code");
CREATE INDEX "mnt_amc_machines_equipment_idx" ON "mnt_amc_machines" USING btree ("equipment_id");
CREATE INDEX "mnt_amc_visits_amc_idx" ON "mnt_amc_visits" USING btree ("amc_id","visited_on");
CREATE INDEX "mnt_amcs_ends_idx" ON "mnt_amcs" USING btree ("ends_on");
CREATE INDEX "mnt_calibrations_equipment_idx" ON "mnt_calibrations" USING btree ("equipment_id","calibrated_on");
CREATE INDEX "mnt_downtime_equipment_idx" ON "mnt_downtime" USING btree ("equipment_id","starts_at");
CREATE UNIQUE INDEX "mnt_equipment_id_uq" ON "mnt_equipment" USING btree (lower("equipment_id"));
CREATE UNIQUE INDEX "mnt_equipment_facility_uq" ON "mnt_equipment" USING btree ("facility_id") WHERE "mnt_equipment"."facility_id" is not null and "mnt_equipment"."status" <> 'RETIRED';
CREATE INDEX "mnt_equipment_dept_idx" ON "mnt_equipment" USING btree ("dept_code");
CREATE INDEX "mnt_equipment_due_idx" ON "mnt_equipment" USING btree ("next_due_on");
CREATE INDEX "mnt_history_entity_idx" ON "mnt_history" USING btree ("entity_kind","entity_id");
CREATE INDEX "mnt_pm_schedules_equipment_idx" ON "mnt_pm_schedules" USING btree ("equipment_id");
CREATE UNIQUE INDEX "mnt_requests_no_uq" ON "mnt_requests" USING btree ("request_no");
CREATE INDEX "mnt_requests_status_idx" ON "mnt_requests" USING btree ("status");
CREATE INDEX "mnt_requests_equipment_idx" ON "mnt_requests" USING btree ("equipment_id");
CREATE INDEX "payments_invoice_idx" ON "payments" USING btree ("invoice_id");
CREATE INDEX "project_challan_items_challan_idx" ON "project_challan_items" USING btree ("challan_id");
CREATE UNIQUE INDEX "project_challans_number_uq" ON "project_challans" USING btree ("number");
CREATE INDEX "project_challans_project_idx" ON "project_challans" USING btree ("project_id");
CREATE INDEX "project_challans_status_idx" ON "project_challans" USING btree ("direction","status");
CREATE INDEX "project_challans_order_idx" ON "project_challans" USING btree ("order_id");
CREATE UNIQUE INDEX "project_deliveries_number_uq" ON "project_deliveries" USING btree ("number");
CREATE INDEX "project_deliveries_project_idx" ON "project_deliveries" USING btree ("project_id");
CREATE INDEX "project_events_project_idx" ON "project_events" USING btree ("project_id","at");
CREATE INDEX "project_plan_entries_plan_idx" ON "project_plan_entries" USING btree ("plan_id");
CREATE INDEX "project_plan_entries_date_idx" ON "project_plan_entries" USING btree ("plan_date");
CREATE INDEX "project_plan_notes_project_idx" ON "project_plan_notes" USING btree ("project_id");
CREATE UNIQUE INDEX "project_plans_project_dept_uq" ON "project_plans" USING btree ("project_id","dept_code");
CREATE INDEX "project_stages_sort_idx" ON "project_stages" USING btree ("sort_order");
CREATE UNIQUE INDEX "project_stages_key_uq" ON "project_stages" USING btree ("key") WHERE "project_stages"."key" is not null;
CREATE UNIQUE INDEX "project_steps_project_stage_uq" ON "project_steps" USING btree ("project_id","stage_id");
CREATE INDEX "project_steps_stage_idx" ON "project_steps" USING btree ("stage_id");
CREATE INDEX "project_vendor_reports_project_idx" ON "project_vendor_reports" USING btree ("project_id");
CREATE INDEX "project_vendor_reports_file_idx" ON "project_vendor_reports" USING btree ("file_id");
CREATE UNIQUE INDEX "projects_lead_uq" ON "projects" USING btree ("lead_id");
CREATE INDEX "projects_status_idx" ON "projects" USING btree ("status");
CREATE INDEX "projects_promise_idx" ON "projects" USING btree ("promise_date");
CREATE INDEX "projects_dept_idx" ON "projects" USING btree ("dept_code");
CREATE INDEX "projects_stage_idx" ON "projects" USING btree ("current_stage_id");
CREATE UNIQUE INDEX "purchase_orders_customer_po_idx" ON "purchase_orders" USING btree ("customer_id","po_number");
CREATE INDEX "quotation_items_quotation_idx" ON "quotation_items" USING btree ("quotation_id");
CREATE INDEX "quotations_company_idx" ON "quotations" USING btree ("company_id");
CREATE UNIQUE INDEX "quotations_quote_no_idx" ON "quotations" USING btree ("quote_no");
CREATE INDEX "quotations_lead_idx" ON "quotations" USING btree ("lead_id");
CREATE UNIQUE INDEX "quotations_fy_seq_idx" ON "quotations" USING btree ("fy","seq");
CREATE INDEX "quotations_customer_idx" ON "quotations" USING btree ("customer_id");
CREATE INDEX "quotations_date_idx" ON "quotations" USING btree ("quote_date");
CREATE INDEX "quote_facilities_dept_idx" ON "quote_facilities" USING btree ("dept_code");
CREATE INDEX "quote_negotiations_quotation_idx" ON "quote_negotiations" USING btree ("quotation_id");
CREATE INDEX "quote_rate_contracts_company_idx" ON "quote_rate_contracts" USING btree ("company_id");
CREATE INDEX "quote_rates_company_idx" ON "quote_rates" USING btree ("company_id");
CREATE INDEX "quote_revisions_quotation_idx" ON "quote_revisions" USING btree ("quotation_id");
CREATE UNIQUE INDEX "roles_authority_level_uq" ON "roles" USING btree ("authority_level") WHERE "roles"."authority_level" is not null;
CREATE UNIQUE INDEX "sales_order_lines_order_line_uq" ON "sales_order_lines" USING btree ("sales_order_id","line_no");
CREATE UNIQUE INDEX "sales_orders_number_uq" ON "sales_orders" USING btree ("number");
CREATE INDEX "sales_orders_quotation_idx" ON "sales_orders" USING btree ("quotation_id");
CREATE INDEX "sales_orders_company_idx" ON "sales_orders" USING btree ("company_id");
CREATE INDEX "services_dept_idx" ON "services" USING btree ("dept_code");
CREATE INDEX "sign_in_attempts_email_idx" ON "sign_in_attempts" USING btree ("email","created_at");
CREATE INDEX "sign_in_attempts_ip_idx" ON "sign_in_attempts" USING btree ("ip","created_at");
CREATE INDEX "ticket_events_ticket_idx" ON "ticket_events" USING btree ("ticket_id","created_at");
CREATE UNIQUE INDEX "tickets_ticket_no_idx" ON "tickets" USING btree ("ticket_no");
CREATE UNIQUE INDEX "tickets_fy_seq_idx" ON "tickets" USING btree ("fy","seq");
CREATE UNIQUE INDEX "tickets_quotation_item_idx" ON "tickets" USING btree ("quotation_item_id");
CREATE INDEX "tickets_stage_idx" ON "tickets" USING btree ("stage");
CREATE INDEX "tickets_customer_idx" ON "tickets" USING btree ("customer_id");
CREATE INDEX "tickets_quotation_idx" ON "tickets" USING btree ("quotation_id");
CREATE INDEX "tickets_invoice_idx" ON "tickets" USING btree ("invoice_id");
CREATE INDEX "trf_forms_lead_idx" ON "trf_forms" USING btree ("lead_id");
CREATE INDEX "trf_outbox_status_idx" ON "trf_outbox" USING btree ("status");
CREATE INDEX "venue_booking_events_booking_idx" ON "venue_booking_events" USING btree ("booking_id","created_at");
CREATE UNIQUE INDEX "venue_bookings_no_idx" ON "venue_bookings" USING btree ("booking_no");
CREATE UNIQUE INDEX "venue_bookings_code_idx" ON "venue_bookings" USING btree ("code");
CREATE INDEX "venue_bookings_hall_idx" ON "venue_bookings" USING btree ("hall_id","blocked_start");
CREATE INDEX "venue_bookings_status_idx" ON "venue_bookings" USING btree ("status");
CREATE UNIQUE INDEX "venue_days_hall_date_idx" ON "venue_days" USING btree ("hall_id","date");
CREATE INDEX "venue_days_date_idx" ON "venue_days" USING btree ("date");
CREATE UNIQUE INDEX "venue_halls_slug_idx" ON "venue_halls" USING btree ("slug");
CREATE UNIQUE INDEX "venue_payments_order_idx" ON "venue_payments" USING btree ("razorpay_order_id");
CREATE UNIQUE INDEX "venue_payments_payment_idx" ON "venue_payments" USING btree ("razorpay_payment_id");
CREATE INDEX "venue_payments_booking_idx" ON "venue_payments" USING btree ("booking_id");
CREATE INDEX "venue_refunds_booking_idx" ON "venue_refunds" USING btree ("booking_id");
CREATE UNIQUE INDEX "venue_refunds_razorpay_idx" ON "venue_refunds" USING btree ("razorpay_refund_id");
CREATE UNIQUE INDEX "website_files_file_idx" ON "website_files" USING btree ("file_id");
CREATE INDEX "pa_attachments_request_idx" ON "pa_attachments" USING btree ("request_id");
CREATE INDEX "pa_audit_log_org_idx" ON "pa_audit_log" USING btree ("org_id","created_at");
CREATE INDEX "pa_audit_log_request_idx" ON "pa_audit_log" USING btree ("request_id","created_at");
CREATE INDEX "pa_authorities_org_idx" ON "pa_authorities" USING btree ("org_id");
CREATE INDEX "pa_employees_org_idx" ON "pa_employees" USING btree ("org_id","full_name");
CREATE INDEX "pa_org_members_user_idx" ON "pa_org_members" USING btree ("app_user_id");
CREATE INDEX "pa_refund_requests_org_idx" ON "pa_refund_requests" USING btree ("org_id","created_at");
CREATE INDEX "pa_refund_review_history_idx" ON "pa_refund_review_history" USING btree ("refund_id");
CREATE INDEX "pa_request_approvals_request_idx" ON "pa_request_approvals" USING btree ("request_id");
CREATE INDEX "pa_request_approvals_refund_idx" ON "pa_request_approvals" USING btree ("refund_id");
CREATE INDEX "pa_requests_org_status_idx" ON "pa_requests" USING btree ("org_id","status","submitted_at");
CREATE INDEX "pa_requests_authority_idx" ON "pa_requests" USING btree ("org_id","recommending_authority_id");
CREATE INDEX "pa_vendor_requests_org_idx" ON "pa_vendor_requests" USING btree ("org_id","created_at");
CREATE INDEX "pa_vendors_org_idx" ON "pa_vendors" USING btree ("org_id","company_name");
CREATE INDEX "pa_workflows_org_idx" ON "pa_workflows" USING btree ("org_id","request_type");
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
CREATE UNIQUE INDEX "att_attendance_user_date_uq" ON "att_attendance" USING btree ("user_id","date");
CREATE INDEX "att_attendance_date_idx" ON "att_attendance" USING btree ("date");
CREATE UNIQUE INDEX "att_compoff_live_uq" ON "att_compoff_requests" USING btree ("user_id","worked_date") WHERE status in ('pending', 'approved', 'used');
CREATE INDEX "att_compoff_status_idx" ON "att_compoff_requests" USING btree ("status","approver_id");
CREATE UNIQUE INDEX "att_early_live_uq" ON "att_early_departures" USING btree ("user_id","date") WHERE status in ('pending', 'approved');
CREATE INDEX "att_early_status_idx" ON "att_early_departures" USING btree ("status","approver_id");
CREATE UNIQUE INDEX "att_holidays_date_uq" ON "att_holidays" USING btree ("date");
CREATE INDEX "att_holidays_year_idx" ON "att_holidays" USING btree ("year");
CREATE UNIQUE INDEX "hr_notifications_user_dedupe_uq" ON "hr_notifications" USING btree ("user_id","dedupe_key");
CREATE INDEX "hr_notifications_user_idx" ON "hr_notifications" USING btree ("user_id","created_at");
CREATE INDEX "att_leave_adjustments_user_idx" ON "att_leave_adjustments" USING btree ("user_id","year");
CREATE UNIQUE INDEX "att_leave_balances_uq" ON "att_leave_balances" USING btree ("user_id","leave_type_id","year");
CREATE INDEX "att_leave_requests_user_idx" ON "att_leave_requests" USING btree ("user_id","start_date");
CREATE INDEX "att_leave_requests_status_idx" ON "att_leave_requests" USING btree ("status","approver_id");
CREATE INDEX "att_leave_requests_dates_idx" ON "att_leave_requests" USING btree ("start_date","end_date");
CREATE UNIQUE INDEX "att_push_endpoint_uq" ON "att_push_subscriptions" USING btree ("endpoint");
CREATE INDEX "att_push_user_idx" ON "att_push_subscriptions" USING btree ("user_id");
CREATE UNIQUE INDEX "att_regularization_live_uq" ON "att_regularization_requests" USING btree ("user_id","date","is_future") WHERE status in ('pending', 'approved');
CREATE INDEX "att_regularization_status_idx" ON "att_regularization_requests" USING btree ("status","approver_id");
CREATE INDEX "att_time_logs_user_week_idx" ON "att_time_logs" USING btree ("user_id","week_start_date");
CREATE INDEX "att_time_logs_project_idx" ON "att_time_logs" USING btree ("project_id","date");
CREATE UNIQUE INDEX "att_timesheets_user_week_uq" ON "att_timesheets" USING btree ("user_id","week_start_date");
CREATE INDEX "att_timesheets_status_idx" ON "att_timesheets" USING btree ("status","approver_id");
CREATE UNIQUE INDEX "att_wfh_live_uq" ON "att_wfh_requests" USING btree ("user_id","date") WHERE status in ('pending', 'approved');
CREATE INDEX "att_wfh_status_idx" ON "att_wfh_requests" USING btree ("status","approver_id");
CREATE INDEX "att_wfh_date_idx" ON "att_wfh_requests" USING btree ("date");
CREATE UNIQUE INDEX "att_wishes_once_uq" ON "att_wishes" USING btree ("from_user_id","to_user_id","event_type","event_date");
CREATE INDEX "att_wishes_to_idx" ON "att_wishes" USING btree ("to_user_id","event_date");
CREATE UNIQUE INDEX "pur_enquiries_lead_no_uq" ON "pur_enquiries" USING btree ("lead_id","no");
CREATE INDEX "pur_enquiries_status_idx" ON "pur_enquiries" USING btree ("status");
CREATE INDEX "pur_enquiry_files_file_idx" ON "pur_enquiry_files" USING btree ("file_id");
CREATE UNIQUE INDEX "pur_enquiry_vendors_enquiry_vendor_uq" ON "pur_enquiry_vendors" USING btree ("enquiry_id","vendor_id");
CREATE INDEX "pur_enquiry_vendors_vendor_idx" ON "pur_enquiry_vendors" USING btree ("vendor_id");
CREATE UNIQUE INDEX "pur_grn_lines_no_uq" ON "pur_grn_lines" USING btree ("grn_id","line_no");
CREATE UNIQUE INDEX "pur_grns_no_uq" ON "pur_grns" USING btree ("grn_no");
CREATE INDEX "pur_grns_order_idx" ON "pur_grns" USING btree ("order_id");
CREATE INDEX "pur_grns_status_idx" ON "pur_grns" USING btree ("status");
CREATE INDEX "pur_grns_dept_idx" ON "pur_grns" USING btree ("dept_code");
CREATE UNIQUE INDEX "pur_negotiations_round_uq" ON "pur_negotiations" USING btree ("quote_id","round_no");
CREATE INDEX "pur_order_amendments_order_idx" ON "pur_order_amendments" USING btree ("order_id");
CREATE UNIQUE INDEX "pur_order_lines_no_uq" ON "pur_order_lines" USING btree ("order_id","line_no");
CREATE UNIQUE INDEX "pur_order_versions_uq" ON "pur_order_versions" USING btree ("order_id","version");
CREATE UNIQUE INDEX "pur_orders_no_uq" ON "pur_orders" USING btree ("po_no");
CREATE INDEX "pur_orders_status_idx" ON "pur_orders" USING btree ("status");
CREATE INDEX "pur_orders_vendor_idx" ON "pur_orders" USING btree ("vendor_id");
CREATE INDEX "pur_outbox_status_idx" ON "pur_outbox" USING btree ("status");
CREATE UNIQUE INDEX "pur_payment_links_order_uq" ON "pur_payment_links" USING btree ("payment_request_id","order_id") WHERE "pur_payment_links"."order_id" is not null;
CREATE UNIQUE INDEX "pur_payment_links_grn_uq" ON "pur_payment_links" USING btree ("payment_request_id","grn_id") WHERE "pur_payment_links"."grn_id" is not null;
CREATE INDEX "pur_payment_links_order_idx" ON "pur_payment_links" USING btree ("order_id");
CREATE INDEX "pur_payment_links_grn_idx" ON "pur_payment_links" USING btree ("grn_id");
CREATE UNIQUE INDEX "pur_pcs_no_uq" ON "pur_pcs" USING btree ("pcs_no");
CREATE UNIQUE INDEX "pur_pcs_request_uq" ON "pur_pcs" USING btree ("request_id");
CREATE UNIQUE INDEX "pur_pcs_versions_no_uq" ON "pur_pcs_versions" USING btree ("pcs_id","version_no");
CREATE UNIQUE INDEX "pur_quotes_request_vendor_uq" ON "pur_quotes" USING btree ("request_id","vendor_id");
CREATE UNIQUE INDEX "pur_request_lines_no_uq" ON "pur_request_lines" USING btree ("request_id","line_no");
CREATE INDEX "pur_request_vendors_vendor_idx" ON "pur_request_vendors" USING btree ("vendor_id");
CREATE UNIQUE INDEX "pur_requests_no_uq" ON "pur_requests" USING btree ("request_no");
CREATE INDEX "pur_requests_status_idx" ON "pur_requests" USING btree ("status");
CREATE INDEX "pur_requests_dept_idx" ON "pur_requests" USING btree ("dept_code");
CREATE INDEX "pur_vendor_contracts_vendor_idx" ON "pur_vendor_contracts" USING btree ("vendor_id");
CREATE INDEX "pur_vendor_contracts_status_idx" ON "pur_vendor_contracts" USING btree ("status");
CREATE INDEX "pur_vendor_profiles_status_idx" ON "pur_vendor_profiles" USING btree ("status");
CREATE UNIQUE INDEX "pur_vendor_services_vendor_label_uq" ON "pur_vendor_services" USING btree ("vendor_id","label");
CREATE UNIQUE INDEX "dash_figures_uq" ON "dash_figures" USING btree ("kind",coalesce("dept_code", ''),"period_kind","period_start");
CREATE INDEX "dash_figures_period_idx" ON "dash_figures" USING btree ("kind","period_start");
CREATE INDEX "dash_history_figure_idx" ON "dash_history" USING btree ("figure_id");
CREATE INDEX "adm_agreement_periods_agreement_idx" ON "adm_agreement_periods" USING btree ("agreement_id","from_date");
CREATE INDEX "adm_agreements_tenant_idx" ON "adm_agreements" USING btree ("tenant_id");
CREATE INDEX "adm_agreements_space_idx" ON "adm_agreements" USING btree ("space_id");
CREATE INDEX "adm_agreements_ends_idx" ON "adm_agreements" USING btree ("ends_on");
CREATE UNIQUE INDEX "adm_bill_services_name_key" ON "adm_bill_services" USING btree (lower("name"));
CREATE INDEX "adm_electricity_terms_agreement_idx" ON "adm_electricity_terms" USING btree ("agreement_id","from_date");
CREATE UNIQUE INDEX "adm_expense_heads_name_key" ON "adm_expense_heads" USING btree (lower("name"));
CREATE INDEX "adm_expenses_spent_idx" ON "adm_expenses" USING btree ("spent_on");
CREATE INDEX "adm_expenses_space_idx" ON "adm_expenses" USING btree ("space_id","spent_on");
CREATE INDEX "adm_expenses_head_idx" ON "adm_expenses" USING btree ("head_id");
CREATE INDEX "adm_history_entity_idx" ON "adm_history" USING btree ("entity_kind","entity_id");
CREATE UNIQUE INDEX "adm_meter_readings_day_key" ON "adm_meter_readings" USING btree ("agreement_id","read_on");
CREATE INDEX "adm_rate_requests_agreement_idx" ON "adm_rate_requests" USING btree ("agreement_id","status");
CREATE INDEX "adm_rate_requests_flow_idx" ON "adm_rate_requests" USING btree ("flow_request_id");
CREATE UNIQUE INDEX "adm_rent_bills_month_key" ON "adm_rent_bills" USING btree ("agreement_id","month");
CREATE INDEX "adm_rent_bills_doc_idx" ON "adm_rent_bills" USING btree ("doc_id");
CREATE UNIQUE INDEX "adm_request_lists_name_key" ON "adm_request_lists" USING btree ("kind",lower("name"));
CREATE UNIQUE INDEX "adm_requests_no_key" ON "adm_requests" USING btree ("no");
CREATE INDEX "adm_requests_status_idx" ON "adm_requests" USING btree ("status","raised_at");
CREATE INDEX "adm_requests_raised_by_idx" ON "adm_requests" USING btree ("raised_by");
CREATE UNIQUE INDEX "adm_spaces_name_key" ON "adm_spaces" USING btree ("name");
CREATE INDEX "adm_tenant_notes_tenant_idx" ON "adm_tenant_notes" USING btree ("tenant_id","created_at");
CREATE INDEX "adm_tenants_status_idx" ON "adm_tenants" USING btree ("status");
CREATE INDEX "adm_tenants_company_idx" ON "adm_tenants" USING btree ("company_id");
CREATE INDEX "adm_vendor_bills_month_idx" ON "adm_vendor_bills" USING btree ("month");
CREATE INDEX "adm_vendor_bills_vendor_idx" ON "adm_vendor_bills" USING btree ("vendor_id","service_id","month");
CREATE INDEX "adm_vendor_bills_request_idx" ON "adm_vendor_bills" USING btree ("payment_request_id");
CREATE UNIQUE INDEX "doc_documents_number_uq" ON "doc_documents" USING btree (lower("number"));
CREATE INDEX "doc_documents_dept_idx" ON "doc_documents" USING btree ("dept_code");
CREATE INDEX "doc_findings_audit_idx" ON "doc_findings" USING btree ("audit_id");
CREATE INDEX "doc_history_entity_idx" ON "doc_history" USING btree ("entity_kind","entity_id");
CREATE INDEX "doc_nabl_certificates_dept_idx" ON "doc_nabl_certificates" USING btree ("dept_code");
CREATE INDEX "doc_nabl_tests_certificate_idx" ON "doc_nabl_tests" USING btree ("certificate_id");
CREATE UNIQUE INDEX "doc_types_name_uq" ON "doc_types" USING btree ("name");
CREATE UNIQUE INDEX "doc_versions_document_version_uq" ON "doc_versions" USING btree ("document_id",lower("version"));
CREATE UNIQUE INDEX "doc_versions_one_current_uq" ON "doc_versions" USING btree ("document_id") WHERE "doc_versions"."status" = 'CURRENT';
CREATE UNIQUE INDEX "doc_versions_one_open_uq" ON "doc_versions" USING btree ("document_id") WHERE "doc_versions"."status" in ('DRAFT', 'CHECKING', 'APPROVING');
CREATE INDEX "doc_versions_file_idx" ON "doc_versions" USING btree ("file_id");
CREATE UNIQUE INDEX "trn_catalogue_title_uq" ON "trn_catalogue" USING btree (lower("title"));
CREATE INDEX "trn_history_entity_idx" ON "trn_history" USING btree ("entity_kind","entity_id");
CREATE INDEX "trn_late_requests_programme_idx" ON "trn_late_requests" USING btree ("programme_id");
CREATE INDEX "trn_money_lines_programme_idx" ON "trn_money_lines" USING btree ("programme_id");
CREATE INDEX "trn_programme_files_programme_idx" ON "trn_programme_files" USING btree ("programme_id");
CREATE INDEX "trn_programme_files_file_idx" ON "trn_programme_files" USING btree ("file_id");
CREATE UNIQUE INDEX "trn_programmes_number_uq" ON "trn_programmes" USING btree ("number");
CREATE INDEX "trn_programmes_starts_idx" ON "trn_programmes" USING btree ("starts_on");
CREATE UNIQUE INDEX "trn_programmes_receipt_uq" ON "trn_programmes" USING btree ("receipt_no");
CREATE INDEX "trn_registrations_programme_idx" ON "trn_registrations" USING btree ("programme_id");
CREATE INDEX "trn_registrations_invoice_idx" ON "trn_registrations" USING btree ("invoice_doc_id");
CREATE UNIQUE INDEX "trn_registrations_receipt_uq" ON "trn_registrations" USING btree ("receipt_no");
CREATE UNIQUE INDEX "trn_registrations_certificate_uq" ON "trn_registrations" USING btree ("certificate_no");
CREATE UNIQUE INDEX "inc_categories_name_uq" ON "inc_categories" USING btree ("name");
CREATE UNIQUE INDEX "inc_deposits_agreement_uq" ON "inc_deposits" USING btree ("agreement_id");
CREATE INDEX "inc_extensions_agreement_idx" ON "inc_extensions" USING btree ("agreement_id");
CREATE UNIQUE INDEX "inc_extensions_waiting_uq" ON "inc_extensions" USING btree ("agreement_id") WHERE "inc_extensions"."status" = 'WAITING';
CREATE INDEX "inc_history_entity_idx" ON "inc_history" USING btree ("entity_id");
CREATE UNIQUE INDEX "inc_requests_number_uq" ON "inc_requests" USING btree ("number");
CREATE INDEX "inc_requests_tenant_idx" ON "inc_requests" USING btree ("tenant_id");
CREATE INDEX "inc_requests_dept_idx" ON "inc_requests" USING btree ("dept_code","status");
CREATE UNIQUE INDEX "inc_applicants_tenant_uq" ON "inc_applicants" USING btree ("tenant_id");
CREATE INDEX "inc_feedback_tenant_idx" ON "inc_feedback" USING btree ("tenant_id");
CREATE INDEX "inc_mentor_links_tenant_idx" ON "inc_mentor_links" USING btree ("tenant_id");
CREATE UNIQUE INDEX "inc_mentor_links_now_uq" ON "inc_mentor_links" USING btree ("tenant_id","person_id") WHERE "inc_mentor_links"."to_day" is null;
CREATE INDEX "inc_need_notes_need_idx" ON "inc_need_notes" USING btree ("need_id");
CREATE INDEX "inc_need_notes_file_idx" ON "inc_need_notes" USING btree ("file_id");
CREATE INDEX "inc_needs_tenant_idx" ON "inc_needs" USING btree ("tenant_id");
CREATE UNIQUE INDEX "inc_people_name_uq" ON "inc_people" USING btree ("kind",lower("name"));
CREATE INDEX "inc_round_applicants_applicant_idx" ON "inc_round_applicants" USING btree ("applicant_id");
CREATE INDEX "inc_rounds_day_idx" ON "inc_rounds" USING btree ("on_day");
CREATE INDEX "inc_usages_tenant_idx" ON "inc_usages" USING btree ("tenant_id");
