-- ACDRI ERPOne, Purchase (Module 8): what Pratik answered after the first push. Only adds. Safe to run twice. A NEW file because
-- 2026-12-purchase-module.sql and 2026-12-purchase-permissions.sql are already applied on Preview and are never edited.
--
--   pur_dept_margins        answer 2: the margin % ACDRI adds to a vendor's cost on outsourced work, one row per department (Settings > Purchase)
--   pur_vendor_contracts    answer 2: fixed-rate contracts with a vendor for a set period (approval row 17); an order placed under an active one
--                           needs no new vendor quotation or PCS
--   pur_orders.contract_id  the contract an order is placed under
--   pur_payment_links       answer 3: a Payment Desk payment advice that pays for a purchase order or a goods receipt (Purchase has no payment flow)
--   pur_negotiations        Module 9 answer 6: the rounds of negotiating a vendor's quotation
--
-- No permission is added: Purchase's existing rights cover it (purchase.settings: margins; purchase.vendors: contracts; purchase.po and
-- purchase.grn: payment links; purchase.quotes: negotiation). No row is changed or removed.
BEGIN;

CREATE TABLE IF NOT EXISTS "pur_dept_margins" (
	"dept_code" text PRIMARY KEY NOT NULL CONSTRAINT "pur_dept_margins_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE CASCADE,
	"margin_pct" numeric(6, 2) DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_dept_margins_pct_ck" CHECK ("pur_dept_margins"."margin_pct" >= 0 and "pur_dept_margins"."margin_pct" <= 1000)
);

CREATE TABLE IF NOT EXISTS "pur_vendor_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL CONSTRAINT "pur_vendor_contracts_vendor_id_vendors_id_fk" REFERENCES "vendors"("id") ON DELETE RESTRICT,
	"dept_code" text CONSTRAINT "pur_vendor_contracts_dept_code_departments_code_fk" REFERENCES "departments"("code") ON DELETE RESTRICT,
	"title" text NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"rate" numeric(14, 4),
	"unit" text DEFAULT '' NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date NOT NULL,
	"status" text DEFAULT 'WAITING' NOT NULL,
	"file_id" uuid CONSTRAINT "pur_vendor_contracts_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"flow_request_id" uuid CONSTRAINT "pur_vendor_contracts_flow_request_id_flow_requests_id_fk" REFERENCES "flow_requests"("id") ON DELETE SET NULL,
	"ended_reason" text,
	"created_by" uuid CONSTRAINT "pur_vendor_contracts_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_vendor_contracts_status_ck" CHECK ("pur_vendor_contracts"."status" in ('WAITING', 'ACTIVE', 'REJECTED', 'ENDED', 'CANCELLED')),
	CONSTRAINT "pur_vendor_contracts_period_ck" CHECK ("pur_vendor_contracts"."valid_to" >= "pur_vendor_contracts"."valid_from"),
	CONSTRAINT "pur_vendor_contracts_rate_ck" CHECK ("pur_vendor_contracts"."rate" is null or "pur_vendor_contracts"."rate" >= 0)
);
CREATE INDEX IF NOT EXISTS "pur_vendor_contracts_vendor_idx" ON "pur_vendor_contracts" USING btree ("vendor_id");
CREATE INDEX IF NOT EXISTS "pur_vendor_contracts_status_idx" ON "pur_vendor_contracts" USING btree ("status");

CREATE TABLE IF NOT EXISTS "pur_negotiations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_id" uuid NOT NULL CONSTRAINT "pur_negotiations_quote_id_pur_quotes_id_fk" REFERENCES "pur_quotes"("id") ON DELETE CASCADE,
	"round_no" integer NOT NULL,
	"was_paise" bigint NOT NULL,
	"offered_paise" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"by_user" uuid CONSTRAINT "pur_negotiations_by_user_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_negotiations_offer_ck" CHECK ("pur_negotiations"."was_paise" >= 0 and "pur_negotiations"."offered_paise" >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_negotiations_round_uq" ON "pur_negotiations" USING btree ("quote_id","round_no");

ALTER TABLE "pur_orders" ADD COLUMN IF NOT EXISTS "contract_id" uuid;
DO $$ BEGIN
	ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_contract_id_pur_vendor_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "pur_vendor_contracts"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "pur_payment_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_request_id" uuid NOT NULL CONSTRAINT "pur_payment_links_payment_request_id_pa_requests_id_fk" REFERENCES "pa_requests"("id") ON DELETE RESTRICT,
	"order_id" uuid CONSTRAINT "pur_payment_links_order_id_pur_orders_id_fk" REFERENCES "pur_orders"("id") ON DELETE CASCADE,
	"grn_id" uuid CONSTRAINT "pur_payment_links_grn_id_pur_grns_id_fk" REFERENCES "pur_grns"("id") ON DELETE CASCADE,
	"linked_by" uuid CONSTRAINT "pur_payment_links_linked_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"linked_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_payment_links_target_ck" CHECK (("pur_payment_links"."order_id" is null) <> ("pur_payment_links"."grn_id" is null))
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_payment_links_order_uq" ON "pur_payment_links" USING btree ("payment_request_id","order_id") WHERE "pur_payment_links"."order_id" is not null;
CREATE UNIQUE INDEX IF NOT EXISTS "pur_payment_links_grn_uq" ON "pur_payment_links" USING btree ("payment_request_id","grn_id") WHERE "pur_payment_links"."grn_id" is not null;
CREATE INDEX IF NOT EXISTS "pur_payment_links_order_idx" ON "pur_payment_links" USING btree ("order_id");
CREATE INDEX IF NOT EXISTS "pur_payment_links_grn_idx" ON "pur_payment_links" USING btree ("grn_id");

COMMIT;
