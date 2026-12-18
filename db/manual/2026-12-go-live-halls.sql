-- Before go-live (Dec 2026): Exhibition Centre halls, pencil booking per hall, and the HR role.
-- Additive and safe to run twice. Changes no booking.
--
-- 1. Halls that share a floor: Hall A and Hall B are part of the Exhibition Centre (Hall A + B).
--    Booking a part takes the bigger hall too; booking the bigger hall takes every part; Hall A and
--    Hall B can go to different customers on the same day.
ALTER TABLE "venue_halls" ADD COLUMN IF NOT EXISTS "part_of_hall_id" uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'venue_halls_part_of_hall_id_venue_halls_id_fk') THEN
    ALTER TABLE "venue_halls" ADD CONSTRAINT "venue_halls_part_of_hall_id_venue_halls_id_fk" FOREIGN KEY ("part_of_hall_id") REFERENCES "public"."venue_halls"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- 2. Pencil booking (pay later, or part now) is on for every hall unless staff turn it off.
ALTER TABLE "venue_halls" ALTER COLUMN "pencil_allowed" SET DEFAULT true;
UPDATE "venue_halls" SET "pencil_allowed" = true WHERE NOT "pencil_allowed";

-- 3. Hall A and Hall B with the website's rate card (set-up day / event day), linked to the Exhibition
--    Centre. Only where the Exhibition Centre exists and they don't yet.
INSERT INTO "venue_halls" ("slug", "name", "capacity", "area", "description", "layouts", "amenities", "hall_type", "pricing_mode", "day_price_paise", "setup_day_price_paise", "hourly_tiers", "pencil_allowed", "show_on_website", "rate_note", "sort_order", "part_of_hall_id")
SELECT v.slug, v.name, NULL, v.area, v.description, ARRAY['Exhibition stalls', 'Open floor']::text[], ARRAY['Air conditioning', 'Parking', 'Cafeteria']::text[], 'exhibition', 'day', v.event_paise, v.setup_paise, '[]'::jsonb, true, true, ec.rate_note, ec.sort_order, ec.id
FROM "venue_halls" ec
CROSS JOIN (VALUES
  ('exhibition-hall-a', 'Exhibition Centre, Hall A', 'Hall A, about 2,000 sq m', 'Hall A of the Exhibition Centre on its own. Air conditioned, visitor parking and a cafeteria on site.', 40000000::bigint, 17000000::bigint),
  ('exhibition-hall-b', 'Exhibition Centre, Hall B', 'Hall B, about 1,000 sq m', 'Hall B of the Exhibition Centre on its own. Air conditioned, visitor parking and a cafeteria on site.', 20000000::bigint, 8000000::bigint)
) AS v(slug, name, area, description, event_paise, setup_paise)
WHERE ec.slug = 'exhibition-centre'
ON CONFLICT ("slug") DO NOTHING;
UPDATE "venue_halls" p SET "part_of_hall_id" = ec.id
FROM "venue_halls" ec
WHERE ec.slug = 'exhibition-centre' AND p.slug IN ('exhibition-hall-a', 'exhibition-hall-b') AND p.part_of_hall_id IS NULL;

-- 4. The HR role (careers applications from the website go to the first person holding it).
INSERT INTO "roles" ("name", "description", "is_system", "scope_own_departments", "sort_order")
SELECT 'HR', 'People: runs HR Studio, the job openings on the website and the careers applications that come in.', true, false, COALESCE(MAX("sort_order"), 0) + 1 FROM "roles"
ON CONFLICT ("name") DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, p.permission FROM "roles" r
CROSS JOIN (VALUES ('crm.view'), ('crm.edit'), ('customers.view'), ('openings.manage'), ('payadv.access'), ('audio.use'), ('approvals.use'), ('hr.use'), ('hr.manage'), ('approvals.hr_approve')) AS p(permission)
WHERE r.name = 'HR'
ON CONFLICT DO NOTHING;
