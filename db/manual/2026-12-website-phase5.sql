-- Website back office, Phase 5 (bookings) and Phase 6 (payments): venue bookings, payments, refunds,
-- the booking history, and the venue emails. Additive only, safe to run twice. From `drizzle-kit
-- export`, with IF NOT EXISTS added (foreign keys inside DO blocks).
-- Run with:
--   psql "<direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-website-phase5.sql

-- Settings > Venues > Emails.
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_team_email" text;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "venue_emails" jsonb DEFAULT '{}'::jsonb NOT NULL;

-- Emails about a booking show on the booking.
ALTER TABLE "email_log" ADD COLUMN IF NOT EXISTS "booking_id" uuid;

CREATE TABLE IF NOT EXISTS "venue_counters" (
	"fy" text PRIMARY KEY NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "venue_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_no" text NOT NULL,
	"fy" text NOT NULL,
	"seq" integer NOT NULL,
	"code" text NOT NULL,
	"hall_id" uuid NOT NULL,
	"source" text NOT NULL,
	"payment_choice" text NOT NULL,
	"status" text NOT NULL,
	"event_start" date NOT NULL,
	"event_end" date NOT NULL,
	"blocked_start" date NOT NULL,
	"blocked_end" date NOT NULL,
	"tier_hours" integer,
	"start_time" text,
	"end_time" text,
	"event_name" text NOT NULL,
	"event_description" text,
	"expo_type" text,
	"layout" text,
	"guests" integer,
	"needs" text,
	"daily_schedule" jsonb,
	"customer_id" uuid,
	"company_name" text NOT NULL,
	"gstin" text,
	"company_address" text,
	"company_state" text,
	"pincode" text,
	"contact_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"price_lines" jsonb NOT NULL,
	"subtotal_paise" bigint NOT NULL,
	"gst_pct" numeric(5, 2) NOT NULL,
	"gst_paise" bigint NOT NULL,
	"security_deposit_paise" bigint DEFAULT 0 NOT NULL,
	"total_paise" bigint NOT NULL,
	"amount_paid_paise" bigint DEFAULT 0 NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"pencil_expires_at" timestamp with time zone,
	"pay_by_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"declined_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"refund_due_paise" bigint,
	"completed_at" timestamp with time zone,
	"released_by_booking_id" uuid,
	"security_refunded_at" timestamp with time zone,
	"expiring_sent_at" timestamp with time zone,
	"balance_reminder_at" timestamp with time zone,
	"event_reminder_at" timestamp with time zone,
	"notes" text,
	"created_by" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "venue_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"method" text NOT NULL,
	"status" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"razorpay_order_id" text,
	"razorpay_payment_id" text,
	"reference" text,
	"note" text,
	"paid_at" timestamp with time zone,
	"recorded_by" text,
	"recorded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "venue_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"payment_id" uuid,
	"amount_paise" bigint NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"method" text NOT NULL,
	"status" text NOT NULL,
	"razorpay_refund_id" text,
	"reference" text,
	"created_by" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "venue_booking_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"booking_id" uuid NOT NULL,
	"type" text NOT NULL,
	"message" text NOT NULL,
	"by" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_log_booking_id_venue_bookings_id_fk') THEN
    ALTER TABLE "email_log" ADD CONSTRAINT "email_log_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE set null ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_booking_events_booking_id_venue_bookings_id_fk') THEN
    ALTER TABLE "venue_booking_events" ADD CONSTRAINT "venue_booking_events_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_bookings_hall_id_venue_halls_id_fk') THEN
    ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_hall_id_venue_halls_id_fk" FOREIGN KEY ("hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_bookings_customer_id_customers_id_fk') THEN
    ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_bookings_decided_by_user_id_app_users_id_fk') THEN
    ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_decided_by_user_id_app_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_bookings_created_by_user_id_app_users_id_fk') THEN
    ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_created_by_user_id_app_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_days_booking_id_venue_bookings_id_fk') THEN
    ALTER TABLE "venue_days" ADD CONSTRAINT "venue_days_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE set null ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_payments_booking_id_venue_bookings_id_fk') THEN
    ALTER TABLE "venue_payments" ADD CONSTRAINT "venue_payments_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_payments_recorded_by_user_id_app_users_id_fk') THEN
    ALTER TABLE "venue_payments" ADD CONSTRAINT "venue_payments_recorded_by_user_id_app_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_refunds_booking_id_venue_bookings_id_fk') THEN
    ALTER TABLE "venue_refunds" ADD CONSTRAINT "venue_refunds_booking_id_venue_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."venue_bookings"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_refunds_payment_id_venue_payments_id_fk') THEN
    ALTER TABLE "venue_refunds" ADD CONSTRAINT "venue_refunds_payment_id_venue_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."venue_payments"("id") ON DELETE no action ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_refunds_created_by_user_id_app_users_id_fk') THEN
    ALTER TABLE "venue_refunds" ADD CONSTRAINT "venue_refunds_created_by_user_id_app_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "email_log_booking_idx" ON "email_log" USING btree ("booking_id");
CREATE INDEX IF NOT EXISTS "venue_booking_events_booking_idx" ON "venue_booking_events" USING btree ("booking_id","created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "venue_bookings_no_idx" ON "venue_bookings" USING btree ("booking_no");
CREATE UNIQUE INDEX IF NOT EXISTS "venue_bookings_code_idx" ON "venue_bookings" USING btree ("code");
CREATE INDEX IF NOT EXISTS "venue_bookings_hall_idx" ON "venue_bookings" USING btree ("hall_id","blocked_start");
CREATE INDEX IF NOT EXISTS "venue_bookings_status_idx" ON "venue_bookings" USING btree ("status");
CREATE UNIQUE INDEX IF NOT EXISTS "venue_payments_order_idx" ON "venue_payments" USING btree ("razorpay_order_id");
CREATE UNIQUE INDEX IF NOT EXISTS "venue_payments_payment_idx" ON "venue_payments" USING btree ("razorpay_payment_id");
CREATE INDEX IF NOT EXISTS "venue_payments_booking_idx" ON "venue_payments" USING btree ("booking_id");
CREATE INDEX IF NOT EXISTS "venue_refunds_booking_idx" ON "venue_refunds" USING btree ("booking_id");
CREATE UNIQUE INDEX IF NOT EXISTS "venue_refunds_razorpay_idx" ON "venue_refunds" USING btree ("razorpay_refund_id");

-- The new permissions, on the default roles (approval and payment kept apart: Accounts records venue payments, Admin doesn't).
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, p.permission FROM "roles" r
JOIN (VALUES
  ('Admin', 'venues.bookings'), ('Admin', 'venues.bookings.approve'),
  ('Manager', 'venues.bookings'), ('Manager', 'venues.bookings.approve'),
  ('Venue manager', 'venues.bookings'), ('Venue manager', 'venues.bookings.approve'),
  ('Accounts', 'venues.payments.record')
) AS p(role_name, permission) ON p.role_name = r.name
ON CONFLICT DO NOTHING;
