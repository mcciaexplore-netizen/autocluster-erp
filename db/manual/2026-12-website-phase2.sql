-- Website back office, phase 2 (additive only). Safe to run twice. Already on the Preview database.
-- Taken from `drizzle-kit export` (the code), so it matches db/schema.ts exactly.

ALTER TYPE "file_kind" ADD VALUE IF NOT EXISTS 'WEBSITE';

CREATE TABLE IF NOT EXISTS "api_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_id" text NOT NULL,
	"signature" text NOT NULL,
	"idempotency_key" text,
	"endpoint" text NOT NULL,
	"status" integer,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "api_rate_hits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bucket" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "gst_companies" (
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

CREATE TABLE IF NOT EXISTS "website_files" (
	"token" text PRIMARY KEY NOT NULL,
	"file_id" uuid NOT NULL,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "lead_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"label" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "website_ref" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "website_topic" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "website_details" jsonb;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "consent_at" timestamp with time zone;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "came_from" text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_files_lead_id_leads_id_fk') THEN
    ALTER TABLE "lead_files" ADD CONSTRAINT "lead_files_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_files_file_id_files_id_fk') THEN
    ALTER TABLE "lead_files" ADD CONSTRAINT "lead_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_files_file_id_files_id_fk') THEN
    ALTER TABLE "website_files" ADD CONSTRAINT "website_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "api_rate_hits_bucket_idx" ON "api_rate_hits" USING btree ("bucket","window_start");
CREATE INDEX IF NOT EXISTS "api_rate_hits_window_idx" ON "api_rate_hits" USING btree ("window_start");
CREATE UNIQUE INDEX IF NOT EXISTS "api_requests_signature_idx" ON "api_requests" USING btree ("key_id","signature");
CREATE UNIQUE INDEX IF NOT EXISTS "api_requests_idempotency_idx" ON "api_requests" USING btree ("key_id","idempotency_key");
CREATE INDEX IF NOT EXISTS "api_requests_created_idx" ON "api_requests" USING btree ("created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "lead_files_lead_file_idx" ON "lead_files" USING btree ("lead_id","file_id");
CREATE UNIQUE INDEX IF NOT EXISTS "leads_website_ref_idx" ON "leads" USING btree ("website_ref");
CREATE UNIQUE INDEX IF NOT EXISTS "website_files_file_idx" ON "website_files" USING btree ("file_id");
