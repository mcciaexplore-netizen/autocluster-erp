/**
 * The halls a new copy of the ERP starts with: the website's bookable venues (same slugs), with the
 * rates of its signed rate card (1 Dec 2026 – 31 Mar 2027). The website shows the first three;
 * Meeting Room 1, Meeting Room 2 and Open Space start hidden ("Show on website" off).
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
    showOnWebsite: false,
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
    showOnWebsite: false,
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

/** Adds the halls that aren't there yet (by slug). rateNote: e.g. "Sample rates" for the demo. */
export async function ensureVenueHalls(db: DB | Tx, rateNote: string | null = null) {
  await db
    .insert(venueHalls)
    .values(HALL_SEED.map((h) => ({ ...h, rateNote })))
    .onConflictDoNothing({ target: venueHalls.slug });
  return (await db.execute<{ n: number }>(sql`select count(*)::int as n from venue_halls`)).rows[0].n;
}
