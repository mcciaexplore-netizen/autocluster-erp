/**
 * Venues demo: the website's six halls (three shown on the website), and a few dates set by staff so
 * the calendar has something to show. Bookings come with Phase 5.
 */
import type { DB, Tx } from "../db/client";
import { venueDays, venueHalls } from "../db/schema";
import { todayInIndia } from "../lib/tickets";
import { ensureVenueHalls } from "../lib/venues/halls-seed";
import { addDaysTo, weekday } from "../lib/venues/rules";
import type { DemoCompany } from "./demo-company";

export async function loadVenueDemo(db: DB | Tx, company: DemoCompany, today = todayInIndia()) {
  await ensureVenueHalls(db, company === "acdri" ? "Rate card 1 Dec 2026 – 31 Mar 2027" : "Sample rates");
  const halls = new Map((await db.select({ id: venueHalls.id, slug: venueHalls.slug }).from(venueHalls)).map((h) => [h.slug, h.id]));
  const saturday = addDaysTo(today, ((6 - weekday(today) + 7) % 7) + 7);
  await db.insert(venueDays).values([
    { hallId: halls.get("auditorium")!, date: addDaysTo(today, 10), status: "BLOCKED", reason: "AC servicing", updatedBy: "Demo" },
    { hallId: halls.get("training-seminar-hall")!, date: addDaysTo(today, 4), status: "STAFF_HOLD", reason: "Internal CAD/CAM training", updatedBy: "Demo" },
    { hallId: halls.get("training-seminar-hall")!, date: addDaysTo(today, 5), status: "STAFF_HOLD", reason: "Internal CAD/CAM training", updatedBy: "Demo" },
    { hallId: halls.get("auditorium")!, date: saturday, status: "OPEN", tierPrices: [{ hours: 4, pricePaise: 1200000 }, { hours: 8, pricePaise: 2100000 }], priceNote: "Weekend rate", updatedBy: "Demo" },
  ]);
}
