/**
 * Phase 4: Venues setup. Halls, the per-date controls (block, staff hold, date price), the
 * one-row-per-hall-per-date lock, and what the website reads (signed calls).
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { UserFacingError } from "@/db/quote-writer";
import * as s from "@/db/schema";
import { saveHall, setVenueDays } from "@/db/venue-writer";
import { handlePublicRequest, ok } from "@/lib/public-api/server";
import { signedHeaders } from "@/lib/public-api/signing";
import { todayInIndia } from "@/lib/tickets";
import { publicAvailability, publicHalls } from "@/lib/venues/public";
import { addDaysTo } from "@/lib/venues/rules";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
afterAll(() => pool.end());

const TODAY = todayInIndia();
const D = (n: number) => addDaysTo(TODAY, n);
const hallId = async (slug: string) => (await db.select().from(s.venueHalls).where(eq(s.venueHalls.slug, slug)))[0].id;
const dayRow = async (slug: string, date: string) => (await db.select().from(s.venueDays).where(and(eq(s.venueDays.hallId, await hallId(slug)), eq(s.venueDays.date, date))))[0];
const control = (id: string, dates: string[], over: Partial<Parameters<typeof setVenueDays>[1]> = {}) => ({ hallId: id, dates, status: "BLOCKED" as const, reason: "AC servicing", pricePaise: null, tierPrices: null, priceNote: "", ...over });

const KEY = { keyId: "website-test", secret: "y".repeat(48) };
let ipN = 0;
function signedGet(path: string) {
  const headers = signedHeaders(KEY.keyId, KEY.secret, { method: "GET", path, timestamp: Math.floor(Date.now() / 1000), visitorIp: `10.8.0.${++ipN}`, idempotencyKey: "", body: "" });
  return new Request(`http://erp.test${path}`, { method: "GET", headers });
}

describe.skipIf(skip)("Venues setup (database)", () => {
  beforeEach(async () => {
    await freshDemoData(db);
    await db.delete(s.venueDays);
  });

  it("starts with the website's halls (Hall A, Hall B and Hall A + B for the Exhibition Centre); the website's meeting rooms are shown and Open Space, which it has no page for, is hidden", async () => {
    const halls = await db.select().from(s.venueHalls);
    expect(halls.map((h) => h.slug).sort()).toEqual(["auditorium", "exhibition-centre", "exhibition-hall-a", "exhibition-hall-b", "meeting-room-1", "meeting-room-2", "open-space", "training-seminar-hall"]);
    expect((await publicHalls(db)).map((h) => h.slug)).toEqual(["exhibition-centre", "exhibition-hall-a", "exhibition-hall-b", "auditorium", "training-seminar-hall", "meeting-room-1", "meeting-room-2"]);
    const expo = halls.find((h) => h.slug === "exhibition-centre")!;
    expect([expo.dayPricePaise, expo.setupDayPricePaise, expo.pencilAllowed, expo.hallType]).toEqual([50000000, 22000000, true, "exhibition"]);
    expect(halls.find((h) => h.slug === "auditorium")!.hourlyTiers).toEqual([{ hours: 4, pricePaise: 1000000 }, { hours: 8, pricePaise: 1800000 }]);
  });

  it("hall form: an exhibition hall needs its set-up day rate; web address names are unique", async () => {
    const base = { id: null, slug: "hall-c", name: "Hall C", capacity: null, area: "", description: "", layouts: [], amenities: [], hallType: "exhibition" as const, pricingMode: "day" as const, dayPricePaise: 100000, setupDayPricePaise: null, hourlyTiers: [], openFrom: "08:00", openTo: "20:00", gstPct: 18, securityDepositPaise: 0, pencilAllowed: false, showOnWebsite: false, isActive: true, rateNote: "" };
    await expect(saveHall(db, base)).rejects.toThrow("Please enter the set-up day rate.");
    await expect(saveHall(db, { ...base, setupDayPricePaise: 50000, slug: "auditorium" })).rejects.toThrow('Another hall already uses the web address name "auditorium".');
    const r = await saveHall(db, { ...base, setupDayPricePaise: 50000 });
    expect(r.created).toBe(true);
    const changed = await saveHall(db, { ...base, id: r.id, setupDayPricePaise: 60000, showOnWebsite: true });
    expect(changed.summary).toBe("Changed hall Hall C: set-up day rate, shown on website on");
  });

  it("blocks and holds need a reason; past dates can't be changed; freeing a date removes its row", async () => {
    const aud = await hallId("auditorium");
    await expect(setVenueDays(db, control(aud, [D(3)], { reason: "" }), "Pooja", TODAY)).rejects.toThrow("Please give a reason for blocking.");
    await expect(setVenueDays(db, control(aud, [D(-1)]), "Pooja", TODAY)).rejects.toThrow("Dates in the past can't be changed.");
    const r = await setVenueDays(db, control(aud, [D(3), D(4), D(5)]), "Pooja", TODAY);
    expect(r.changed).toEqual([D(3), D(4), D(5)]);
    expect((await dayRow("auditorium", D(4))).status).toBe("BLOCKED");
    await setVenueDays(db, control(aud, [D(4)], { status: "OPEN", reason: "" }), "Pooja", TODAY);
    expect(await dayRow("auditorium", D(4))).toBeUndefined();
    expect((await dayRow("auditorium", D(5))).updatedBy).toBe("Pooja");
  });

  it("a date price: hourly halls keep only the tiers that differ; the website sees the date's prices", async () => {
    const aud = await hallId("auditorium");
    await setVenueDays(db, control(aud, [D(6)], { status: "OPEN", reason: "", tierPrices: [{ hours: 4, pricePaise: 1000000 }, { hours: 8, pricePaise: 2200000 }], priceNote: "Weekend rate" }), "Pooja", TODAY);
    expect((await dayRow("auditorium", D(6))).tierPrices).toEqual([{ hours: 8, pricePaise: 2200000 }]);
    const a = await publicAvailability(db, "auditorium", D(6), D(7));
    // An hourly hall's dates also list the times bookings take (the demo has one on D(7)); the prices are what this test is about.
    expect(a.ok && a.days.map(({ date, status, dayPricePaise, tiers }) => ({ date, status, dayPricePaise, tiers }))).toEqual([
      { date: D(6), status: "available", dayPricePaise: null, tiers: [{ hours: 4, pricePaise: 1000000 }, { hours: 8, pricePaise: 2200000 }] },
      { date: D(7), status: "available", dayPricePaise: null, tiers: [{ hours: 4, pricePaise: 1000000 }, { hours: 8, pricePaise: 1800000 }] },
    ]);
    const expo = await hallId("exhibition-centre");
    await setVenueDays(db, control(expo, [D(8)], { status: "STAFF_HOLD", reason: "ACDRI annual expo", pricePaise: 45000000 }), "Pooja", TODAY);
    const e = await publicAvailability(db, "exhibition-centre", D(8), D(8));
    // A staff hold is simply "blocked" to visitors.
    expect(e.ok && e.days[0]).toMatchObject({ status: "blocked", dayPricePaise: 45000000 });
  });

  it("never overwrites a date a booking holds, even one taken at the same moment", async () => {
    const expo = await hallId("exhibition-centre");
    await db.insert(s.venueDays).values({ hallId: expo, date: D(12), status: "PENCILLED", updatedBy: "Website" });
    const r = await setVenueDays(db, control(expo, [D(11), D(12), D(13)]), "Pooja", TODAY);
    expect(r.changed).toEqual([D(11), D(13)]);
    expect(r.skipped).toEqual([D(12)]);
    expect((await dayRow("exhibition-centre", D(12))).status).toBe("PENCILLED");
    // Freeing it doesn't remove the booking's row either.
    await setVenueDays(db, control(expo, [D(12)], { status: "OPEN", reason: "" }), "Pooja", TODAY);
    expect((await dayRow("exhibition-centre", D(12))).status).toBe("PENCILLED");
  });

  it("two people saving the same date at once: one row, never two", async () => {
    const tr = await hallId("training-seminar-hall");
    await Promise.all([
      setVenueDays(db, control(tr, [D(20)], { reason: "Painting" }), "Pooja", TODAY),
      setVenueDays(db, control(tr, [D(20)], { status: "STAFF_HOLD", reason: "Board meeting" }), "Kavita", TODAY),
    ]);
    const rows = await db.select().from(s.venueDays).where(and(eq(s.venueDays.hallId, tr), eq(s.venueDays.date, D(20))));
    expect(rows).toHaveLength(1);
  });

  it("the website API: halls and availability are signed reads; hidden halls and bad ranges get plain answers", async () => {
    await setVenueDays(db, control(await hallId("auditorium"), [D(2)]), "Pooja", TODAY);
    const call = (path: string, params: Record<string, string>, run: (url: URL) => Promise<ReturnType<typeof ok>>) =>
      handlePublicRequest(db, { endpoint: "GET /test", limit: "read" }, async ({ url }) => run(url), signedGet(path), params, new Date(), KEY);
    const halls = await call("/api/public/v1/halls", {}, async () => ok({ halls: await publicHalls(db) }));
    expect(halls.status).toBe(200);
    expect(((await halls.json()) as { halls: { slug: string }[] }).halls).toHaveLength(7);

    const avail = async (slug: string, q: string) => {
      const res = await call(`/api/public/v1/halls/${slug}/availability?${q}`, { slug }, async (url) => {
        const r = await publicAvailability(db, slug, url.searchParams.get("from"), url.searchParams.get("to"));
        return r.ok ? ok({ days: r.days }) : { status: r.status, body: { error: r.error } };
      });
      return { status: res.status, body: (await res.json()) as { days?: { date: string; status: string }[]; error?: string } };
    };
    const a = await avail("auditorium", `from=${D(1)}&to=${D(3)}`);
    expect(a.body.days?.map((d) => d.status)).toEqual(["available", "blocked", "available"]);
    expect(await avail("open-space", `from=${D(1)}&to=${D(3)}`)).toEqual({ status: 404, body: { error: "That hall isn't available for booking." } });
    expect((await avail("auditorium", `from=${D(3)}&to=${D(1)}`)).body.error).toBe("The end date is before the start date.");
    expect((await avail("auditorium", `from=${D(0)}&to=${D(500)}`)).body.error).toBe("Ask for at most 400 days at a time.");
    expect((await avail("auditorium", "from=2026-02-30&to=2026-03-02")).status).toBe(400);
  });

  it("errors from the writer are plain sentences for staff", async () => {
    await expect(setVenueDays(db, control("00000000-0000-4000-8000-000000000000", [D(1)]), "Pooja", TODAY)).rejects.toBeInstanceOf(UserFacingError);
  });
});
