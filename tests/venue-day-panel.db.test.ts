/**
 * The Venues calendar's phone month grid and day panel (database): the month the calendar loads when asked, what a date holds
 * across the halls, and that people who may only look see the same bookings as the managers. The usual views stay as they were.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addVenueHoliday } from "@/db/venue-holiday-writer";
import { setVenueDays } from "@/db/venue-writer";
import { createWebsiteBooking } from "@/db/venue-booking-writer";
import { deleteHoliday } from "@/db/machine-writer";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { todayInIndia } from "@/lib/tickets";
import type { WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { dayItems, dayMarks } from "@/lib/venues/day-panel";
import { addDaysTo, monthGrid, weekOf } from "@/lib/venues/rules";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
const withRole = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions: [...r.permissions] }], { allDepartments: true, departments: [] });
  return { id: "00000000-0000-4000-8000-0000000000ac", authUserId: "t", sessionId: "t", name: "Test Venue", email: "v@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000ad", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants };
};
const venueManager = () => withRole("Venue manager");
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
afterAll(() => pool.end());

const TODAY = todayInIndia();
const D = (n: number) => addDaysTo(TODAY, n);
const NOW = new Date();
const web = (company: string, hallSlug: string, date: string): WebsiteBookingInput => ({
  hallSlug,
  eventStartDate: date,
  eventEndDate: date,
  paymentChoice: "later",
  ...(hallSlug === "auditorium" ? { tierHours: 4, startTime: "10:00" } : {}),
  company: { name: company, gstin: "", address: "", state: "", pincode: "" },
  contact: { name: "Home Tester", email: "home@test.example", phone: "9822000022" },
  event: { name: `${company} event`, description: "" },
});


describe.skipIf(skip)("Venues calendar: the month grid and the day panel (database)", () => {
  // One date with two bookings on the auditorium (by the hour) and one on a hall of the exhibition floor, a block on another hall, and one date of the month outside the week.
  // A Wednesday, so the two days after it (the dismantling day and the blocked day) are in the same week whatever day the test runs on.
  const wednesdayOnOrAfter = (d: string) => addDaysTo(d, (3 - new Date(`${d}T00:00:00Z`).getUTCDay() + 7) % 7);
  const DATE = wednesdayOnOrAfter(D(210));
  const week = weekOf(DATE);
  const grid = monthGrid(DATE);
  // A day of the month at least two days away from the week (an exhibition booking also holds the day before and the day after it), so it is on the grid but not in the week.
  const OUTSIDE = grid.days.find((d) => d.slice(0, 7) === DATE.slice(0, 7) && [-1, 0, 1].every((n) => !week.includes(addDaysTo(d, n))))!;
  let morning: Awaited<ReturnType<typeof createWebsiteBooking>>["booking"];
  let afternoon: Awaited<ReturnType<typeof createWebsiteBooking>>["booking"];
  let floor: Awaited<ReturnType<typeof createWebsiteBooking>>["booking"];
  let far: Awaited<ReturnType<typeof createWebsiteBooking>>["booking"];
  let holidayId: number;

  const at = (company: string, hallSlug: string, date: string, startTime?: string): WebsiteBookingInput => ({
    ...web(company, hallSlug, date),
    ...(hallSlug === "auditorium" ? { tierHours: 4, startTime: startTime ?? "10:00" } : {}),
  });

  beforeAll(async () => {
    await freshDemoData(db);
    current = venueManager();
    morning = (await createWebsiteBooking(db, at("Daypanel Morning Ltd", "auditorium", DATE, "08:00"), NOW)).booking;
    afternoon = (await createWebsiteBooking(db, at("Daypanel Afternoon Ltd", "auditorium", DATE, "14:00"), NOW)).booking;
    floor = (await createWebsiteBooking(db, at("Daypanel Floor Ltd", "exhibition-centre", DATE), NOW)).booking;
    far = (await createWebsiteBooking(db, at("Daypanel Far Ltd", "exhibition-centre", OUTSIDE), NOW)).booking;
  });
  afterAll(async () => {
    if (holidayId) await deleteHoliday(db, holidayId);
  });

  it("loads the month's whole weeks when asked, and the view keeps showing only its own week", async () => {
    const { getVenueTimeline } = await import("@/lib/venues-data");
    const t = await getVenueTimeline({ date: DATE, view: "week", grid: true });
    expect(t.days).toEqual(week);
    expect(t.grid?.days).toEqual(grid.days);
    expect(t.grid?.month).toBe(`${DATE.slice(0, 8)}01`);
    // Every hall has a cell for each date of the grid, so a dot can be drawn on any of them.
    const hall = t.halls[0];
    expect(grid.days.every((d) => t.cells[`${hall.id}|${d}`])).toBe(true);
    // A booking in the month but outside the week is loaded.
    const all = Object.values(t.bars).flat();
    expect(all.some((b) => b.id === far.id)).toBe(true);
  });

  it("without the grid nothing changes: the week only, no month, the bookings of the week only", async () => {
    const { getVenueTimeline } = await import("@/lib/venues-data");
    const t = await getVenueTimeline({ date: DATE, view: "week" });
    expect(t.grid).toBeNull();
    expect(t.days).toEqual(week);
    const hall = t.halls[0];
    expect(Object.keys(t.cells).filter((k) => k.startsWith(`${hall.id}|`)).sort()).toEqual(week.map((d) => `${hall.id}|${d}`).sort());
    expect(Object.values(t.bars).flat().some((b) => b.id === far.id)).toBe(false);
  });

  it("the date holds all three bookings, earliest first, each with its hall; a booking made for a hall of the floor is listed once", async () => {
    const { getVenueTimeline } = await import("@/lib/venues-data");
    const t = await getVenueTimeline({ date: DATE, view: "week", grid: true });
    const items = dayItems(t, DATE);
    expect(items.bookings.map((b) => b.id)).toEqual([floor.id, morning.id, afternoon.id]);
    expect(items.bookings.map((b) => b.hall)).toEqual(["Exhibition Centre", "Auditorium", "Auditorium"]);
    expect(items.bookings[1].when).toBe("8:00 am to 12:00 pm");
    expect(items.bookings[2].when).toBe("2:00 pm to 6:00 pm");
    expect(items.bookings.every((b) => b.status === "REQUESTED")).toBe(true);
    expect(new Set(items.bookings.map((b) => b.id)).size).toBe(items.bookings.length);
    // The date outside the week is on the grid too.
    expect(dayItems(t, OUTSIDE).bookings.map((b) => b.id)).toEqual([far.id]);
    const marks = dayMarks(t, grid.days);
    expect(marks[DATE].bookings).toBe(3);
    expect(marks[OUTSIDE].bookings).toBe(1);
  });

  it("a blocked date is listed with its reason, and the dot says blocked", async () => {
    const { getVenueTimeline } = await import("@/lib/venues-data");
    const t0 = await getVenueTimeline({ date: DATE, view: "week", grid: true });
    const board = t0.halls.find((h) => h.slug === "boardroom") ?? t0.halls.find((h) => h.slug !== "auditorium" && !h.slug.includes("exhibition"))!;
    // Two days on: the exhibition booking's dismantling day is the day after it, and is listed as a booking, not as a block.
    const blockedDay = addDaysTo(DATE, 2);
    await setVenueDays(db, { hallId: board.id, dates: [blockedDay], status: "BLOCKED", reason: "AC maintenance", pricePaise: null, tierPrices: null, priceNote: "" }, "Test Venue", TODAY);
    const t = await getVenueTimeline({ date: DATE, view: "week", grid: true });
    expect(dayItems(t, blockedDay).blocks).toEqual([{ hall: board.name, kind: "BLOCKED", reason: "AC maintenance" }]);
    expect(dayMarks(t, [blockedDay])[blockedDay]).toEqual({ bookings: 0, blocks: 1 });
    expect(dayItems(t, addDaysTo(DATE, 1)).bookings.map((b) => [b.id, b.part, b.when])).toEqual([[floor.id, "dismantling", "Dismantling day"]]);
  });

  it("a person who may only look sees the same bookings, and cannot book or change dates; a manager can book", async () => {
    const { getVenueTimeline } = await import("@/lib/venues-data");
    current = withRole("Viewer");
    try {
      const v = await getVenueTimeline({ date: DATE, view: "week", grid: true });
      expect([v.canBook, v.canEdit]).toEqual([false, false]);
      expect(dayItems(v, DATE).bookings.map((b) => b.id)).toEqual([floor.id, morning.id, afternoon.id]);
    } finally {
      current = venueManager();
    }
    const m = await getVenueTimeline({ date: DATE, view: "week", grid: true });
    expect([m.canBook, m.canEdit]).toEqual([true, true]);
  });

  it("holidays: the view lists those of its own dates, the grid those of the month", async () => {
    const { getVenueTimeline } = await import("@/lib/venues-data");
    const inWeek = week[0];
    const inMonthOnly = grid.days.find((d) => !week.includes(d) && d.slice(0, 7) === DATE.slice(0, 7))!;
    const a = await addVenueHoliday(db, { date: inWeek, name: "Daypanel week holiday", kind: "AUTO_CLUSTER" });
    const b = await addVenueHoliday(db, { date: inMonthOnly, name: "Daypanel month holiday", kind: "NATIONAL" });
    holidayId = a.id;
    try {
      const t = await getVenueTimeline({ date: DATE, view: "week", grid: true });
      expect(t.holidays.map((h) => h.name)).toEqual(["Daypanel week holiday"]);
      expect(t.grid?.holidays.map((h) => h.name).sort()).toEqual(["Daypanel month holiday", "Daypanel week holiday"]);
    } finally {
      await deleteHoliday(db, b.id);
    }
  });
});
