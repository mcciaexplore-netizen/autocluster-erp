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
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "events" ADD CONSTRAINT "events_created_by_id_app_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_start_idx" ON "events" USING btree ("start_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_web_idx" ON "events" USING btree ("show_on_website","end_date");
