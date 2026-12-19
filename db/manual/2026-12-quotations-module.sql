-- Quotations module (Dec 2026, Module 4): ACDRI's quotation sheet, the approval flow, revisions and supplementary quotations,
-- negotiation rounds, customer rate cards, special rates and rate contracts, discount tick boxes, the customer red flag and
-- issues, and the automatic Test Request Form (TRF) with its outbox.
--
-- Additive only and safe to run twice: new tables, new columns and new indexes. It adds NO rows and changes no existing row or
-- column: the lists staff fill in (facilities, discount values, terms, sign-off people) start empty or with the app's own
-- defaults, added by the app the first time they are needed (Settings > Quotations). Permissions are granted in a second file,
-- 2026-12-quotations-permissions.sql.

BEGIN;

-- ---- The approval flow (shared: Quotations first, then Purchase, Projects and the rest) -------------------------------
CREATE TABLE IF NOT EXISTS "flow_requests" (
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
	"requested_by" uuid NOT NULL REFERENCES "app_users"("id"),
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"stage" text DEFAULT 'FIRST' NOT NULL,
	"first_tokens" text[] DEFAULT '{}'::text[] NOT NULL,
	"final_tokens" text[] DEFAULT '{}'::text[] NOT NULL,
	"decided_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "flow_requests_status_idx" ON "flow_requests" ("status", "stage");
CREATE INDEX IF NOT EXISTS "flow_requests_subject_idx" ON "flow_requests" ("subject_kind", "subject_id");
CREATE INDEX IF NOT EXISTS "flow_requests_by_idx" ON "flow_requests" ("requested_by");

CREATE TABLE IF NOT EXISTS "flow_steps" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL REFERENCES "flow_requests"("id") ON DELETE CASCADE,
	"stage" text NOT NULL,
	"action" text NOT NULL,
	"user_id" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"reason" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "flow_steps_request_idx" ON "flow_steps" ("request_id");

-- ---- Settings > Quotations: lists and sheet details -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "quote_facilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dept_code" text NOT NULL REFERENCES "departments"("code"),
	"name" text NOT NULL,
	"rate_per_hour" numeric(14,2),
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
CREATE INDEX IF NOT EXISTS "quote_facilities_dept_idx" ON "quote_facilities" ("dept_code");

CREATE TABLE IF NOT EXISTS "quote_dept_settings" (
	"dept_code" text PRIMARY KEY NOT NULL REFERENCES "departments"("code"),
	"terms" text,
	"trf_intro" text,
	"trf_extra_questions" text
);

CREATE TABLE IF NOT EXISTS "quote_discount_kinds" (
	"key" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"pct" numeric(5,2),
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "quote_signoffs" (
	"position" smallint PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"token" text NOT NULL,
	"signature_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL
);

ALTER TABLE "settings"
	ADD COLUMN IF NOT EXISTS "quote_number_pattern" text DEFAULT '{prefix}/{dept}/{mm}{yy}/{seq}' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_number_prefix" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_counter_scope" text,
	ADD COLUMN IF NOT EXISTS "quote_counter_reset" text,
	ADD COLUMN IF NOT EXISTS "quote_iso_line" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_letterhead" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_website" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_registered_office" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_cin" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_cheque_payee" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_sac_code" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "quote_tax_rate" numeric(5,2),
	ADD COLUMN IF NOT EXISTS "quote_lead_time_days" integer,
	ADD COLUMN IF NOT EXISTS "quote_max_discount_pct" numeric(5,2),
	ADD COLUMN IF NOT EXISTS "quote_default_terms" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "trf_reminder_days" integer,
	ADD COLUMN IF NOT EXISTS "trf_terms" text DEFAULT '' NOT NULL;

-- ---- Quotations: the ACDRI sheet, copied company details, revisions, approval state ------------------------------------
ALTER TABLE "quotations"
	ADD COLUMN IF NOT EXISTS "layout" text DEFAULT 'STANDARD' NOT NULL,
	ADD COLUMN IF NOT EXISTS "company_id" uuid REFERENCES "crm_companies"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "contact_id" uuid REFERENCES "crm_contacts"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "dept_code" text,
	ADD COLUMN IF NOT EXISTS "company_snapshot" jsonb,
	ADD COLUMN IF NOT EXISTS "sac_code" text,
	ADD COLUMN IF NOT EXISTS "lead_time_days" integer,
	ADD COLUMN IF NOT EXISTS "tax_rate" numeric(5,2),
	ADD COLUMN IF NOT EXISTS "tax_total" numeric(14,2) DEFAULT 0 NOT NULL,
	ADD COLUMN IF NOT EXISTS "ref_email_subject" text,
	ADD COLUMN IF NOT EXISTS "ref_email_date" date,
	ADD COLUMN IF NOT EXISTS "kind_attention" text,
	ADD COLUMN IF NOT EXISTS "contact_details" text,
	ADD COLUMN IF NOT EXISTS "contact_email" text,
	ADD COLUMN IF NOT EXISTS "payment_term_id" uuid REFERENCES "crm_payment_terms"("id") ON DELETE SET NULL,
	ADD COLUMN IF NOT EXISTS "payment_terms_text" text,
	ADD COLUMN IF NOT EXISTS "terms_overridden" boolean DEFAULT false NOT NULL,
	ADD COLUMN IF NOT EXISTS "discount_kinds" text[] DEFAULT '{}'::text[] NOT NULL,
	ADD COLUMN IF NOT EXISTS "special_discount_pct" numeric(5,2),
	ADD COLUMN IF NOT EXISTS "rev_label" text DEFAULT '' NOT NULL,
	ADD COLUMN IF NOT EXISTS "revision_no" integer DEFAULT 0 NOT NULL,
	ADD COLUMN IF NOT EXISTS "approval_state" text DEFAULT 'NONE' NOT NULL,
	ADD COLUMN IF NOT EXISTS "approval_request_id" uuid,
	ADD COLUMN IF NOT EXISTS "cancelled_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "cancel_reason" text;
CREATE INDEX IF NOT EXISTS "quotations_company_idx" ON "quotations" ("company_id");

ALTER TABLE "quotation_items"
	ADD COLUMN IF NOT EXISTS "facility" text,
	ADD COLUMN IF NOT EXISTS "rate_source" text,
	ADD COLUMN IF NOT EXISTS "authorised_rate" numeric(14,2);

-- A quotation made from a CRM company before it is a billing customer: a draft customer record (status DRAFT, never listed) that
-- the company's page can finish later. This keeps the link from the draft back to its company.
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "crm_company_id" uuid REFERENCES "crm_companies"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "customers_crm_company_idx" ON "customers" ("crm_company_id");

-- ---- Revisions, amendments and supplementary quotations; negotiation rounds ----------------------------------------------
CREATE TABLE IF NOT EXISTS "quote_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL REFERENCES "quotations"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"no" integer DEFAULT 0 NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'APPLIED' NOT NULL,
	"reason" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"email_id" uuid REFERENCES "crm_lead_emails"("id") ON DELETE SET NULL,
	"po_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL,
	"request_id" uuid,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "quote_revisions_quotation_idx" ON "quote_revisions" ("quotation_id");

CREATE TABLE IF NOT EXISTS "quote_negotiations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL REFERENCES "quotations"("id") ON DELETE CASCADE,
	"lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
	"round_no" integer DEFAULT 1 NOT NULL,
	"held_on" date NOT NULL,
	"note" text NOT NULL,
	"email_id" uuid REFERENCES "crm_lead_emails"("id") ON DELETE SET NULL,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "quote_negotiations_quotation_idx" ON "quote_negotiations" ("quotation_id");

-- ---- Customer rate cards, special rates, rate contracts -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "quote_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "crm_companies"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"dept_code" text,
	"facility" text NOT NULL,
	"rate_per_hour" numeric(14,2) NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"note" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"request_id" uuid,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "quote_rates_company_idx" ON "quote_rates" ("company_id");

CREATE TABLE IF NOT EXISTS "quote_rate_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "crm_companies"("id") ON DELETE CASCADE,
	"title" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"note" text,
	"file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"request_id" uuid,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "quote_rate_contracts_company_idx" ON "quote_rate_contracts" ("company_id");

-- ---- The customer's red flag and past issues ---------------------------------------------------------------------------
ALTER TABLE "crm_companies"
	ADD COLUMN IF NOT EXISTS "red_flag" boolean DEFAULT false NOT NULL,
	ADD COLUMN IF NOT EXISTS "red_flag_reason" text,
	ADD COLUMN IF NOT EXISTS "red_flag_at" timestamp with time zone,
	ADD COLUMN IF NOT EXISTS "red_flag_request_id" uuid;

CREATE TABLE IF NOT EXISTS "company_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "crm_companies"("id") ON DELETE CASCADE,
	"note" text NOT NULL,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "company_issues_company_idx" ON "company_issues" ("company_id");

-- ---- Test Request Form (TRF) -----------------------------------------------------------------------------------------
ALTER TABLE "leads"
	ADD COLUMN IF NOT EXISTS "trf_sent_on" date,
	ADD COLUMN IF NOT EXISTS "trf_received_on" date,
	ADD COLUMN IF NOT EXISTS "trf_reminded_at" timestamp with time zone;

CREATE TABLE IF NOT EXISTS "trf_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
	"dept_code" text,
	"data" jsonb NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "trf_forms_lead_idx" ON "trf_forms" ("lead_id");

CREATE TABLE IF NOT EXISTS "trf_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trf_id" uuid NOT NULL REFERENCES "trf_forms"("id") ON DELETE CASCADE,
	"lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "trf_outbox_status_idx" ON "trf_outbox" ("status");

COMMIT;
