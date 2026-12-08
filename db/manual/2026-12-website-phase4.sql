-- Website back office, Phase 4: Venues setup (halls, per-date controls, booking rules).
-- Additive only, safe to run twice. From `drizzle-kit export`, with IF NOT EXISTS added.
-- Run with:
--   psql "<direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-website-phase4.sql

-- Settings > Venues: the booking rules.
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_payment_mode" text DEFAULT 'AT_BOOKING' NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_pencil_hold_hours" integer DEFAULT 48 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_pencil_remind_hours" integer DEFAULT 24 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_checkout_hold_minutes" integer DEFAULT 15 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_deposit_min_pct" integer DEFAULT 50 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_balance_due_days" integer DEFAULT 7 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_approval_pay_days" integer DEFAULT 3 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_security_refund_days" integer DEFAULT 7 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_event_reminder_days" integer DEFAULT 2 NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_refund_slabs" jsonb DEFAULT '[{"minDays":30,"pct":90},{"minDays":15,"pct":50},{"minDays":0,"pct":0}]'::jsonb NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_terms" text DEFAULT '' NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_booking_prefix" text DEFAULT 'VB' NOT NULL;

CREATE TABLE IF NOT EXISTS "venue_halls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"capacity" integer,
	"area" text,
	"description" text,
	"layouts" text[] DEFAULT '{}'::text[] NOT NULL,
	"amenities" text[] DEFAULT '{}'::text[] NOT NULL,
	"hall_type" text DEFAULT 'standard' NOT NULL,
	"pricing_mode" text DEFAULT 'day' NOT NULL,
	"day_price_paise" bigint,
	"setup_day_price_paise" bigint,
	"hourly_tiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"open_from" text DEFAULT '08:00' NOT NULL,
	"open_to" text DEFAULT '20:00' NOT NULL,
	"gst_pct" numeric(5, 2) DEFAULT '18' NOT NULL,
	"security_deposit_paise" bigint DEFAULT 0 NOT NULL,
	"pencil_allowed" boolean DEFAULT false NOT NULL,
	"show_on_website" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"rate_note" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "venue_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hall_id" uuid NOT NULL,
	"date" date NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"reason" text,
	"price_paise" bigint,
	"tier_prices" jsonb,
	"price_note" text,
	"booking_id" uuid,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "venue_days" ADD CONSTRAINT "venue_days_hall_id_venue_halls_id_fk" FOREIGN KEY ("hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "venue_halls_slug_idx" ON "venue_halls" USING btree ("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "venue_days_hall_date_idx" ON "venue_days" USING btree ("hall_id","date");
CREATE INDEX IF NOT EXISTS "venue_days_date_idx" ON "venue_days" USING btree ("date");

-- Data: the website's six halls (rates from its signed rate card, 1 Dec 2026 – 31 Mar 2027). Meeting
-- Room 1, Meeting Room 2 and Open Space start hidden from the website. Existing halls are left alone.
INSERT INTO "venue_halls" ("slug", "name", "capacity", "area", "description", "layouts", "amenities", "hall_type", "pricing_mode", "day_price_paise", "setup_day_price_paise", "hourly_tiers", "pencil_allowed", "show_on_website", "sort_order")
VALUES
  ('exhibition-centre', 'Exhibition Centre', NULL, 'Hall A + B, about 3,000 sq m', 'Exhibition halls for engineering, consumer and trade shows. Both halls air conditioned, visitor parking and a cafeteria on site.', ARRAY['Exhibition stalls', 'Open floor']::text[], ARRAY['Air conditioning', 'Parking', 'Cafeteria']::text[], 'exhibition', 'day', 50000000, 22000000, '[]'::jsonb, true, true, 1),
  ('auditorium', 'Auditorium', 175, 'Stage 10.67 m × 5.06 m', 'Seated, air-conditioned auditorium with stage and VIP room.', ARRAY['Theatre']::text[], ARRAY['Air conditioning', 'Podium', 'Mic and PA system', 'VIP room', 'Power backup']::text[], 'standard', 'hourly', NULL, NULL, '[{"hours":4,"pricePaise":1000000},{"hours":8,"pricePaise":1800000}]'::jsonb, false, true, 2),
  ('training-seminar-hall', 'Training and Seminar Hall', 50, NULL, 'Seminar room for training and talks, theatre seating.', ARRAY['Theatre', 'Classroom']::text[], ARRAY['Air conditioning', 'Podium', 'Mic', 'Projector']::text[], 'standard', 'hourly', NULL, NULL, '[{"hours":2,"pricePaise":260000},{"hours":4,"pricePaise":470000},{"hours":8,"pricePaise":860000}]'::jsonb, false, true, 3),
  ('meeting-room-1', 'Meeting Room 1', 10, NULL, NULL, ARRAY['Boardroom']::text[], ARRAY['Air conditioning', 'Screen', 'Whiteboard']::text[], 'standard', 'hourly', NULL, NULL, '[{"hours":2,"pricePaise":280000},{"hours":4,"pricePaise":350000},{"hours":8,"pricePaise":540000}]'::jsonb, false, false, 4),
  ('meeting-room-2', 'Meeting Room 2', 10, NULL, NULL, ARRAY['Boardroom']::text[], ARRAY['Air conditioning', 'Whiteboard']::text[], 'standard', 'hourly', NULL, NULL, '[{"hours":2,"pricePaise":260000},{"hours":4,"pricePaise":330000},{"hours":8,"pricePaise":520000}]'::jsonb, false, false, 5),
  ('open-space', 'Open Space', NULL, 'About 1,000 sq m', NULL, ARRAY['Open floor']::text[], ARRAY[]::text[], 'standard', 'day', 4500000, NULL, '[]'::jsonb, false, false, 6)
ON CONFLICT ("slug") DO NOTHING;

-- The new permissions for the default roles that already exist.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, p.permission FROM "roles" r
JOIN (VALUES
  ('Admin', 'venues.view'), ('Admin', 'venues.availability'), ('Admin', 'venues.settings'),
  ('Manager', 'venues.view'), ('Manager', 'venues.availability'), ('Manager', 'venues.settings'),
  ('Sales', 'venues.view'), ('Accounts', 'venues.view'), ('Viewer', 'venues.view'), ('Marketing', 'venues.view'),
  ('Venue manager', 'venues.view'), ('Venue manager', 'venues.availability')
) AS p(role_name, permission) ON p.role_name = r.name
ON CONFLICT DO NOTHING;
