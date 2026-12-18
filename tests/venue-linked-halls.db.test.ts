/**
 * Exhibition Centre halls that share a floor: Hall A and Hall B are part of Hall A + B (the
 * "exhibition-centre" hall). Booking Hall A + B takes both; Hall A and Hall B can go to different
 * customers on the same day; a part's booking takes Hall A + B; a linked hall's hold can't be taken
 * over by paying in full; two bookings of linked halls at the same moment can't both get in.
 */
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { createWebsiteBooking, DatesTakenError } from "@/db/venue-booking-writer";
import { saveHall } from "@/db/venue-writer";
import { todayInIndia } from "@/lib/tickets";
import type { WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { publicAvailability } from "@/lib/venues/public";
import { publicRangeCheck } from "@/lib/venues/public-bookings";
import { setGateway } from "@/lib/venues/razorpay";
import { addDaysTo } from "@/lib/venues/rules";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
afterAll(() => pool.end());

const D = (n: number) => addDaysTo(todayInIndia(), n);
const NOW = new Date();
const hall = async (slug: string) => (await db.select().from(s.venueHalls).where(eq(s.venueHalls.slug, slug)))[0];
const web = (hallSlug: string, start: string, end: string, paymentChoice: "later" | "full" = "later", who = "Riya"): WebsiteBookingInput => ({
  hallSlug,
  eventStartDate: start,
  eventEndDate: end,
  paymentChoice,
  company: { name: `${who} Expo Pvt Ltd`, gstin: "", address: "", state: "", pincode: "" },
  contact: { name: who, email: `${who.toLowerCase()}@test.example`, phone: "9822000000" },
  event: { name: "Test expo", description: "" },
});
const statusOn = async (slug: string, from: string, to: string) => {
  const r = await publicAvailability(db, slug, from, to);
  if (!r.ok) throw new Error(r.error);
  return Object.fromEntries(r.days.map((d) => [d.date, d.status]));
};

describe.skipIf(skip)("Exhibition Centre halls sharing a floor (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
  });
  afterEach(() => setGateway(null));

  it("the starting halls: Hall A and Hall B, with the rate card, are part of Hall A + B, and pencil booking is on everywhere", async () => {
    const [ab, a, b] = await Promise.all([hall("exhibition-centre"), hall("exhibition-hall-a"), hall("exhibition-hall-b")]);
    expect([a.partOfHallId, b.partOfHallId, ab.partOfHallId]).toEqual([ab.id, ab.id, null]);
    expect([a.setupDayPricePaise, a.dayPricePaise, b.setupDayPricePaise, b.dayPricePaise, ab.setupDayPricePaise, ab.dayPricePaise]).toEqual([17000000, 40000000, 8000000, 20000000, 22000000, 50000000]);
    expect((await db.select().from(s.venueHalls)).every((h) => h.pencilAllowed)).toBe(true);
  });

  it("Hall A and Hall B go to different customers on the same day; then Hall A + B can't be booked", async () => {
    const a = await createWebsiteBooking(db, web("exhibition-hall-a", D(100), D(101), "later", "Asha"), NOW);
    const b = await createWebsiteBooking(db, web("exhibition-hall-b", D(100), D(101), "later", "Bina"), NOW);
    expect([a.booking.status, b.booking.status]).toEqual(["REQUESTED", "REQUESTED"]);
    // Hall A's set-up day (D99) to dismantling day (D102) is taken for Hall A + B too.
    await expect(createWebsiteBooking(db, web("exhibition-centre", D(110), D(110)), NOW)).resolves.toBeTruthy(); // other dates are fine
    const err = await createWebsiteBooking(db, web("exhibition-centre", D(102), D(103)), NOW).catch((e) => e);
    expect(err).toBeInstanceOf(DatesTakenError);
    expect((err as DatesTakenError).dates.map((d) => d.date)).toEqual([D(101), D(102)]);
    expect(await statusOn("exhibition-centre", D(99), D(102))).toEqual({ [D(99)]: "booked", [D(100)]: "booked", [D(101)]: "booked", [D(102)]: "booked" });
  });

  it("booking Hall A + B takes Hall A and Hall B; a part's dates show as booked and can't be taken over by paying in full", async () => {
    await createWebsiteBooking(db, web("exhibition-centre", D(120), D(120)), NOW);
    for (const slug of ["exhibition-hall-a", "exhibition-hall-b"]) {
      expect(await statusOn(slug, D(119), D(122))).toEqual({ [D(119)]: "booked", [D(120)]: "booked", [D(121)]: "booked", [D(122)]: "available" });
      const range = await publicRangeCheck(db, slug, D(120), D(120), null, NOW);
      expect(range.ok && range.state).toBe("unavailable"); // not "pencilled": a linked hall's hold isn't taken over
      await expect(createWebsiteBooking(db, web(slug, D(121), D(121), "full"), NOW)).rejects.toBeInstanceOf(DatesTakenError);
    }
    // The pencil on Hall A + B itself can still be taken over by paying in full for Hall A + B.
    const own = await publicRangeCheck(db, "exhibition-centre", D(120), D(120), null, NOW);
    expect(own.ok && own.state).toBe("pencilled");
  });

  it("two bookings of linked halls at the same moment: only one gets the dates", async () => {
    const tries = await Promise.allSettled([
      createWebsiteBooking(db, web("exhibition-hall-a", D(140), D(140), "later", "Asha"), NOW),
      createWebsiteBooking(db, web("exhibition-centre", D(140), D(140), "later", "Chetan"), NOW),
      createWebsiteBooking(db, web("exhibition-hall-b", D(140), D(140), "later", "Bina"), NOW),
    ]);
    const ok = tries.filter((t) => t.status === "fulfilled").map((t) => (t as PromiseFulfilledResult<Awaited<ReturnType<typeof createWebsiteBooking>>>).value.booking.companyName);
    // Either Hall A + B alone, or Hall A and Hall B together: never Hall A + B with a part.
    expect(ok.includes("Chetan Expo Pvt Ltd") ? ok : ok.sort()).toEqual(ok.includes("Chetan Expo Pvt Ltd") ? ["Chetan Expo Pvt Ltd"] : ["Asha Expo Pvt Ltd", "Bina Expo Pvt Ltd"]);
  });

  it("a hall can be part of only the biggest hall, one level deep", async () => {
    const [ab, a] = await Promise.all([hall("exhibition-centre"), hall("exhibition-hall-a")]);
    const input = (h: typeof ab, partOfHallId: string | null) => ({
      id: h.id, slug: h.slug, name: h.name, capacity: h.capacity, area: h.area ?? "", description: h.description ?? "", layouts: h.layouts, amenities: h.amenities,
      hallType: h.hallType as "exhibition", pricingMode: h.pricingMode as "day", dayPricePaise: h.dayPricePaise, setupDayPricePaise: h.setupDayPricePaise, hourlyTiers: h.hourlyTiers,
      openFrom: h.openFrom, openTo: h.openTo, gstPct: Number(h.gstPct), securityDepositPaise: h.securityDepositPaise, pencilAllowed: h.pencilAllowed, partOfHallId, showOnWebsite: h.showOnWebsite, isActive: h.isActive, rateNote: h.rateNote ?? "",
    });
    await expect(saveHall(db, input(ab, a.id))).rejects.toThrow(/part of another hall|part of this hall/);
    await expect(saveHall(db, input(a, a.id))).rejects.toThrow(/itself/);
    // Saving Hall A with its link keeps it.
    await saveHall(db, input(a, ab.id));
    expect((await hall("exhibition-hall-a")).partOfHallId).toBe(ab.id);
  });
});
