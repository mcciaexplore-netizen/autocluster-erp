-- CRM workflow, Group 1 (Dec 2026): a vendor enquiry. For an Outsource enquiry, Purchase asks several vendors at once whether they can do the
-- work, and records each answer (feasible yes, partly or no; a price, the days and how long the price holds if the vendor gives them; a file).
-- Nothing is bought, so there is no approval row; the answers are not a PCS (the PCS, approval row 13, stays the approval before a quotation
-- uses a vendor's price).
--
-- Additive only and safe to run twice: two new tables and their indexes. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Money is whole paise (bigint).
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "pur_enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL CONSTRAINT "pur_enquiries_lead_id_leads_id_fk" REFERENCES "leads"("id") ON DELETE RESTRICT,
	"no" integer NOT NULL,
	"question" text NOT NULL,
	"reply_by" date,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"closed_note" text,
	"created_by" uuid CONSTRAINT "pur_enquiries_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_enquiries_status_ck" CHECK ("status" in ('OPEN', 'CLOSED', 'CANCELLED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_enquiries_lead_no_uq" ON "pur_enquiries" ("lead_id", "no");
CREATE INDEX IF NOT EXISTS "pur_enquiries_status_idx" ON "pur_enquiries" ("status");

CREATE TABLE IF NOT EXISTS "pur_enquiry_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enquiry_id" uuid NOT NULL CONSTRAINT "pur_enquiry_vendors_enquiry_id_pur_enquiries_id_fk" REFERENCES "pur_enquiries"("id") ON DELETE CASCADE,
	"vendor_id" uuid NOT NULL CONSTRAINT "pur_enquiry_vendors_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"status" text DEFAULT 'TO_SEND' NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid CONSTRAINT "pur_enquiry_vendors_sent_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"feasible" text,
	"price_paise" bigint,
	"lead_days" integer,
	"valid_till" date,
	"remark" text DEFAULT '' NOT NULL,
	"reply_file_id" uuid CONSTRAINT "pur_enquiry_vendors_reply_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"replied_at" timestamp with time zone,
	"replied_by" uuid CONSTRAINT "pur_enquiry_vendors_replied_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_enquiry_vendors_status_ck" CHECK ("status" in ('TO_SEND', 'SENT', 'REPLIED')),
	CONSTRAINT "pur_enquiry_vendors_feasible_ck" CHECK ("feasible" is null or "feasible" in ('YES', 'PARTLY', 'NO')),
	CONSTRAINT "pur_enquiry_vendors_price_ck" CHECK ("price_paise" is null or "price_paise" > 0),
	CONSTRAINT "pur_enquiry_vendors_days_ck" CHECK ("lead_days" is null or "lead_days" between 0 and 3650)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_enquiry_vendors_enquiry_vendor_uq" ON "pur_enquiry_vendors" ("enquiry_id", "vendor_id");
CREATE INDEX IF NOT EXISTS "pur_enquiry_vendors_vendor_idx" ON "pur_enquiry_vendors" ("vendor_id");

COMMIT;
