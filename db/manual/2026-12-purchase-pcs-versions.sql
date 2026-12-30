-- Purchase (Dec 2026): the earlier approved versions of a Price Comparison Statement (PCS), kept when a vendor's price is negotiated again after approval.
--
-- Additive only and safe to run twice: one new table and its index. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "pur_pcs_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pcs_id" uuid NOT NULL CONSTRAINT "pur_pcs_versions_pcs_id_pur_pcs_id_fk" REFERENCES "pur_pcs"("id") ON DELETE CASCADE,
	"version_no" integer NOT NULL,
	"status" text DEFAULT 'REPLACED' NOT NULL,
	"vendor_name" text NOT NULL,
	"vendor_paise" bigint NOT NULL,
	"snapshot" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"flow_request_id" uuid,
	"reason" text NOT NULL,
	"by_user" uuid CONSTRAINT "pur_pcs_versions_by_user_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pur_pcs_versions_status_ck" CHECK ("pur_pcs_versions"."status" in ('REPLACED', 'KEPT'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "pur_pcs_versions_no_uq" ON "pur_pcs_versions" ("pcs_id","version_no");

COMMIT;
