-- CRM module (Dec 2026, Module 3): companies with several contacts, customer types and tags, MSME/MCCIA certificates, NDAs,
-- enquiries with several items, emails attached to enquiries, who owns each stage, and the Project board.
--
-- Additive only and safe to run twice: new tables, new columns, new indexes, and one new file kind. It adds NO rows and changes
-- no existing row: the stages ACDRI's set-up adds, the customer types, tags and payment terms are added by the app (Settings > CRM)
-- the first time they are needed, so a list an admin has emptied is never filled again behind their back.

ALTER TYPE "file_kind" ADD VALUE IF NOT EXISTS 'CRM';

BEGIN;

-- ---- Lists (Settings > CRM) --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "crm_customer_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS "crm_customer_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS "crm_payment_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);

-- ---- Project board steps ----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "project_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text,
	"name" text NOT NULL,
	"color" text DEFAULT 'grey' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"path" text DEFAULT 'ALL' NOT NULL,
	"owner_level" smallint,
	"owner_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "project_stages_sort_idx" ON "project_stages" ("sort_order");
CREATE UNIQUE INDEX IF NOT EXISTS "project_stages_key_uq" ON "project_stages" ("key") WHERE "key" IS NOT NULL;

-- ---- Companies and contacts --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "crm_companies" (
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
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "crm_companies_name_idx" ON "crm_companies" ("name");
CREATE INDEX IF NOT EXISTS "crm_companies_customer_idx" ON "crm_companies" ("customer_id");

CREATE TABLE IF NOT EXISTS "crm_company_types" (
	"company_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	CONSTRAINT "crm_company_types_company_id_type_id_pk" PRIMARY KEY ("company_id", "type_id")
);
CREATE TABLE IF NOT EXISTS "crm_company_tags" (
	"company_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "crm_company_tags_company_id_tag_id_pk" PRIMARY KEY ("company_id", "tag_id")
);

CREATE TABLE IF NOT EXISTS "crm_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"designation" text,
	"kind" text DEFAULT 'GENERAL' NOT NULL,
	"is_senior" boolean DEFAULT false NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "crm_contacts_company_idx" ON "crm_contacts" ("company_id");

CREATE TABLE IF NOT EXISTS "crm_contact_phones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contact_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text DEFAULT 'MOBILE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
CREATE INDEX IF NOT EXISTS "crm_contact_phones_contact_idx" ON "crm_contact_phones" ("contact_id");
CREATE INDEX IF NOT EXISTS "crm_contact_phones_number_idx" ON "crm_contact_phones" ("number");

CREATE TABLE IF NOT EXISTS "crm_contact_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contact_id" uuid NOT NULL,
	"email" text NOT NULL,
	"label" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
CREATE INDEX IF NOT EXISTS "crm_contact_emails_contact_idx" ON "crm_contact_emails" ("contact_id");
CREATE INDEX IF NOT EXISTS "crm_contact_emails_email_idx" ON "crm_contact_emails" ("email");

-- ---- Certificates and NDAs ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "crm_certificates" (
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
CREATE INDEX IF NOT EXISTS "crm_certificates_company_idx" ON "crm_certificates" ("company_id");

CREATE TABLE IF NOT EXISTS "crm_ndas" (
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
CREATE INDEX IF NOT EXISTS "crm_ndas_company_idx" ON "crm_ndas" ("company_id");
CREATE INDEX IF NOT EXISTS "crm_ndas_lead_idx" ON "crm_ndas" ("lead_id");

-- ---- Enquiries: items, customer types, attached emails ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "crm_lead_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"dept_code" text NOT NULL,
	"service_id" integer,
	"description" text NOT NULL,
	"quantity" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
CREATE INDEX IF NOT EXISTS "crm_lead_items_lead_idx" ON "crm_lead_items" ("lead_id");

CREATE TABLE IF NOT EXISTS "lead_customer_types" (
	"lead_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	CONSTRAINT "lead_customer_types_lead_id_type_id_pk" PRIMARY KEY ("lead_id", "type_id")
);

CREATE TABLE IF NOT EXISTS "crm_lead_emails" (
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
CREATE UNIQUE INDEX IF NOT EXISTS "crm_lead_emails_message_idx" ON "crm_lead_emails" ("message_id");
CREATE INDEX IF NOT EXISTS "crm_lead_emails_lead_idx" ON "crm_lead_emails" ("lead_id");

-- ---- New columns on existing tables ---------------------------------------------------------------------------------
ALTER TABLE "crm_stages" ADD COLUMN IF NOT EXISTS "key" text;
ALTER TABLE "crm_stages" ADD COLUMN IF NOT EXISTS "owner_level" smallint;
ALTER TABLE "crm_stages" ADD COLUMN IF NOT EXISTS "owner_user_id" uuid;
ALTER TABLE "crm_stages" ADD COLUMN IF NOT EXISTS "asks" text[] DEFAULT '{}'::text[] NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "crm_stages_key_uq" ON "crm_stages" ("key") WHERE "key" IS NOT NULL;

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "company_id" uuid;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "contact_id" uuid;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "senior_contact_id" uuid;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "enquiry_date" date;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "pending_details" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "source_other_reason" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "confirmation_kind" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "confirmation_note" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "confirmed_at" timestamp with time zone;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "is_outsourced" boolean DEFAULT false NOT NULL;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "project_stage_id" uuid;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "project_started_at" timestamp with time zone;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "project_closed_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "leads_company_idx" ON "leads" ("company_id");
CREATE INDEX IF NOT EXISTS "leads_project_stage_idx" ON "leads" ("project_stage_id");

ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "certificate_alert_days" integer DEFAULT 30 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "nda_template_file_id" uuid;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "crm_m3_defaults_at" timestamp with time zone;

-- ---- Links between tables (each only when it is not there yet) --------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_stages_owner_user_id_app_users_id_fk') THEN
    ALTER TABLE "crm_stages" ADD CONSTRAINT "crm_stages_owner_user_id_app_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "app_users"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'project_stages_owner_user_id_app_users_id_fk') THEN
    ALTER TABLE "project_stages" ADD CONSTRAINT "project_stages_owner_user_id_app_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "app_users"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_companies_customer_id_customers_id_fk') THEN
    ALTER TABLE "crm_companies" ADD CONSTRAINT "crm_companies_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_company_types_company_id_crm_companies_id_fk') THEN
    ALTER TABLE "crm_company_types" ADD CONSTRAINT "crm_company_types_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_company_types_type_id_crm_customer_types_id_fk') THEN
    ALTER TABLE "crm_company_types" ADD CONSTRAINT "crm_company_types_type_id_crm_customer_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "crm_customer_types"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_company_tags_company_id_crm_companies_id_fk') THEN
    ALTER TABLE "crm_company_tags" ADD CONSTRAINT "crm_company_tags_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_company_tags_tag_id_crm_customer_tags_id_fk') THEN
    ALTER TABLE "crm_company_tags" ADD CONSTRAINT "crm_company_tags_tag_id_crm_customer_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "crm_customer_tags"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_contacts_company_id_crm_companies_id_fk') THEN
    ALTER TABLE "crm_contacts" ADD CONSTRAINT "crm_contacts_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_contact_phones_contact_id_crm_contacts_id_fk') THEN
    ALTER TABLE "crm_contact_phones" ADD CONSTRAINT "crm_contact_phones_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_contact_emails_contact_id_crm_contacts_id_fk') THEN
    ALTER TABLE "crm_contact_emails" ADD CONSTRAINT "crm_contact_emails_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_certificates_company_id_crm_companies_id_fk') THEN
    ALTER TABLE "crm_certificates" ADD CONSTRAINT "crm_certificates_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_certificates_file_id_files_id_fk') THEN
    ALTER TABLE "crm_certificates" ADD CONSTRAINT "crm_certificates_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_ndas_company_id_crm_companies_id_fk') THEN
    ALTER TABLE "crm_ndas" ADD CONSTRAINT "crm_ndas_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_ndas_lead_id_leads_id_fk') THEN
    ALTER TABLE "crm_ndas" ADD CONSTRAINT "crm_ndas_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_ndas_file_id_files_id_fk') THEN
    ALTER TABLE "crm_ndas" ADD CONSTRAINT "crm_ndas_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lead_items_lead_id_leads_id_fk') THEN
    ALTER TABLE "crm_lead_items" ADD CONSTRAINT "crm_lead_items_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lead_items_dept_code_departments_code_fk') THEN
    ALTER TABLE "crm_lead_items" ADD CONSTRAINT "crm_lead_items_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lead_items_service_id_services_id_fk') THEN
    ALTER TABLE "crm_lead_items" ADD CONSTRAINT "crm_lead_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_customer_types_lead_id_leads_id_fk') THEN
    ALTER TABLE "lead_customer_types" ADD CONSTRAINT "lead_customer_types_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_customer_types_type_id_crm_customer_types_id_fk') THEN
    ALTER TABLE "lead_customer_types" ADD CONSTRAINT "lead_customer_types_type_id_crm_customer_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "crm_customer_types"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_lead_emails_lead_id_leads_id_fk') THEN
    ALTER TABLE "crm_lead_emails" ADD CONSTRAINT "crm_lead_emails_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_company_id_crm_companies_id_fk') THEN
    ALTER TABLE "leads" ADD CONSTRAINT "leads_company_id_crm_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_contact_id_crm_contacts_id_fk') THEN
    ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_id_crm_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_senior_contact_id_crm_contacts_id_fk') THEN
    ALTER TABLE "leads" ADD CONSTRAINT "leads_senior_contact_id_crm_contacts_id_fk" FOREIGN KEY ("senior_contact_id") REFERENCES "crm_contacts"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_project_stage_id_project_stages_id_fk') THEN
    ALTER TABLE "leads" ADD CONSTRAINT "leads_project_stage_id_project_stages_id_fk" FOREIGN KEY ("project_stage_id") REFERENCES "project_stages"("id") ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_nda_template_file_id_files_id_fk') THEN
    ALTER TABLE "settings" ADD CONSTRAINT "settings_nda_template_file_id_files_id_fk" FOREIGN KEY ("nda_template_file_id") REFERENCES "files"("id") ON DELETE SET NULL;
  END IF;
END $$;

COMMIT;
