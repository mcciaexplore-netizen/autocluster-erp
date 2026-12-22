-- ACDRI ERPOne, Purchase (Module 8): the vendor registration, purchase request, quotation and PCS, purchase order and goods receipt tables.
-- Only adds, and is safe to run twice (nothing already there is touched). Every table is prefixed pur_ because purchase_orders is the
-- customer's order (Orders & Billing). The one change to an existing table is a new empty column, inv_suppliers.vendor_id, that links an
-- Inventory supplier to the vendor list. The few rows inserted are the settings row and the four number series, which Settings > Purchase
-- fills in: the number scope and restart are left empty until ACDRI chooses, and nothing is numbered until they are set.
-- Rate contracts and suspicious-vendor escalation (approval rows 17 and 23) are not part of this file.
BEGIN;

ALTER TABLE "inv_suppliers" ADD COLUMN IF NOT EXISTS "vendor_id" uuid CONSTRAINT "inv_suppliers_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "inv_suppliers_vendor_idx" ON "inv_suppliers" USING btree ("vendor_id");

CREATE TABLE IF NOT EXISTS "pur_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"min_suppliers" integer DEFAULT 3 NOT NULL,
	"pcs_required_above_paise" bigint,
	"wait_days" integer DEFAULT 3 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_settings_one_row" CHECK ("pur_settings"."id" = 1),
	CONSTRAINT "pur_settings_min_suppliers_ck" CHECK ("pur_settings"."min_suppliers" between 1 and 3),
	CONSTRAINT "pur_settings_pcs_above_ck" CHECK ("pur_settings"."pcs_required_above_paise" is null or "pur_settings"."pcs_required_above_paise" > 0),
	CONSTRAINT "pur_settings_wait_days_ck" CHECK ("pur_settings"."wait_days" between 1 and 60)
);

CREATE TABLE IF NOT EXISTS "pur_number_series" (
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

CREATE TABLE IF NOT EXISTS "pur_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "pur_bands" (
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

CREATE TABLE IF NOT EXISTS "pur_vendor_profiles" (
	"vendor_id" uuid PRIMARY KEY NOT NULL CONSTRAINT "pur_vendor_profiles_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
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
	"agreement_file_id" uuid CONSTRAINT "pur_vendor_profiles_agreement_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"agreement_signed_on" date,
	"inactive_reason" text,
	"registered_by" uuid CONSTRAINT "pur_vendor_profiles_registered_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_vendor_profiles_status_ck" CHECK ("pur_vendor_profiles"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED')),
	CONSTRAINT "pur_vendor_profiles_score_ck" CHECK ("pur_vendor_profiles"."post_audit_score" is null or "pur_vendor_profiles"."post_audit_score" >= 0),
	CONSTRAINT "pur_vendor_profiles_employees_ck" CHECK ("pur_vendor_profiles"."employees" is null or "pur_vendor_profiles"."employees" >= 0)
);
CREATE INDEX IF NOT EXISTS "pur_vendor_profiles_status_idx" ON "pur_vendor_profiles" USING btree ("status");

CREATE TABLE IF NOT EXISTS "pur_vendor_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL CONSTRAINT "pur_vendor_services_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE CASCADE,
	"label" text NOT NULL,
	"category_id" uuid CONSTRAINT "pur_vendor_services_category_id_inv_categories_id_fk" REFERENCES "inv_categories"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_vendor_services_vendor_label_uq" ON "pur_vendor_services" USING btree ("vendor_id","label");

CREATE TABLE IF NOT EXISTS "pur_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_no" text NOT NULL,
	"dept_code" text NOT NULL CONSTRAINT "pur_requests_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE RESTRICT,
	"requested_by" uuid CONSTRAINT "pur_requests_requested_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"requested_by_name" text DEFAULT '' NOT NULL,
	"title" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"urgency" text DEFAULT 'NORMAL' NOT NULL,
	"required_by" date,
	"estimated_paise" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"project_id" uuid CONSTRAINT "pur_requests_project_id_projects_id_fk" REFERENCES "projects"("id") ON DELETE SET NULL,
	"lead_id" uuid CONSTRAINT "pur_requests_lead_id_leads_id_fk" REFERENCES "leads"("id") ON DELETE SET NULL,
	"flow_request_id" uuid CONSTRAINT "pur_requests_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"asked_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_requests_status_ck" CHECK ("pur_requests"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED', 'CONVERTED')),
	CONSTRAINT "pur_requests_urgency_ck" CHECK ("pur_requests"."urgency" in ('NORMAL', 'URGENT')),
	CONSTRAINT "pur_requests_amount_ck" CHECK ("pur_requests"."estimated_paise" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_requests_no_uq" ON "pur_requests" USING btree ("request_no");
CREATE INDEX IF NOT EXISTS "pur_requests_status_idx" ON "pur_requests" USING btree ("status");
CREATE INDEX IF NOT EXISTS "pur_requests_dept_idx" ON "pur_requests" USING btree ("dept_code");

CREATE TABLE IF NOT EXISTS "pur_request_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL CONSTRAINT "pur_request_lines_request_id_pur_requests_id_fk" REFERENCES "pur_requests"("id") ON DELETE CASCADE,
	"line_no" integer NOT NULL,
	"item_id" uuid CONSTRAINT "pur_request_lines_item_id_inv_items_id_fk" REFERENCES "inv_items"("id") ON DELETE SET NULL,
	"description" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	CONSTRAINT "pur_request_lines_qty_ck" CHECK ("pur_request_lines"."quantity" > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_request_lines_no_uq" ON "pur_request_lines" USING btree ("request_id","line_no");

CREATE TABLE IF NOT EXISTS "pur_request_files" (
	"request_id" uuid NOT NULL CONSTRAINT "pur_request_files_request_id_pur_requests_id_fk" REFERENCES "pur_requests"("id") ON DELETE CASCADE,
	"file_id" uuid NOT NULL CONSTRAINT "pur_request_files_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE CASCADE,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_request_files_request_id_file_id_pk" PRIMARY KEY("request_id","file_id")
);

CREATE TABLE IF NOT EXISTS "pur_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL CONSTRAINT "pur_quotes_request_id_pur_requests_id_fk" REFERENCES "pur_requests"("id") ON DELETE RESTRICT,
	"vendor_id" uuid NOT NULL CONSTRAINT "pur_quotes_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"base_paise" bigint NOT NULL,
	"payment_days" integer,
	"warranty_months" integer,
	"freight_paise" bigint DEFAULT 0 NOT NULL,
	"tax_paise" bigint DEFAULT 0 NOT NULL,
	"packing_paise" bigint DEFAULT 0 NOT NULL,
	"lead_weeks" numeric(6, 1),
	"remark" text DEFAULT '' NOT NULL,
	"file_id" uuid CONSTRAINT "pur_quotes_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"created_by" uuid CONSTRAINT "pur_quotes_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_quotes_amounts_ck" CHECK ("pur_quotes"."base_paise" >= 0 and "pur_quotes"."freight_paise" >= 0 and "pur_quotes"."tax_paise" >= 0 and "pur_quotes"."packing_paise" >= 0),
	CONSTRAINT "pur_quotes_terms_ck" CHECK (("pur_quotes"."payment_days" is null or "pur_quotes"."payment_days" >= 0) and ("pur_quotes"."warranty_months" is null or "pur_quotes"."warranty_months" >= 0) and ("pur_quotes"."lead_weeks" is null or "pur_quotes"."lead_weeks" >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_quotes_request_vendor_uq" ON "pur_quotes" USING btree ("request_id","vendor_id");

CREATE TABLE IF NOT EXISTS "pur_pcs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pcs_no" text NOT NULL,
	"request_id" uuid NOT NULL CONSTRAINT "pur_pcs_request_id_pur_requests_id_fk" REFERENCES "pur_requests"("id") ON DELETE RESTRICT,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"chosen_quote_id" uuid CONSTRAINT "pur_pcs_chosen_quote_id_pur_quotes_id_fk" REFERENCES "pur_quotes"("id") ON DELETE SET NULL,
	"fewer_reason" text,
	"not_lowest_reason" text,
	"customer_name" text,
	"project_cost_paise" bigint,
	"vendor_cost_paise" bigint,
	"acdri_cost_paise" bigint,
	"remark" text DEFAULT '' NOT NULL,
	"flow_request_id" uuid CONSTRAINT "pur_pcs_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"created_by" uuid CONSTRAINT "pur_pcs_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_pcs_status_ck" CHECK ("pur_pcs"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED')),
	CONSTRAINT "pur_pcs_costs_ck" CHECK (("pur_pcs"."project_cost_paise" is null or "pur_pcs"."project_cost_paise" >= 0) and ("pur_pcs"."vendor_cost_paise" is null or "pur_pcs"."vendor_cost_paise" >= 0) and ("pur_pcs"."acdri_cost_paise" is null or "pur_pcs"."acdri_cost_paise" >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_pcs_no_uq" ON "pur_pcs" USING btree ("pcs_no");
CREATE UNIQUE INDEX IF NOT EXISTS "pur_pcs_request_uq" ON "pur_pcs" USING btree ("request_id");

CREATE TABLE IF NOT EXISTS "pur_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"po_no" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"request_id" uuid CONSTRAINT "pur_orders_request_id_pur_requests_id_fk" REFERENCES "pur_requests"("id") ON DELETE RESTRICT,
	"pcs_id" uuid CONSTRAINT "pur_orders_pcs_id_pur_pcs_id_fk" REFERENCES "pur_pcs"("id") ON DELETE RESTRICT,
	"vendor_id" uuid NOT NULL CONSTRAINT "pur_orders_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"dept_code" text NOT NULL CONSTRAINT "pur_orders_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE RESTRICT,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"delivery_date" date,
	"payment_terms" text DEFAULT '' NOT NULL,
	"delivery_terms" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"total_paise" bigint DEFAULT 0 NOT NULL,
	"closed_reason" text,
	"closed_at" timestamp with time zone,
	"flow_request_id" uuid CONSTRAINT "pur_orders_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"created_by" uuid CONSTRAINT "pur_orders_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_orders_status_ck" CHECK ("pur_orders"."status" in ('DRAFT', 'ASKED', 'APPROVED', 'REJECTED', 'CLOSED', 'CANCELLED')),
	CONSTRAINT "pur_orders_total_ck" CHECK ("pur_orders"."total_paise" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_orders_no_uq" ON "pur_orders" USING btree ("po_no");
CREATE INDEX IF NOT EXISTS "pur_orders_status_idx" ON "pur_orders" USING btree ("status");
CREATE INDEX IF NOT EXISTS "pur_orders_vendor_idx" ON "pur_orders" USING btree ("vendor_id");

CREATE TABLE IF NOT EXISTS "pur_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL CONSTRAINT "pur_order_lines_order_id_pur_orders_id_fk" REFERENCES "pur_orders"("id") ON DELETE CASCADE,
	"line_no" integer NOT NULL,
	"item_id" uuid CONSTRAINT "pur_order_lines_item_id_inv_items_id_fk" REFERENCES "inv_items"("id") ON DELETE SET NULL,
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
CREATE UNIQUE INDEX IF NOT EXISTS "pur_order_lines_no_uq" ON "pur_order_lines" USING btree ("order_id","line_no");

CREATE TABLE IF NOT EXISTS "pur_order_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL CONSTRAINT "pur_order_versions_order_id_pur_orders_id_fk" REFERENCES "pur_orders"("id") ON DELETE RESTRICT,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"changed_by" uuid CONSTRAINT "pur_order_versions_changed_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"changed_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_order_versions_uq" ON "pur_order_versions" USING btree ("order_id","version");

CREATE TABLE IF NOT EXISTS "pur_order_amendments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL CONSTRAINT "pur_order_amendments_order_id_pur_orders_id_fk" REFERENCES "pur_orders"("id") ON DELETE RESTRICT,
	"base_version" integer NOT NULL,
	"proposal" jsonb NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'ASKED' NOT NULL,
	"flow_request_id" uuid CONSTRAINT "pur_order_amendments_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"asked_by" uuid CONSTRAINT "pur_order_amendments_asked_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"asked_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "pur_order_amendments_status_ck" CHECK ("pur_order_amendments"."status" in ('ASKED', 'APPROVED', 'REJECTED', 'CANCELLED'))
);
CREATE INDEX IF NOT EXISTS "pur_order_amendments_order_idx" ON "pur_order_amendments" USING btree ("order_id");

CREATE TABLE IF NOT EXISTS "pur_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL CONSTRAINT "pur_outbox_order_id_pur_orders_id_fk" REFERENCES "pur_orders"("id") ON DELETE CASCADE,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"error" text,
	"created_by" uuid CONSTRAINT "pur_outbox_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "pur_outbox_status_ck" CHECK ("pur_outbox"."status" in ('WAITING', 'SENT', 'FAILED'))
);
CREATE INDEX IF NOT EXISTS "pur_outbox_status_idx" ON "pur_outbox" USING btree ("status");

CREATE TABLE IF NOT EXISTS "pur_grns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grn_no" text NOT NULL,
	"order_id" uuid CONSTRAINT "pur_grns_order_id_pur_orders_id_fk" REFERENCES "pur_orders"("id") ON DELETE RESTRICT,
	"vendor_id" uuid NOT NULL CONSTRAINT "pur_grns_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"dept_code" text NOT NULL CONSTRAINT "pur_grns_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE RESTRICT,
	"emergency" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"received_on" date NOT NULL,
	"challan_no" text,
	"challan_date" date,
	"bill_no" text,
	"bill_date" date,
	"challan_file_id" uuid CONSTRAINT "pur_grns_challan_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"inspection_result" text DEFAULT 'NOT_DONE' NOT NULL,
	"inspection_remark" text DEFAULT '' NOT NULL,
	"inspection_file_id" uuid CONSTRAINT "pur_grns_inspection_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"note" text DEFAULT '' NOT NULL,
	"total_paise" bigint DEFAULT 0 NOT NULL,
	"inv_document_id" uuid CONSTRAINT "pur_grns_inv_document_id_inv_documents_id_fk" REFERENCES "inv_documents"("id") ON DELETE SET NULL,
	"flow_request_id" uuid CONSTRAINT "pur_grns_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"reversal_flow_request_id" uuid CONSTRAINT "pur_grns_reversal_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"reversal_reason" text,
	"reversal_document_id" uuid CONSTRAINT "pur_grns_reversal_document_id_inv_documents_id_fk" REFERENCES "inv_documents"("id") ON DELETE SET NULL,
	"received_by" uuid CONSTRAINT "pur_grns_received_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"received_by_name" text DEFAULT '' NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_grns_status_ck" CHECK ("pur_grns"."status" in ('DRAFT', 'ASKED', 'ACCEPTED', 'REJECTED', 'REVERSAL_ASKED', 'REVERSED', 'CANCELLED')),
	CONSTRAINT "pur_grns_inspection_ck" CHECK ("pur_grns"."inspection_result" in ('NOT_DONE', 'PASSED', 'PARTLY', 'FAILED')),
	CONSTRAINT "pur_grns_total_ck" CHECK ("pur_grns"."total_paise" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_grns_no_uq" ON "pur_grns" USING btree ("grn_no");
CREATE INDEX IF NOT EXISTS "pur_grns_order_idx" ON "pur_grns" USING btree ("order_id");
CREATE INDEX IF NOT EXISTS "pur_grns_status_idx" ON "pur_grns" USING btree ("status");
CREATE INDEX IF NOT EXISTS "pur_grns_dept_idx" ON "pur_grns" USING btree ("dept_code");

CREATE TABLE IF NOT EXISTS "pur_grn_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grn_id" uuid NOT NULL CONSTRAINT "pur_grn_lines_grn_id_pur_grns_id_fk" REFERENCES "pur_grns"("id") ON DELETE CASCADE,
	"line_no" integer NOT NULL,
	"order_line_id" uuid CONSTRAINT "pur_grn_lines_order_line_id_pur_order_lines_id_fk" REFERENCES "pur_order_lines"("id") ON DELETE SET NULL,
	"item_id" uuid CONSTRAINT "pur_grn_lines_item_id_inv_items_id_fk" REFERENCES "inv_items"("id") ON DELETE SET NULL,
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
CREATE UNIQUE INDEX IF NOT EXISTS "pur_grn_lines_no_uq" ON "pur_grn_lines" USING btree ("grn_id","line_no");

INSERT INTO "pur_settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;
INSERT INTO "pur_number_series" ("series") VALUES ('REQUEST'), ('PCS'), ('PO'), ('GRN') ON CONFLICT DO NOTHING;

COMMIT;
