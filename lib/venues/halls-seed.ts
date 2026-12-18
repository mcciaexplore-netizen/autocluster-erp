/**
 * The halls a new copy of the ERP starts with: the website's bookable venues (same slugs), with the
 * rates of its signed rate card (1 Dec 2026 – 31 Mar 2027). The website shows the Exhibition Centre
 * (Hall A + B, and Hall A and Hall B on their own, which are part of it and share its floor), the
 * Auditorium, the Training and Seminar Hall, and Meeting Room 1 and 2 (all with a Book Now button). Open Space has
 * no page on the website, so it starts hidden ("Show on website" off). Pencil booking (pay later, or part now) is on
 * for every hall.
 * Added only when missing; staff changes are never overwritten.
 */
import { sql } from "drizzle-orm";
import type { DB, Tx } from "@/db/client";
import { venueHalls, type VenueTier } from "@/db/schema";

const r = (rupees: number) => rupees * 100;
const tiers = (...t: [number, number][]): VenueTier[] => t.map(([hours, rupees]) => ({ hours, pricePaise: r(rupees) }));

export type HallSeed = Omit<typeof venueHalls.$inferInsert, "id" | "createdAt" | "updatedAt">;

export const HALL_SEED: HallSeed[] = [
  {
    slug: "exhibition-centre",
    name: "Exhibition Centre",
    capacity: null,
    area: "Hall A + B, about 3,000 sq m",
    description: "Exhibition halls for engineering, consumer and trade shows. Both halls air conditioned, visitor parking and a cafeteria on site.",
    layouts: ["Exhibition stalls", "Open floor"],
    amenities: ["Air conditioning", "Parking", "Cafeteria"],
    hallType: "exhibition",
    pricingMode: "day",
    dayPricePaise: r(500000),
    setupDayPricePaise: r(220000),
    pencilAllowed: true,
    showOnWebsite: true,
    sortOrder: 1,
  },
  {
    slug: "exhibition-hall-a",
    name: "Exhibition Centre, Hall A",
    capacity: null,
    area: "Hall A, about 2,000 sq m",
    description: "Hall A of the Exhibition Centre on its own. Air conditioned, visitor parking and a cafeteria on site.",
    layouts: ["Exhibition stalls", "Open floor"],
    amenities: ["Air conditioning", "Parking", "Cafeteria"],
    hallType: "exhibition",
    pricingMode: "day",
    dayPricePaise: r(400000),
    setupDayPricePaise: r(170000),
    pencilAllowed: true,
    showOnWebsite: true,
    sortOrder: 1,
  },
  {
    slug: "exhibition-hall-b",
    name: "Exhibition Centre, Hall B",
    capacity: null,
    area: "Hall B, about 1,000 sq m",
    description: "Hall B of the Exhibition Centre on its own. Air conditioned, visitor parking and a cafeteria on site.",
    layouts: ["Exhibition stalls", "Open floor"],
    amenities: ["Air conditioning", "Parking", "Cafeteria"],
    hallType: "exhibition",
    pricingMode: "day",
    dayPricePaise: r(200000),
    setupDayPricePaise: r(80000),
    pencilAllowed: true,
    showOnWebsite: true,
    sortOrder: 1,
  },
  {
    slug: "auditorium",
    name: "Auditorium",
    capacity: 175,
    area: "Stage 10.67 m × 5.06 m",
    description: "Seated, air-conditioned auditorium with stage and VIP room.",
    layouts: ["Theatre"],
    amenities: ["Air conditioning", "Podium", "Mic and PA system", "VIP room", "Power backup"],
    pricingMode: "hourly",
    hourlyTiers: tiers([4, 10000], [8, 18000]),
    showOnWebsite: true,
    sortOrder: 2,
  },
  {
    slug: "training-seminar-hall",
    name: "Training and Seminar Hall",
    capacity: 50,
    description: "Seminar room for training and talks, theatre seating.",
    layouts: ["Theatre", "Classroom"],
    amenities: ["Air conditioning", "Podium", "Mic", "Projector"],
    pricingMode: "hourly",
    hourlyTiers: tiers([2, 2600], [4, 4700], [8, 8600]),
    showOnWebsite: true,
    sortOrder: 3,
  },
  {
    slug: "meeting-room-1",
    name: "Meeting Room 1",
    capacity: 10,
    amenities: ["Air conditioning", "Screen", "Whiteboard"],
    layouts: ["Boardroom"],
    pricingMode: "hourly",
    hourlyTiers: tiers([2, 2800], [4, 3500], [8, 5400]),
    sortOrder: 4,
  },
  {
    slug: "meeting-room-2",
    name: "Meeting Room 2",
    capacity: 10,
    amenities: ["Air conditioning", "Whiteboard"],
    layouts: ["Boardroom"],
    pricingMode: "hourly",
    hourlyTiers: tiers([2, 2600], [4, 3300], [8, 5200]),
    sortOrder: 5,
  },
  {
    slug: "open-space",
    name: "Open Space",
    capacity: null,
    area: "About 1,000 sq m",
    layouts: ["Open floor"],
    amenities: [],
    pricingMode: "day",
    dayPricePaise: r(45000),
    showOnWebsite: false,
    sortOrder: 6,
  },
];

/** Halls that are part of a bigger one (they share its floor): part slug -> bigger hall's slug. */
export const HALL_PARTS: Record<string, string> = { "exhibition-hall-a": "exhibition-centre", "exhibition-hall-b": "exhibition-centre" };

/** Adds the halls that aren't there yet (by slug), and links a newly added part to its bigger hall. rateNote: e.g. "Sample rates" for the demo. */
export async function ensureVenueHalls(db: DB | Tx, rateNote: string | null = null) {
  const added = await db
    .insert(venueHalls)
    .values(HALL_SEED.map((h) => ({ ...h, rateNote })))
    .onConflictDoNothing({ target: venueHalls.slug })
    .returning({ slug: venueHalls.slug });
  for (const { slug } of added) {
    const big = HALL_PARTS[slug];
    if (big) await db.execute(sql`update venue_halls set part_of_hall_id = (select id from venue_halls where slug = ${big}) where slug = ${slug} and part_of_hall_id is null`);
  }
  return (await db.execute<{ n: number }>(sql`select count(*)::int as n from venue_halls`)).rows[0].n;
}
