-- Hall bookings: "Meal included" / "Meal not included" on a booking (Venues > New booking). When a meal is included, staff
-- are taken to Meal management after booking. Additive and safe to run twice.
ALTER TABLE venue_bookings ADD COLUMN IF NOT EXISTS meal_included boolean NOT NULL DEFAULT false;
