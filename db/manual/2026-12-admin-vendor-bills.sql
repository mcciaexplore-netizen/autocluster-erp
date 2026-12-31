-- Admin (Dec 2026, Module 10, part 1, stage A5): the register of housekeeping and security bills. Each bill is from a vendor of the Purchase vendor list (no second
-- list of vendors), for a service from Admin's own list, for the month it covers. Optionally linked to a Payment Desk request by its number, which the register
-- only reads (the status of that request); nobody types a paid amount here.
--
-- Additive only and safe to run twice: two new tables, empty. No row is inserted, nothing existing is changed, renamed, deleted or updated, and no permission
-- is added or changed (admin.view and admin.manage cover who sees and who enters). The list of services is Admin's own and starts empty. A service is never
-- deleted (made inactive). A bill is never deleted: a revision is the same bill changed with a reason, and the old values stay in Admin's History.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "adm_bill_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid CONSTRAINT "adm_bill_services_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "adm_bill_services_name_key" ON "adm_bill_services" (lower("name"));

CREATE TABLE IF NOT EXISTS "adm_vendor_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL CONSTRAINT "adm_vendor_bills_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"service_id" uuid NOT NULL CONSTRAINT "adm_vendor_bills_service_id_adm_bill_services_id_fk" REFERENCES "adm_bill_services"("id") ON DELETE RESTRICT,
	"month" date NOT NULL,
	"bill_no" text NOT NULL,
	"bill_date" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"file_id" uuid CONSTRAINT "adm_vendor_bills_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"payment_request_id" uuid CONSTRAINT "adm_vendor_bills_payment_request_id_pa_requests_id_fk" REFERENCES "pa_requests"("id") ON DELETE SET NULL,
	"created_by" uuid CONSTRAINT "adm_vendor_bills_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_vendor_bills_month_check" CHECK (extract(day from "month") = 1),
	CONSTRAINT "adm_vendor_bills_amount_check" CHECK ("amount_paise" > 0)
);
CREATE INDEX IF NOT EXISTS "adm_vendor_bills_month_idx" ON "adm_vendor_bills" ("month");
CREATE INDEX IF NOT EXISTS "adm_vendor_bills_vendor_idx" ON "adm_vendor_bills" ("vendor_id", "service_id", "month");
CREATE INDEX IF NOT EXISTS "adm_vendor_bills_request_idx" ON "adm_vendor_bills" ("payment_request_id");

COMMIT;
