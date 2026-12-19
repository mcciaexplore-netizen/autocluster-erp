-- Venues: a hall booking can say a meal is included (staff are then taken to Meal management to arrange it).
-- Additive, safe to run twice. Only where the Venues tables exist.
DO $$
BEGIN
  IF to_regclass('public.venue_bookings') IS NOT NULL THEN
    ALTER TABLE venue_bookings ADD COLUMN IF NOT EXISTS meal_included boolean NOT NULL DEFAULT false;
  END IF;
END $$;
