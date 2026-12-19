-- Events (Dec 2026): events registered in the ERP and shown on the main website's Events page, each with a page written
-- in the ERP (visual or HTML editor), a fee and an uploaded poster. Taken from drizzle/events/0001..0004.
-- Additive only and safe to run twice: three new tables (events, event_pages, event_posters), and the Events
-- permissions for the default roles. Changes no existing row, except step 0 below.
-- 0. New modules arrive switched OFF where they are new (the AWS rule in WHERE-THINGS-ARE.md): on a database that has no
--    events table yet (AWS), Events is added to Settings > Modules' "off" list; only Pratik switches it on there.
--    A database that already has the events table (the Vercel demo and Preview, where Events was tried) is left as it is.
-- Run it BEFORE the new version starts.
BEGIN;

DO $$ BEGIN
  IF to_regclass('public.events') IS NULL THEN
    UPDATE settings SET disabled_modules = array_append(disabled_modules, 'events')
    WHERE id = 1 AND NOT ('events' = ANY (disabled_modules));
  END IF;
END $$;

-- from drizzle/events/0001_events.sql
-- Events: what the organisation holds, registered in the ERP and shown on the main website's Events page.
-- Written by hand (same as drizzle/payadv/0001_payment_desk.sql). Safe to run more than once.
CREATE TABLE IF NOT EXISTS "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"category" text,
	"summary" text,
	"description" text,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"start_time" text,
	"end_time" text,
	"venue" text,
	"address" text,
	"poster_url" text,
	"registration_url" text,
	"show_on_website" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'SCHEDULED' NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_slug_unique" UNIQUE("slug")
);
DO $$ BEGIN
	ALTER TABLE "events" ADD CONSTRAINT "events_created_by_id_app_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
CREATE INDEX IF NOT EXISTS "events_start_idx" ON "events" USING btree ("start_date");
CREATE INDEX IF NOT EXISTS "events_web_idx" ON "events" USING btree ("show_on_website","end_date");

-- from drizzle/events/0002_events_permissions.sql
-- Events permissions for the default roles of a database that already has them (a new database gets them from the code:
-- lib/auth/permissions.ts). Admin and Manager can register events; every other default role can see them.
-- Only adds; never removes; safe to run more than once. A role an Admin renamed or created is not touched: tick the
-- permissions for it in Settings > Roles.
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, g.permission
FROM roles r
JOIN (VALUES
  ('Admin', 'events.view'), ('Admin', 'events.edit'),
  ('Manager', 'events.view'), ('Manager', 'events.edit'),
  ('Sales', 'events.view'), ('Accounts', 'events.view'), ('Planner', 'events.view'),
  ('Operator', 'events.view'), ('Store', 'events.view'), ('Viewer', 'events.view')
) AS g(role_name, permission) ON g.role_name = r.name
ON CONFLICT DO NOTHING;

-- from drizzle/events/0003_event_pages.sql
-- Event pages: the text staff write for an event's page on the website (Events > Page, visual or HTML code editor).
-- One new table; nothing else is changed. Written by hand (same as 0001_events.sql). Safe to run more than once.
-- A new database gets this table from the code (db/schema.ts); a database that already exists needs this one-time script.
CREATE TABLE IF NOT EXISTS "event_pages" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'visual' NOT NULL,
	"html" text DEFAULT '' NOT NULL,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
DO $$ BEGIN
	ALTER TABLE "event_pages" ADD CONSTRAINT "event_pages_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
	ALTER TABLE "event_pages" ADD CONSTRAINT "event_pages_updated_by_id_app_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- from drizzle/events/0004_event_cards.sql
-- Event cards: a fee on each event (whole rupees; empty = none shown, 0 = Free) and a poster picture uploaded in the
-- Events form. One new column and one new table; nothing else is changed. Written by hand (same as 0001..0003).
-- Safe to run more than once. A new database gets these from the code (db/schema.ts); a database that already exists
-- needs this one-time script.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "price" integer;
CREATE TABLE IF NOT EXISTS "event_posters" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"content_type" text NOT NULL,
	"data" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
DO $$ BEGIN
	ALTER TABLE "event_posters" ADD CONSTRAINT "event_posters_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
