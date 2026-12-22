-- Invoicing module (Dec 2026, Module 7): sales orders, proforma and tax invoices, credit and debit notes, the e-invoice details Accounts types in,
-- the outbox, due-date reminders, the HSN / SAC list, document numbering and Settings > Invoicing (institute extras, GST and print choices).
--
-- Additive only and safe to run twice: new tables, new indexes, and the starting rows that come with the app (the one settings row and one
-- numbering row for each kind of document). A row already there is left alone and no existing table, column, row or constraint is changed.
-- Everything ACDRI has not decided is EMPTY: PAN, bank details, seal and signature pictures, the texts printed on the documents, and the
-- number patterns (nothing is numbered until Accounts sets a pattern, how the running number counts and when it starts again).
--
-- A raised tax invoice also gets its row in the older "invoices" table (the same step), so payments, follow-ups and ageing keep using
-- the tables they already use. The older Orders & Billing module stays as it is. Permissions are in a second file,
-- 2026-12-invoicing-permissions.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS "invoice_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"pan" text DEFAULT '' NOT NULL,
	"bank_account_name" text DEFAULT '' NOT NULL,
	"bank_name" text DEFAULT '' NOT NULL,
	"bank_branch" text DEFAULT '' NOT NULL,
	"bank_account_no" text DEFAULT '' NOT NULL,
	"bank_ifsc" text DEFAULT '' NOT NULL,
	"logo_file_id" uuid CONSTRAINT "invoice_settings_logo_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE set null,
	"seal_file_id" uuid CONSTRAINT "invoice_settings_seal_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE set null,
	"signature_file_id" uuid CONSTRAINT "invoice_settings_signature_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE set null,
	"signatory_label" text DEFAULT 'Authorised Signatory' NOT NULL,
	"footer_line" text DEFAULT '' NOT NULL,
	"rounding" text DEFAULT 'NONE' NOT NULL,
	"words_only" boolean DEFAULT true NOT NULL,
	"show_place_of_supply" boolean DEFAULT true NOT NULL,
	"show_eway" boolean DEFAULT false NOT NULL,
	"show_transport" boolean DEFAULT false NOT NULL,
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

CREATE TABLE IF NOT EXISTS "invoice_facility_codes" (
	"facility_id" uuid PRIMARY KEY NOT NULL CONSTRAINT "invoice_facility_codes_facility_id_quote_facilities_id_fk" REFERENCES "quote_facilities"("id") ON DELETE cascade,
	"code" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "invoice_number_rules" (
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

CREATE TABLE IF NOT EXISTS "invoice_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "invoice_tax_codes" (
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

CREATE UNIQUE INDEX IF NOT EXISTS "invoice_tax_codes_dept_name_uq" ON "invoice_tax_codes" USING btree ("dept_code","name");

CREATE INDEX IF NOT EXISTS "invoice_tax_codes_code_idx" ON "invoice_tax_codes" USING btree ("code");

CREATE TABLE IF NOT EXISTS "sales_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"so_date" date NOT NULL,
	"quotation_id" uuid NOT NULL CONSTRAINT "sales_orders_quotation_id_quotations_id_fk" REFERENCES "quotations"("id") ON DELETE no action,
	"revision_id" uuid CONSTRAINT "sales_orders_revision_id_quote_revisions_id_fk" REFERENCES "quote_revisions"("id") ON DELETE set null,
	"project_id" uuid CONSTRAINT "sales_orders_project_id_projects_id_fk" REFERENCES "projects"("id") ON DELETE set null,
	"company_id" uuid NOT NULL CONSTRAINT "sales_orders_company_id_crm_companies_id_fk" REFERENCES "crm_companies"("id") ON DELETE no action,
	"dept_code" text NOT NULL CONSTRAINT "sales_orders_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE no action,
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
	"po_file_id" uuid CONSTRAINT "sales_orders_po_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE set null,
	"purchase_order_id" uuid CONSTRAINT "sales_orders_purchase_order_id_purchase_orders_id_fk" REFERENCES "purchase_orders"("id") ON DELETE set null,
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
	"confirmed_by" uuid CONSTRAINT "sales_orders_confirmed_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_request_id" uuid,
	"override_reason" text,
	"override_by" uuid CONSTRAINT "sales_orders_override_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"override_at" timestamp with time zone,
	"created_by" uuid CONSTRAINT "sales_orders_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_orders_status_ck" CHECK ("sales_orders"."status" IN ('DRAFT', 'CONFIRMED', 'CANCELLED')),
	CONSTRAINT "sales_orders_tax_mode_ck" CHECK ("sales_orders"."tax_mode" IN ('CGST_SGST', 'IGST'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "sales_orders_number_uq" ON "sales_orders" USING btree ("number");

CREATE INDEX IF NOT EXISTS "sales_orders_quotation_idx" ON "sales_orders" USING btree ("quotation_id");

CREATE INDEX IF NOT EXISTS "sales_orders_company_idx" ON "sales_orders" USING btree ("company_id");

CREATE TABLE IF NOT EXISTS "sales_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sales_order_id" uuid NOT NULL CONSTRAINT "sales_order_lines_sales_order_id_sales_orders_id_fk" REFERENCES "sales_orders"("id") ON DELETE cascade,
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

CREATE UNIQUE INDEX IF NOT EXISTS "sales_order_lines_order_line_uq" ON "sales_order_lines" USING btree ("sales_order_id","line_no");

CREATE TABLE IF NOT EXISTS "invoice_docs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"doc_date" date NOT NULL,
	"sales_order_id" uuid CONSTRAINT "invoice_docs_sales_order_id_sales_orders_id_fk" REFERENCES "sales_orders"("id") ON DELETE set null,
	"quotation_id" uuid CONSTRAINT "invoice_docs_quotation_id_quotations_id_fk" REFERENCES "quotations"("id") ON DELETE set null,
	"project_id" uuid CONSTRAINT "invoice_docs_project_id_projects_id_fk" REFERENCES "projects"("id") ON DELETE set null,
	"company_id" uuid NOT NULL CONSTRAINT "invoice_docs_company_id_crm_companies_id_fk" REFERENCES "crm_companies"("id") ON DELETE no action,
	"customer_id" uuid CONSTRAINT "invoice_docs_customer_id_customers_id_fk" REFERENCES "customers"("id") ON DELETE no action,
	"dept_code" text NOT NULL CONSTRAINT "invoice_docs_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE no action,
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
	"invoice_id" uuid CONSTRAINT "invoice_docs_invoice_id_invoices_id_fk" REFERENCES "invoices"("id") ON DELETE set null,
	"ref_doc_id" uuid CONSTRAINT "invoice_docs_ref_doc_id_invoice_docs_id_fk" REFERENCES "invoice_docs"("id") ON DELETE set null,
	"replaces_id" uuid CONSTRAINT "invoice_docs_replaces_id_invoice_docs_id_fk" REFERENCES "invoice_docs"("id") ON DELETE set null,
	"proforma_id" uuid CONSTRAINT "invoice_docs_proforma_id_invoice_docs_id_fk" REFERENCES "invoice_docs"("id") ON DELETE set null,
	"irn" text,
	"ack_no" text,
	"ack_at" timestamp with time zone,
	"signed_qr" text,
	"eway_no" text,
	"eway_at" timestamp with time zone,
	"transport_mode" text,
	"einvoice_by" uuid CONSTRAINT "invoice_docs_einvoice_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"einvoice_at" timestamp with time zone,
	"raised_at" timestamp with time zone,
	"raised_by" uuid CONSTRAINT "invoice_docs_raised_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_request_id" uuid,
	"override_reason" text,
	"override_by" uuid CONSTRAINT "invoice_docs_override_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"override_at" timestamp with time zone,
	"created_by" uuid CONSTRAINT "invoice_docs_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_docs_kind_ck" CHECK ("invoice_docs"."kind" IN ('TAX', 'PROFORMA', 'CREDIT', 'DEBIT')),
	CONSTRAINT "invoice_docs_status_ck" CHECK ("invoice_docs"."status" IN ('DRAFT', 'RAISED', 'CANCELLED')),
	CONSTRAINT "invoice_docs_tax_mode_ck" CHECK ("invoice_docs"."tax_mode" IN ('CGST_SGST', 'IGST'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "invoice_docs_kind_number_uq" ON "invoice_docs" USING btree ("kind","number");

CREATE INDEX IF NOT EXISTS "invoice_docs_company_idx" ON "invoice_docs" USING btree ("company_id");

CREATE INDEX IF NOT EXISTS "invoice_docs_sales_order_idx" ON "invoice_docs" USING btree ("sales_order_id");

CREATE INDEX IF NOT EXISTS "invoice_docs_status_idx" ON "invoice_docs" USING btree ("status");

CREATE INDEX IF NOT EXISTS "invoice_docs_ref_idx" ON "invoice_docs" USING btree ("ref_doc_id");

CREATE TABLE IF NOT EXISTS "invoice_doc_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_id" uuid NOT NULL CONSTRAINT "invoice_doc_lines_doc_id_invoice_docs_id_fk" REFERENCES "invoice_docs"("id") ON DELETE cascade,
	"line_no" integer NOT NULL,
	"sales_order_line_id" uuid CONSTRAINT "invoice_doc_lines_sales_order_line_id_sales_order_lines_id_fk" REFERENCES "sales_order_lines"("id") ON DELETE set null,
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

CREATE UNIQUE INDEX IF NOT EXISTS "invoice_doc_lines_doc_line_uq" ON "invoice_doc_lines" USING btree ("doc_id","line_no");

CREATE INDEX IF NOT EXISTS "invoice_doc_lines_so_line_idx" ON "invoice_doc_lines" USING btree ("sales_order_line_id");

CREATE TABLE IF NOT EXISTS "invoice_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_id" uuid NOT NULL CONSTRAINT "invoice_outbox_doc_id_invoice_docs_id_fk" REFERENCES "invoice_docs"("id") ON DELETE cascade,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_by" uuid CONSTRAINT "invoice_outbox_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "invoice_outbox_status_idx" ON "invoice_outbox" USING btree ("status");

CREATE TABLE IF NOT EXISTS "invoice_payment_voids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"doc_id" uuid NOT NULL CONSTRAINT "invoice_payment_voids_doc_id_invoice_docs_id_fk" REFERENCES "invoice_docs"("id") ON DELETE cascade,
	"amount" numeric(14, 2) NOT NULL,
	"tds_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"paid_on" date NOT NULL,
	"mode" text NOT NULL,
	"reference" text,
	"notes" text,
	"recorded_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"voided_by" uuid CONSTRAINT "invoice_payment_voids_voided_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE set null,
	"voided_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "invoice_payment_voids_doc_idx" ON "invoice_payment_voids" USING btree ("doc_id");

CREATE TABLE IF NOT EXISTS "invoice_reminders" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL CONSTRAINT "invoice_reminders_invoice_id_invoices_id_fk" REFERENCES "invoices"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"sent_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_reminders_kind_ck" CHECK ("invoice_reminders"."kind" IN ('BEFORE_DUE', 'OVERDUE'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "invoice_reminders_once_uq" ON "invoice_reminders" USING btree ("invoice_id","kind","sent_on");

-- ---- What comes with the app (a row already there is left alone) ----
INSERT INTO "invoice_settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

INSERT INTO "invoice_number_rules" ("kind") VALUES
	('SALES_ORDER'),
	('TAX_INVOICE'),
	('PROFORMA'),
	('CREDIT_NOTE'),
	('DEBIT_NOTE')
ON CONFLICT ("kind") DO NOTHING;

COMMIT;
