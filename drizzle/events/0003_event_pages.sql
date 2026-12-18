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
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "event_pages" ADD CONSTRAINT "event_pages_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "event_pages" ADD CONSTRAINT "event_pages_updated_by_id_app_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
