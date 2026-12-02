-- Website back office, phase 3 (additive only). Safe to run twice.
-- Apply to a Neon database (Preview, later live) inside one transaction; the local database uses db:push.
-- Taken from `drizzle-kit export` (the code), so it matches db/schema.ts exactly.

CREATE TABLE IF NOT EXISTS "website_routes" (
	"service_id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"dept_code" text,
	"assignee_id" uuid,
	"notify_email" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "email_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"lead_id" uuid,
	"to_address" text NOT NULL,
	"subject" text NOT NULL,
	"status" text NOT NULL,
	"detail" text,
	"provider_id" text,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_ack_enabled" boolean DEFAULT true NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_ack_subject" text DEFAULT 'We have received your enquiry ({reference})' NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_ack_body" text DEFAULT 'Dear {contact_name},

Thank you for contacting {org_name} about {topic}.

We have received your enquiry. Your reference is {reference}. Please quote it if you write or call us.

Our team will get back to you soon.

{org_name}' NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_stage_emails_enabled" boolean DEFAULT false NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_stage_subject" text DEFAULT 'Update on your enquiry {reference}' NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_stage_body" text DEFAULT 'Dear {contact_name},

Your enquiry {reference} with {org_name} about {topic} is now: {stage}.

If you have any questions, please reply to this email or call us.

{org_name}' NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_nudge_enabled" boolean DEFAULT true NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "website_nudge_hours" integer DEFAULT 48 NOT NULL;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "website_nudged_at" timestamp with time zone;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_log_lead_id_leads_id_fk') THEN
    ALTER TABLE "email_log" ADD CONSTRAINT "email_log_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_routes_dept_code_departments_code_fk') THEN
    ALTER TABLE "website_routes" ADD CONSTRAINT "website_routes_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "public"."departments"("code") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'website_routes_assignee_id_team_members_id_fk') THEN
    ALTER TABLE "website_routes" ADD CONSTRAINT "website_routes_assignee_id_team_members_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "email_log_dedupe_idx" ON "email_log" USING btree ("dedupe_key");
CREATE INDEX IF NOT EXISTS "email_log_lead_idx" ON "email_log" USING btree ("lead_id");
CREATE INDEX IF NOT EXISTS "email_log_created_idx" ON "email_log" USING btree ("created_at");

-- Data: the sixth department, and the new permissions for the existing Admin, Manager and Viewer roles
-- (the four new roles, Marketing, HOD, Venue manager and Training coordinator, are added by the app's
-- default-role setup, db:seed or db:reset).
INSERT INTO "departments" ("code", "name", "description", "sort_order")
VALUES ('BAT', 'Battery & Cell Testing', 'EV battery packs, modules and cells: safety, performance and abuse tests', 6)
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, p.permission FROM "roles" r
JOIN (VALUES ('Admin', 'crm.routing.view'), ('Admin', 'crm.routing.edit'), ('Manager', 'crm.routing.view'), ('Manager', 'crm.routing.edit'), ('Viewer', 'crm.routing.view')) AS p(role_name, permission)
  ON p.role_name = r.name
ON CONFLICT DO NOTHING;
