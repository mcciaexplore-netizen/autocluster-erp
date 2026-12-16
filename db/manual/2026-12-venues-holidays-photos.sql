-- Venues (Dec 2026): holiday types and hall photos (commit 205d6c7).
-- Additive only and safe to run twice: one new nullable column on holidays, one on venue_halls, and one new table.
-- Changes no existing row, so no booking, hall, rate or holiday is touched. Run it BEFORE the new version starts:
-- the new code reads venue_halls.image_url on the website's halls, availability and booking requests.
--
-- 1. A holiday's type: AUTO_CLUSTER (the institute's own) or NATIONAL. Null = never chosen; the app then decides
--    from the name (lib/venues/holidays.ts), so the holidays already entered need no update.
ALTER TABLE "holidays" ADD COLUMN IF NOT EXISTS "kind" text;

-- 2. A hall's uploaded photo: the address it is served from, or null (then the website's photo is shown).
ALTER TABLE "venue_halls" ADD COLUMN IF NOT EXISTS "image_url" text;

-- 3. The uploaded photos themselves, one per hall, kept in the database (3 MB max each, checked by the app).
CREATE TABLE IF NOT EXISTS "venue_hall_images" (
	"hall_id" uuid PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_hall_images_hall_id_venue_halls_id_fk') THEN
    ALTER TABLE "venue_hall_images" ADD CONSTRAINT "venue_hall_images_hall_id_venue_halls_id_fk" FOREIGN KEY ("hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
