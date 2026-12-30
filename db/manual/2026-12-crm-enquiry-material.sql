-- CRM and Projects (Dec 2026): material a customer sends for a feasibility check, before there is a project.
--
-- Additive only and safe to run twice: one new table and its indexes. Nothing existing is changed, renamed, deleted or updated, and no row is inserted.
-- The number comes from the same inward register as a project's; when the project opens, the entry joins it with that number (inward_entry_id).
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "lead_inwards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL CONSTRAINT "lead_inwards_lead_id_fkey" REFERENCES "leads"("id") ON DELETE CASCADE,
	"number" text NOT NULL,
	"received_on" date NOT NULL,
	"received_by" uuid CONSTRAINT "lead_inwards_received_by_fkey" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"received_by_name" text NOT NULL,
	"note" text,
	"items" jsonb NOT NULL,
	"returned_on" date,
	"returned_by_name" text,
	"inward_entry_id" uuid CONSTRAINT "lead_inwards_inward_entry_id_fkey" REFERENCES "inward_entries"("id") ON DELETE SET NULL,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" uuid CONSTRAINT "lead_inwards_created_by_fkey" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "lead_inwards_number_uq" ON "lead_inwards" ("number");
CREATE INDEX IF NOT EXISTS "lead_inwards_lead_idx" ON "lead_inwards" ("lead_id");

COMMIT;
