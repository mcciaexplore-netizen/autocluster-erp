-- Venues (Dec 2026, Module 10 stage A7): a hall can have a second day rate, for a booking that is an exhibition. Additive only and safe to run twice.
--   * venue_halls.exhibition_day_price_paise: the exhibition day rate. Empty (null) = the hall has one rate only and every booking is charged its day rate,
--     exactly as before. Only day-priced halls use it.
--   * venue_bookings.rate_kind: which of the two rates a booking is charged, STANDARD or EXHIBITION. Every booking that exists, and every website booking, is
--     STANDARD. The booking's price is kept in its own price lines, so changing a hall's rates later never changes a booking already made.
-- Nothing is updated or removed, no row is added, and no existing hall or booking changes its price.
-- Applied by the Vercel build (db/manual runner); the whole file is one transaction, so it applies completely or not at all.

BEGIN;

ALTER TABLE "venue_halls" ADD COLUMN IF NOT EXISTS "exhibition_day_price_paise" bigint;
ALTER TABLE "venue_bookings" ADD COLUMN IF NOT EXISTS "rate_kind" text DEFAULT 'STANDARD' NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_bookings_rate_kind_check') THEN
    ALTER TABLE "venue_bookings" ADD CONSTRAINT "venue_bookings_rate_kind_check" CHECK ("rate_kind" in ('STANDARD', 'EXHIBITION'));
  END IF;
END $$;

COMMIT;
