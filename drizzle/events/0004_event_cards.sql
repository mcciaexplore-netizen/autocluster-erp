-- Event cards: a fee on each event (whole rupees; empty = none shown, 0 = Free) and a poster picture uploaded in the
-- Events form. One new column and one new table; nothing else is changed. Written by hand (same as 0001..0003).
-- Safe to run more than once. A new database gets these from the code (db/schema.ts); a database that already exists
-- needs this one-time script.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "price" integer;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_posters" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"content_type" text NOT NULL,
	"data" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "event_posters" ADD CONSTRAINT "event_posters_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
