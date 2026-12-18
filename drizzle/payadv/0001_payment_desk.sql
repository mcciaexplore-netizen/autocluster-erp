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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "pa_branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_branches_org_name" UNIQUE("org_id","name")
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "pa_departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"head_employee_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_departments_org_name" UNIQUE("org_id","name")
);
--> statement-breakpoint
CREATE TABLE "pa_designations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pa_designations_org_name" UNIQUE("org_id","name")
);
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "pa_employee_authorities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"authority_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "pa_employee_authorities_uq" UNIQUE("employee_id","authority_id")
);
--> statement-breakpoint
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
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pa_member_roles" (
	"org_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"scope_value" text,
	CONSTRAINT "pa_member_roles_member_id_role_id_pk" PRIMARY KEY("member_id","role_id")
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "pa_serial_counters" (
	"org_id" uuid NOT NULL,
	"financial_year" text NOT NULL,
	"series" text NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pa_serial_counters_org_id_financial_year_series_pk" PRIMARY KEY("org_id","financial_year","series")
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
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
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
ALTER TABLE "pa_attachments" ADD CONSTRAINT "pa_attachments_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_attachments" ADD CONSTRAINT "pa_attachments_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_vendor_request_id_pa_vendor_requests_id_fk" FOREIGN KEY ("vendor_request_id") REFERENCES "public"."pa_vendor_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_audit_log" ADD CONSTRAINT "pa_audit_log_actor_user_id_app_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_authorities" ADD CONSTRAINT "pa_authorities_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_authorities" ADD CONSTRAINT "pa_authorities_employee_id_pa_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_branches" ADD CONSTRAINT "pa_branches_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_cash_voucher_items" ADD CONSTRAINT "pa_cash_voucher_items_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_cash_voucher_items" ADD CONSTRAINT "pa_cash_voucher_items_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_cash_voucher_items" ADD CONSTRAINT "pa_cash_voucher_items_attachment_id_pa_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."pa_attachments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_departments" ADD CONSTRAINT "pa_departments_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_departments" ADD CONSTRAINT "pa_departments_head_employee_id_pa_employees_id_fk" FOREIGN KEY ("head_employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_designations" ADD CONSTRAINT "pa_designations_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_document_rules" ADD CONSTRAINT "pa_document_rules_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employee_authorities" ADD CONSTRAINT "pa_employee_authorities_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employee_authorities" ADD CONSTRAINT "pa_employee_authorities_employee_id_pa_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employee_authorities" ADD CONSTRAINT "pa_employee_authorities_authority_id_pa_authorities_id_fk" FOREIGN KEY ("authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_department_id_pa_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."pa_departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_branch_id_pa_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."pa_branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_designation_id_pa_designations_id_fk" FOREIGN KEY ("designation_id") REFERENCES "public"."pa_designations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_employees" ADD CONSTRAINT "pa_employees_reporting_manager_id_pa_employees_id_fk" FOREIGN KEY ("reporting_manager_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_member_roles" ADD CONSTRAINT "pa_member_roles_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_member_roles" ADD CONSTRAINT "pa_member_roles_member_id_pa_org_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_member_roles" ADD CONSTRAINT "pa_member_roles_role_id_pa_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."pa_roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_options" ADD CONSTRAINT "pa_options_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_app_user_id_app_users_id_fk" FOREIGN KEY ("app_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_employee_id_pa_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."pa_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_org_members" ADD CONSTRAINT "pa_org_members_authority_id_pa_authorities_id_fk" FOREIGN KEY ("authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_payment_entries" ADD CONSTRAINT "pa_payment_entries_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_payment_entries" ADD CONSTRAINT "pa_payment_entries_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_authority_id_pa_authorities_id_fk" FOREIGN KEY ("authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_submitted_by_member_id_pa_org_members_id_fk" FOREIGN KEY ("submitted_by_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_requests" ADD CONSTRAINT "pa_refund_requests_workflow_id_pa_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."pa_workflows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_review_history" ADD CONSTRAINT "pa_refund_review_history_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_review_history" ADD CONSTRAINT "pa_refund_review_history_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_reviews" ADD CONSTRAINT "pa_refund_reviews_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_reviews" ADD CONSTRAINT "pa_refund_reviews_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_refund_reviews" ADD CONSTRAINT "pa_refund_reviews_decided_by_authority_id_pa_authorities_id_fk" FOREIGN KEY ("decided_by_authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_refund_id_pa_refund_requests_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."pa_refund_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_request_approvals" ADD CONSTRAINT "pa_request_approvals_acted_by_member_id_pa_org_members_id_fk" FOREIGN KEY ("acted_by_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_request_types" ADD CONSTRAINT "pa_request_types_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_vendor_id_pa_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."pa_vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_pending_vendor_request_id_pa_vendor_requests_id_fk" FOREIGN KEY ("pending_vendor_request_id") REFERENCES "public"."pa_vendor_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_submitted_by_member_id_pa_org_members_id_fk" FOREIGN KEY ("submitted_by_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_recommending_authority_id_pa_authorities_id_fk" FOREIGN KEY ("recommending_authority_id") REFERENCES "public"."pa_authorities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_requests" ADD CONSTRAINT "pa_requests_workflow_id_pa_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."pa_workflows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_roles" ADD CONSTRAINT "pa_roles_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_serial_counters" ADD CONSTRAINT "pa_serial_counters_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_vendor_bank_accounts" ADD CONSTRAINT "pa_vendor_bank_accounts_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_vendor_bank_accounts" ADD CONSTRAINT "pa_vendor_bank_accounts_vendor_id_pa_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."pa_vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_vendor_bank_accounts" ADD CONSTRAINT "pa_vendor_bank_accounts_source_request_id_pa_requests_id_fk" FOREIGN KEY ("source_request_id") REFERENCES "public"."pa_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_vendor_requests" ADD CONSTRAINT "pa_vendor_requests_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_vendor_requests" ADD CONSTRAINT "pa_vendor_requests_request_id_pa_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."pa_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_vendor_requests" ADD CONSTRAINT "pa_vendor_requests_approved_vendor_id_pa_vendors_id_fk" FOREIGN KEY ("approved_vendor_id") REFERENCES "public"."pa_vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_vendors" ADD CONSTRAINT "pa_vendors_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_workflow_id_pa_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."pa_workflows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_approver_member_id_pa_org_members_id_fk" FOREIGN KEY ("approver_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_approver_role_id_pa_roles_id_fk" FOREIGN KEY ("approver_role_id") REFERENCES "public"."pa_roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_workflow_stages" ADD CONSTRAINT "pa_workflow_stages_alternate_member_id_pa_org_members_id_fk" FOREIGN KEY ("alternate_member_id") REFERENCES "public"."pa_org_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_workflows" ADD CONSTRAINT "pa_workflows_org_id_pa_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."pa_organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pa_workflows" ADD CONSTRAINT "pa_workflows_department_id_pa_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."pa_departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pa_attachments_request_idx" ON "pa_attachments" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "pa_audit_log_org_idx" ON "pa_audit_log" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "pa_audit_log_request_idx" ON "pa_audit_log" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX "pa_authorities_org_idx" ON "pa_authorities" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "pa_employees_org_idx" ON "pa_employees" USING btree ("org_id","full_name");--> statement-breakpoint
CREATE INDEX "pa_org_members_user_idx" ON "pa_org_members" USING btree ("app_user_id");--> statement-breakpoint
CREATE INDEX "pa_refund_requests_org_idx" ON "pa_refund_requests" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "pa_refund_review_history_idx" ON "pa_refund_review_history" USING btree ("refund_id");--> statement-breakpoint
CREATE INDEX "pa_request_approvals_request_idx" ON "pa_request_approvals" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "pa_request_approvals_refund_idx" ON "pa_request_approvals" USING btree ("refund_id");--> statement-breakpoint
CREATE INDEX "pa_requests_org_status_idx" ON "pa_requests" USING btree ("org_id","status","submitted_at");--> statement-breakpoint
CREATE INDEX "pa_requests_authority_idx" ON "pa_requests" USING btree ("org_id","recommending_authority_id");--> statement-breakpoint
CREATE INDEX "pa_vendor_requests_org_idx" ON "pa_vendor_requests" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "pa_vendors_org_idx" ON "pa_vendors" USING btree ("org_id","company_name");--> statement-breakpoint
CREATE INDEX "pa_workflows_org_idx" ON "pa_workflows" USING btree ("org_id","request_type");