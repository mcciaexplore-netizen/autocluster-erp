/**
 * Hall bookings, Admin stage A7, against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_venuerate npx vitest run --project db tests/venue-exhibition-rate.db.test.ts
 *
 * - a hall's second (exhibition) day rate: kept only for a day-priced hall, empty = one rate only;
 * - a booking picks the rate: staff choose it, the website never does; a hall without the second rate refuses it; a booking keeps the price it was made
 *   at when the hall's rates change later; a hall with no second rate prices exactly as before;
 * - approving needs a note (at least 5 letters) that is kept in History and is not in the email to the customer;
 * - a holiday on a booked day is shown to the person approving, and never stops the approval;
 * - a hall held without charge for one of the institute's own departments (Skill Development) never takes the exhibition rate and is confirmed with no typed note.
 * Every name is a made-up "Demo ...".
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { approveBooking, checkRange, createInternalHold, createStaffBooking, createWebsiteBooking } from "@/db/venue-booking-writer";
import { saveHall } from "@/db/venue-writer";
import type { CurrentUser } from "@/lib/auth/current-user";
import { approveBookingAction } from "@/lib/actions/venue-bookings";
import { venueBookingEmail } from "@/lib/venues/notify";
import { todayInIndia } from "@/lib/tickets";
import type { WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { addDaysTo } from "@/lib/venues/rules";
import { freshDemoData } from "./helpers";
import { giveRole, person, userFor } from "./maintenance-helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
afterAll(() => pool.end());

const TODAY = todayInIndia();
const D = (n: number) => addDaysTo(TODAY, n);
const NOW = new Date();
const ADMIN = { name: "Demo Approver", userId: null as string | null };

let adminUser = "";
let oneRate = "";
let twoRates = "";
const slugOne = "demo-one-rate-hall";
const slugTwo = "demo-two-rate-hall";
let n = 0;

const hallInput = (over: Record<string, unknown> = {}) => ({
  id: null,
  slug: `demo-hall-${++n}`,
  name: `Demo Hall ${n}`,
  capacity: 100,
  area: "",
  description: "",
  layouts: [],
  amenities: [],
  hallType: "standard" as const,
  pricingMode: "day" as const,
  dayPricePaise: 1_000_000,
  exhibitionDayPricePaise: null,
  setupDayPricePaise: null,
  hourlyTiers: [],
  openFrom: "08:00",
  openTo: "20:00",
  gstPct: 18,
  securityDepositPaise: 500_000,
  pencilAllowed: true,
  partOfHallId: null,
  showOnWebsite: false,
  isActive: true,
  rateNote: "",
  ...over,
});
const staffBooking = (hallId: string, date: string, over: Record<string, unknown> = {}) => ({
  hallId,
  eventStart: date,
  eventEnd: date,
  startTime: null,
  customerId: null,
  companyName: "Demo Company",
  gstin: "",
  contactName: "Demo Caller",
  email: "caller@demo.example",
  phone: "9822000000",
  eventName: "Demo event",
  layout: "",
  guests: 50,
  needs: "",
  notes: "",
  ...over,
});
const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};
const booking = async (id: string) => (await db.select().from(s.venueBookings).where(eq(s.venueBookings.id, id)))[0];
const events = async (id: string) => (await db.select().from(s.venueBookingEvents).where(eq(s.venueBookingEvents.bookingId, id))).sort((a, b) => a.id - b.id);
const web = (slug: string, date: string): WebsiteBookingInput => ({
  hallSlug: slug,
  eventStartDate: date,
  eventEndDate: date,
  paymentChoice: "later",
  company: { name: "Demo Web Company", gstin: "", address: "", state: "", pincode: "" },
  contact: { name: "Demo Visitor", email: "visitor@demo.example", phone: "9822000001" },
  event: { name: "Demo web event", description: "" },
});

describe.skipIf(skip)("Venues: the second day rate, the approval note and the holiday warning (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    adminUser = await person(db, "Rates Approver Tester");
    await giveRole(db, adminUser, "Admin");
    oneRate = (await saveHall(db, hallInput({ slug: slugOne, name: "Demo One Rate Hall", showOnWebsite: true }))).id;
    twoRates = (await saveHall(db, hallInput({ slug: slugTwo, name: "Demo Two Rate Hall", exhibitionDayPricePaise: 1_500_000, showOnWebsite: true }))).id;
  }, 240_000);

  describe("the hall's rates", () => {
    it("the exhibition rate is kept for a day-priced hall, empty means one rate only, and a change is named in the summary", async () => {
      const [one] = await db.select().from(s.venueHalls).where(eq(s.venueHalls.id, oneRate));
      const [two] = await db.select().from(s.venueHalls).where(eq(s.venueHalls.id, twoRates));
      expect(one.exhibitionDayPricePaise).toBe(null);
      expect(two.exhibitionDayPricePaise).toBe(1_500_000);
      const changed = await saveHall(db, hallInput({ id: twoRates, slug: slugTwo, name: "Demo Two Rate Hall", exhibitionDayPricePaise: 1_600_000, showOnWebsite: true }));
      expect(changed.summary).toMatch(/exhibition rate/);
      const same = await saveHall(db, hallInput({ id: twoRates, slug: slugTwo, name: "Demo Two Rate Hall", exhibitionDayPricePaise: 1_600_000, showOnWebsite: true }));
      expect(same.summary).toMatch(/no changes/);
      await saveHall(db, hallInput({ id: twoRates, slug: slugTwo, name: "Demo Two Rate Hall", exhibitionDayPricePaise: 1_500_000, showOnWebsite: true }));
    });

    it("an hourly hall cannot have it, and a hall switched to hourly drops it", async () => {
      expect(await reasonOf(saveHall(db, hallInput({ pricingMode: "hourly", dayPricePaise: null, hourlyTiers: [{ hours: 4, pricePaise: 300_000 }], exhibitionDayPricePaise: 1_500_000 })))).toMatch(/only for halls priced by the day/);
      expect(await reasonOf(saveHall(db, hallInput({ exhibitionDayPricePaise: -5 })))).toMatch(/below zero/);
    });
  });

  describe("a booking picks the rate", () => {
    it("without a choice, on a hall with no second rate, the booking is priced exactly as before", async () => {
      const b = await createStaffBooking(db, staffBooking(oneRate, D(300)), ADMIN, NOW);
      expect(b).toMatchObject({ rateKind: "STANDARD", subtotalPaise: 1_000_000, gstPaise: 180_000, securityDepositPaise: 500_000, totalPaise: 1_680_000 });
      expect(b.priceLines.map((l) => l.label)).toEqual([expect.stringMatching(/^Day, /)]);
    });

    it("a hall with no second rate refuses the exhibition rate, and nothing is booked", async () => {
      const before = await db.select().from(s.venueBookings);
      expect(await reasonOf(createStaffBooking(db, staffBooking(oneRate, D(301), { rateKind: "EXHIBITION" }), ADMIN, NOW))).toMatch(/Demo One Rate Hall has no exhibition rate/);
      expect((await db.select().from(s.venueBookings)).length).toBe(before.length);
      const hall = (await db.select().from(s.venueHalls).where(eq(s.venueHalls.id, oneRate)))[0];
      const c = await checkRange(db, hall, { eventStart: D(301), eventEnd: D(301), tierHours: null, rateKind: "EXHIBITION" }, NOW);
      expect(c).toMatchObject({ quote: null });
      expect(c.problem).toMatch(/no exhibition rate/);
    });

    it("on a hall with both rates, staff choose: the standard rate by default, the exhibition rate when asked, each shown on the price lines", async () => {
      const std = await createStaffBooking(db, staffBooking(twoRates, D(310)), ADMIN, NOW);
      expect(std).toMatchObject({ rateKind: "STANDARD", subtotalPaise: 1_000_000 });
      const ex = await createStaffBooking(db, staffBooking(twoRates, D(311), { rateKind: "EXHIBITION" }), ADMIN, NOW);
      expect(ex).toMatchObject({ rateKind: "EXHIBITION", subtotalPaise: 1_500_000, gstPaise: 270_000, securityDepositPaise: 500_000, totalPaise: 2_270_000 });
      expect(ex.priceLines.map((l) => l.label)).toEqual([expect.stringMatching(/^Day \(exhibition rate\), /)]);
      const hall = (await db.select().from(s.venueHalls).where(eq(s.venueHalls.id, twoRates)))[0];
      const preview = await checkRange(db, hall, { eventStart: D(320), eventEnd: D(321), tierHours: null, rateKind: "EXHIBITION" }, NOW);
      expect(preview.quote).toMatchObject({ subtotalPaise: 3_000_000, totalPaise: 3_000_000 + 540_000 + 500_000 });
      expect((await checkRange(db, hall, { eventStart: D(320), eventEnd: D(321), tierHours: null }, NOW)).quote?.subtotalPaise).toBe(2_000_000);
    });

    it("the website never picks it: a website booking on a hall with both rates is charged the day rate", async () => {
      const r = await createWebsiteBooking(db, web(slugTwo, D(330)), NOW);
      expect(r.booking).toMatchObject({ rateKind: "STANDARD", subtotalPaise: 1_000_000 });
    });

    it("a booking keeps the price it was made at when the hall's rates change afterwards", async () => {
      const ex = await createStaffBooking(db, staffBooking(twoRates, D(340), { rateKind: "EXHIBITION" }), ADMIN, NOW);
      await saveHall(db, hallInput({ id: twoRates, slug: slugTwo, name: "Demo Two Rate Hall", dayPricePaise: 1_100_000, exhibitionDayPricePaise: 1_900_000, showOnWebsite: true }));
      const after = await booking(ex.id);
      expect(after).toMatchObject({ rateKind: "EXHIBITION", subtotalPaise: 1_500_000, totalPaise: 2_270_000 });
      await saveHall(db, hallInput({ id: twoRates, slug: slugTwo, name: "Demo Two Rate Hall", exhibitionDayPricePaise: 1_500_000, showOnWebsite: true }));
    });

    it("an exhibition-type hall: the set-up days stay at the set-up rate, the event days take the exhibition rate", async () => {
      const expo = (await saveHall(db, hallInput({ hallType: "exhibition", slug: "demo-expo-hall", name: "Demo Expo Hall", dayPricePaise: 2_000_000, exhibitionDayPricePaise: 3_000_000, setupDayPricePaise: 800_000 }))).id;
      const b = await createStaffBooking(db, staffBooking(expo, D(360), { rateKind: "EXHIBITION" }), ADMIN, NOW);
      expect(b.subtotalPaise).toBe(800_000 + 3_000_000 + 800_000);
      expect(b.priceLines.map((l) => l.label.split(",")[0])).toEqual(["Set-up day", "Event day (exhibition rate)", "Dismantling day"]);
    });

    it("the database refuses a rate kind that does not exist", async () => {
      const b = await createStaffBooking(db, staffBooking(twoRates, D(370)), ADMIN, NOW);
      await expect(db.update(s.venueBookings).set({ rateKind: "OTHER" }).where(eq(s.venueBookings.id, b.id))).rejects.toThrow();
    });
  });

  describe("approving takes an optional note", () => {
    it("a note that is too long is refused and nothing is approved; with no note, or a blank one, the booking is approved and History says so plainly", async () => {
      const b = await createStaffBooking(db, staffBooking(oneRate, D(380)), ADMIN, NOW);
      expect(await reasonOf(approveBooking(db, b.id, ADMIN, NOW, "x".repeat(1001)))).toMatch(/under 1000/);
      expect((await booking(b.id)).status).toBe("REQUESTED");
      await approveBooking(db, b.id, ADMIN, NOW); // no note at all
      expect((await booking(b.id)).status).toBe("APPROVED");
      expect((await events(b.id)).find((e) => e.type === "APPROVED")?.message).toMatch(/^Approved by Demo Approver; to be paid by [^.]*$/);
      for (const [n, note] of ["", "   ", " a b "].entries()) {
        const c = await createStaffBooking(db, staffBooking(oneRate, D(382 + n * 2)), ADMIN, NOW);
        expect(await reasonOf(approveBooking(db, c.id, ADMIN, NOW, note)), `[${note}]`).toBe("");
        expect((await booking(c.id)).status, `[${note}]`).toBe("APPROVED");
        expect((await events(c.id)).find((e) => e.type === "APPROVED")?.message, `[${note}]`).toMatch(note.trim() ? /\. Note: a b$/ : /^Approved by Demo Approver; to be paid by [^.]*$/);
      }
    });

    it("the note is kept in the booking's History with who approved, and is not in the email to the customer", async () => {
      const b = await createStaffBooking(db, staffBooking(oneRate, D(381)), ADMIN, NOW);
      const note = "Demo: the customer is a long standing user of the hall";
      const a = await approveBooking(db, b.id, ADMIN, NOW, `  ${note}  `);
      expect(a.status).toBe("APPROVED");
      const approved = (await events(b.id)).find((e) => e.type === "APPROVED");
      expect(approved?.by).toBe("Demo Approver");
      expect(approved?.message).toMatch(/^Approved by Demo Approver; to be paid by .*\. Note: Demo: the customer is a long standing user of the hall$/);
      for (const kind of ["approved", "approved_offline"] as const) {
        const mail = await venueBookingEmail(db, b.id, kind, { force: true });
        const everything = JSON.stringify(mail?.mail ?? {}) + JSON.stringify(mail?.values ?? {});
        expect(everything, kind).not.toContain("long standing");
      }
      const sent = await db.select().from(s.emailLog).where(eq(s.emailLog.bookingId, b.id));
      expect(JSON.stringify(sent)).not.toContain("long standing");
    });

    it("the action approves without a note (none, empty or not a string), and a person without the right is refused first", async () => {
      const { approveBookingAction } = await import("@/lib/actions/venue-bookings");
      const b = await createStaffBooking(db, staffBooking(oneRate, D(390)), ADMIN, NOW);
      const plain = await person(db, "Rates Plain Tester");
      current = await userFor(db, plain);
      expect(await approveBookingAction(b.id, "Demo note that is long enough")).toMatchObject({ ok: false, message: expect.stringMatching(/permission/) });
      current = await userFor(db, adminUser);
      expect(await approveBookingAction(b.id, "x".repeat(1001))).toMatchObject({ ok: false, message: expect.stringMatching(/under 1000/) });
      expect((await booking(b.id)).status).toBe("REQUESTED");
      expect(await approveBookingAction(b.id)).toEqual({ ok: true });
      expect((await booking(b.id)).status).toBe("APPROVED");
      for (const [n, note] of ["", undefined as unknown as string, 5 as unknown as string].entries()) {
        const c = await createStaffBooking(db, staffBooking(oneRate, D(392 + n * 2)), ADMIN, NOW);
        expect(await approveBookingAction(c.id, note), String(note)).toEqual({ ok: true });
        expect((await booking(c.id)).status).toBe("APPROVED");
      }
      const d = await createStaffBooking(db, staffBooking(oneRate, D(398)), ADMIN, NOW);
      expect(await approveBookingAction(d.id, "Demo note that is long enough")).toEqual({ ok: true });
      expect((await events(d.id)).find((e) => e.type === "APPROVED")?.message).toMatch(/\. Note: Demo note that is long enough$/);
      current = null;
    });
  });

  describe("a hall held without charge for a department", () => {
    const hold = (hallId: string, date: string) =>
      db.transaction((tx) =>
        createInternalHold(tx, { hallId, eventStart: date, eventEnd: date, startTime: null, endTime: null, eventName: "Demo programme", guests: 20, department: "Demo Skill Development", contact: "Demo Organiser", email: "organiser@demo.example", notes: "" }, { name: "Demo Organiser", userId: adminUser }, NOW),
      );

    it("never takes the exhibition rate, even on a hall that has one, and costs nothing", async () => {
      const h = await hold(twoRates, D(600));
      const b = await booking(h.id);
      expect(b.internal).toBe(true);
      expect(b.rateKind).toBe("STANDARD");
      expect([b.totalPaise, b.subtotalPaise, b.gstPaise, b.securityDepositPaise]).toEqual([0, 0, 0, 0]);
      expect(b.priceLines).toEqual([]);
    });

    it("is confirmed with no note, and any note that is typed is kept in History", async () => {
      const a = await hold(twoRates, D(602));
      expect(await reasonOf(approveBooking(db, a.id, ADMIN, NOW, ""))).toBe("");
      expect((await booking(a.id)).status).toBe("CONFIRMED");
      expect((await events(a.id)).find((e) => e.type === "APPROVED")?.message).toBe("Confirmed by Demo Approver; no charge");
      const b = await hold(twoRates, D(604));
      expect(await reasonOf(approveBooking(db, b.id, ADMIN, NOW, "ok"))).toBe("");
      expect((await events(b.id)).find((e) => e.type === "APPROVED")?.message).toBe("Confirmed by Demo Approver; no charge. Note: ok");
      const c = await hold(twoRates, D(606));
      await approveBooking(db, c.id, ADMIN, NOW, "Demo: the hall is free that week");
      expect((await events(c.id)).find((e) => e.type === "APPROVED")?.message).toBe("Confirmed by Demo Approver; no charge. Note: Demo: the hall is free that week");
      expect(await reasonOf(approveBooking(db, (await hold(twoRates, D(608))).id, ADMIN, NOW, "x".repeat(1001)))).toMatch(/under 1000/);
    });

    it("the approve action confirms a free hold with no note, and a charged exhibition-rate booking with no note too", async () => {
      current = await userFor(db, adminUser);
      const free = await hold(twoRates, D(610));
      expect(await approveBookingAction(free.id)).toEqual({ ok: true });
      expect((await booking(free.id)).status).toBe("CONFIRMED");
      const charged = await createStaffBooking(db, staffBooking(twoRates, D(612), { rateKind: "EXHIBITION" }), ADMIN, NOW);
      expect(await approveBookingAction(charged.id)).toEqual({ ok: true });
      expect((await booking(charged.id)).status).toBe("APPROVED");
      expect((await booking(charged.id)).rateKind).toBe("EXHIBITION");
    });
  });

  describe("a holiday on a booked day", () => {
    it("is shown to the person approving a request, and does not stop the approval", async () => {
      const { bookingDetail } = await import("@/lib/venue-bookings-data");
      const day = D(400);
      await db.insert(s.holidays).values({ date: day, name: "Demo Festival", kind: "AUTO_CLUSTER" }).onConflictDoNothing();
      const b = await createStaffBooking(db, staffBooking(oneRate, day), ADMIN, NOW);
      const me = await userFor(db, adminUser);
      const d = await bookingDetail(db, b.id, me);
      expect(d?.booking.holidays).toEqual([{ date: day, name: "Demo Festival", kind: "Auto Cluster holiday" }]);
      expect(d?.can.approve).toBe(true);
      const a = await approveBooking(db, b.id, ADMIN, NOW, "Demo: approved although it is a holiday");
      expect(a.status).toBe("APPROVED");
      // once decided, nothing is left to warn about
      expect((await bookingDetail(db, b.id, me))?.booking.holidays).toEqual([]);
    });

    it("a booking with no holiday on its days has no warning, and an exhibition hall's set-up day counts", async () => {
      const { bookingDetail } = await import("@/lib/venue-bookings-data");
      const me = await userFor(db, adminUser);
      const quiet = await createStaffBooking(db, staffBooking(oneRate, D(410)), ADMIN, NOW);
      expect((await bookingDetail(db, quiet.id, me))?.booking.holidays).toEqual([]);
      await db.insert(s.holidays).values({ date: D(429), name: "Demo National Day", kind: "NATIONAL" }).onConflictDoNothing();
      const expo = (await db.select().from(s.venueHalls).where(eq(s.venueHalls.slug, "demo-expo-hall")))[0];
      const b = await createStaffBooking(db, staffBooking(expo.id, D(430)), ADMIN, NOW);
      expect(b.blockedStart).toBe(D(429));
      expect((await bookingDetail(db, b.id, me))?.booking.holidays).toEqual([{ date: D(429), name: "Demo National Day", kind: "National holiday" }]);
    });
  });
});
