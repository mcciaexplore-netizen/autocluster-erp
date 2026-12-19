/**
 * The Venues home page: the filters over the booking records (registration tab, payment status, event dates,
 * booking dates, search by registration number or company, hall), the hall-wise timeline with its holidays,
 * and the Holidays tab's writes (add with a type, change the type, remove).
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { addVenueHoliday, setHolidayKind } from "@/db/venue-holiday-writer";
import { approveBooking, createWebsiteBooking } from "@/db/venue-booking-writer";
import { recordOfflinePayment } from "@/db/venue-payment-writer";
import { deleteHoliday } from "@/db/machine-writer";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { todayInIndia } from "@/lib/tickets";
import type { WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { addDaysTo } from "@/lib/venues/rules";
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
const ADMIN = { name: "Asha Admin", userId: null };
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

describe.skipIf(skip)("Venues home: filters, timeline and holidays (database)", () => {
  let unpaid: typeof s.venueBookings.$inferSelect;
  let part: typeof s.venueBookings.$inferSelect;
  let full: typeof s.venueBookings.$inferSelect;
  let refund: typeof s.venueBookings.$inferSelect;

  beforeAll(async () => {
    await freshDemoData(db);
    current = venueManager();
    // Four bookings whose company names all start "Zeta", so the search can pick out just these.
    unpaid = (await createWebsiteBooking(db, web("Zeta Unpaid Ltd", "exhibition-centre", D(200)), NOW)).booking;
    part = (await createWebsiteBooking(db, web("Zeta Part Ltd", "exhibition-centre", D(210)), NOW)).booking;
    full = (await createWebsiteBooking(db, web("Zeta Full Ltd", "auditorium", D(220)), NOW)).booking;
    refund = (await createWebsiteBooking(db, web("Zeta Refund Ltd", "auditorium", D(230)), NOW)).booking;
    // Pay later is a request: an Admin approves these three before their payments are recorded.
    for (const b of [part, full, refund]) await approveBooking(db, b.id, ADMIN, NOW);
    await recordOfflinePayment(db, part.id, { amountPaise: Math.round(part.totalPaise / 4), method: "CASH", reference: "", paidOn: TODAY, note: "" }, ADMIN, NOW);
    await recordOfflinePayment(db, full.id, { amountPaise: full.totalPaise, method: "BANK", reference: "UTR 5551234", paidOn: TODAY, note: "" }, ADMIN, NOW);
    await recordOfflinePayment(db, refund.id, { amountPaise: Math.round(refund.totalPaise / 2), method: "CASH", reference: "", paidOn: TODAY, note: "" }, ADMIN, NOW);
    await db.insert(s.venueRefunds).values({ bookingId: refund.id, amountPaise: 1000, reason: "CANCELLED", method: "OFFLINE", status: "PENDING", createdBy: "Asha Admin" });
  }, 240_000);

  const list = async (f: Parameters<typeof import("@/lib/venue-bookings-data").getVenueBookings>[0]) => {
    const { getVenueBookings } = await import("@/lib/venue-bookings-data");
    return (await getVenueBookings({ q: "Zeta", ...f })).bookings;
  };
  const nos = (rows: { companyName: string }[]) => rows.map((r) => r.companyName).sort();

  it("search finds a booking by its registration number or its company, and ignores % and _ as wildcards", async () => {
    expect(nos(await list({}))).toEqual(["Zeta Full Ltd", "Zeta Part Ltd", "Zeta Refund Ltd", "Zeta Unpaid Ltd"]);
    expect(nos(await list({ q: unpaid.bookingNo }))).toEqual(["Zeta Unpaid Ltd"]);
    expect(nos(await list({ q: "zeta part" }))).toEqual(["Zeta Part Ltd"]);
    expect(await list({ q: "Zeta%" })).toHaveLength(0);
    expect(await list({ q: "Z_ta" })).toHaveLength(0);
  });

  it("payment status: each filter lists the rows whose badge says so, and an open refund takes a booking out of the other three", async () => {
    expect(nos(await list({ pay: "unpaid" }))).toEqual(["Zeta Unpaid Ltd"]);
    expect(nos(await list({ pay: "part" }))).toEqual(["Zeta Part Ltd"]);
    expect(nos(await list({ pay: "paid" }))).toEqual(["Zeta Full Ltd"]);
    expect(nos(await list({ pay: "refund" }))).toEqual(["Zeta Refund Ltd"]);
    const all = await list({});
    expect(Object.fromEntries(all.map((r) => [r.companyName, r.payStatus]))).toEqual({ "Zeta Unpaid Ltd": "unpaid", "Zeta Part Ltd": "part", "Zeta Full Ltd": "paid", "Zeta Refund Ltd": "refund" });
    // A refund done (not still to pay back) no longer counts.
    await db.update(s.venueRefunds).set({ status: "DONE" }).where(eq(s.venueRefunds.bookingId, refund.id));
    expect(await list({ pay: "refund" })).toHaveLength(0);
    expect(nos(await list({ pay: "part" }))).toEqual(["Zeta Part Ltd", "Zeta Refund Ltd"]);
    await db.update(s.venueRefunds).set({ status: "PENDING" }).where(eq(s.venueRefunds.bookingId, refund.id));
  });

  it("the Registration tab keeps the bookings with an advance or full payment in; Hall bookings keeps all", async () => {
    const reg = await list({ tab: "registration" });
    expect(reg.every((r) => ["ADVANCE_PAID", "CONFIRMED", "COMPLETED"].includes(r.status))).toBe(true);
    expect(reg.some((r) => r.companyName === "Zeta Unpaid Ltd")).toBe(false);
    expect(reg.some((r) => r.companyName === "Zeta Full Ltd")).toBe(true);
    expect((await list({ tab: "bookings" })).length).toBe(4);
  });

  it("event dates match any booking whose event overlaps the range; the hall chooses by its web address name", async () => {
    expect(nos(await list({ from: D(205), to: D(225) }))).toEqual(["Zeta Full Ltd", "Zeta Part Ltd"]);
    expect(nos(await list({ from: D(210) }))).toEqual(["Zeta Full Ltd", "Zeta Part Ltd", "Zeta Refund Ltd"]);
    expect(nos(await list({ to: D(200) }))).toEqual(["Zeta Unpaid Ltd"]);
    expect(nos(await list({ hall: "auditorium" }))).toEqual(["Zeta Full Ltd", "Zeta Refund Ltd"]);
  });

  it("booking dates are India days, both ends included", async () => {
    expect(await list({ bkFrom: TODAY, bkTo: TODAY })).toHaveLength(4);
    expect(await list({ bkFrom: D(1) })).toHaveLength(0);
    expect(await list({ bkTo: D(-1) })).toHaveLength(0);
    // Several filters together narrow, they do not widen.
    expect(nos(await list({ pay: "paid", hall: "auditorium", bkFrom: TODAY, tab: "registration" }))).toEqual(["Zeta Full Ltd"]);
  });

  it("the calendar draws each booking on its hall's row (and on halls sharing its floor) with its payment status", async () => {
    const { getVenueTimeline } = await import("@/lib/venues-data");
    const t = await getVenueTimeline({ view: "month", date: D(200) });
    expect(t.days.length).toBeGreaterThanOrEqual(28);
    const ex = t.halls.find((h) => h.slug === "exhibition-centre")!;
    // The hall boxes need each hall's opening hours and the moment the page was made.
    expect([ex.openFrom, ex.openTo]).toEqual(["08:00", "20:00"]);
    expect(Number.isNaN(Date.parse(t.nowIso))).toBe(false);
    const mine = (t.bars[ex.id] ?? []).find((b) => b.companyName === "Zeta Unpaid Ltd");
    expect([mine?.bookingNo, mine?.payStatus]).toEqual([unpaid.bookingNo, "unpaid"]);
    // Hall A is part of the Exhibition Centre, so the same booking shows on its row, marked as through the bigger hall.
    const hallA = t.halls.find((h) => h.slug === "exhibition-hall-a")!;
    expect((t.bars[hallA.id] ?? []).find((b) => b.id === unpaid.id)?.via).toBe("Exhibition Centre");
    // The refund still to pay back shows as the booking's status; a single hall as the location gives one row; an unknown one falls back to all halls.
    const aud = await getVenueTimeline({ view: "month", date: D(230), hall: "auditorium" });
    expect(aud.halls.map((h) => h.slug)).toEqual(["auditorium"]);
    expect(Object.values(aud.bars)[0].find((b) => b.id === refund.id)?.payStatus).toBe("refund");
    expect((await getVenueTimeline({ hall: "no-such-hall" })).halls.length).toBeGreaterThan(1);
  });

  it("holidays: add with a type, one per date, change the type, remove; the calendar marks them with their type", async () => {
    const day = D(300);
    const h = await addVenueHoliday(db, { date: day, name: "  Annual stock-taking ", kind: "AUTO_CLUSTER" });
    expect([h.name, h.kind]).toEqual(["Annual stock-taking", "AUTO_CLUSTER"]);
    await expect(addVenueHoliday(db, { date: day, name: "Another", kind: "NATIONAL" })).rejects.toThrow("Annual stock-taking is already on that date.");
    await expect(addVenueHoliday(db, { date: "", name: "x", kind: "NATIONAL" })).rejects.toThrow("Please choose the date.");

    const { getVenueHolidays } = await import("@/lib/venue-holidays-data");
    const before = await getVenueHolidays({});
    expect(before.holidays.find((x) => x.id === h.id)?.kind).toBe("AUTO_CLUSTER");
    expect((await getVenueHolidays({ kind: "NATIONAL" })).holidays.some((x) => x.id === h.id)).toBe(false);
    expect((await getVenueHolidays({ kind: "AUTO_CLUSTER" })).holidays.some((x) => x.id === h.id)).toBe(true);
    expect((await getVenueHolidays({ kind: "bogus" })).filter).toBe("all");

    await setHolidayKind(db, h.id, "NATIONAL");
    expect((await getVenueHolidays({ kind: "NATIONAL" })).holidays.some((x) => x.id === h.id)).toBe(true);
    await expect(setHolidayKind(db, 999_999, "NATIONAL")).rejects.toThrow("could not be found");

    const { getVenueTimeline } = await import("@/lib/venues-data");
    const t = await getVenueTimeline({ view: "day", date: day });
    expect(t.holidays).toEqual([{ date: day, name: "Annual stock-taking", kind: "NATIONAL" }]);

    await deleteHoliday(db, h.id);
    expect((await getVenueHolidays({})).holidays.some((x) => x.id === h.id)).toBe(false);
  });

  it("changing holidays needs Planning's right too (they move every department's machine schedules): a Venue manager only sees them", async () => {
    const { addVenueHolidayAction, setVenueHolidayKindAction, deleteVenueHolidayAction } = await import("@/lib/actions/venues");
    const { getVenueHolidays } = await import("@/lib/venue-holidays-data");
    const [h] = await db.insert(s.holidays).values({ date: D(320), name: "Stock-taking day", kind: "AUTO_CLUSTER" }).returning();
    try {
      current = venueManager();
      expect((await getVenueHolidays({})).canEdit).toBe(false);
      expect((await addVenueHolidayAction({ date: D(321), name: "Not allowed", kind: "NATIONAL" })).ok).toBe(false);
      expect((await setVenueHolidayKindAction(h.id, "NATIONAL")).ok).toBe(false);
      expect((await deleteVenueHolidayAction(h.id)).ok).toBe(false);
      const [still] = await db.select().from(s.holidays).where(eq(s.holidays.id, h.id));
      expect(still.kind).toBe("AUTO_CLUSTER");
      expect(await db.select().from(s.holidays).where(eq(s.holidays.date, D(321)))).toHaveLength(0);

      current = withRole("Manager");
      expect((await getVenueHolidays({})).canEdit).toBe(true);
      const added = await addVenueHolidayAction({ date: D(321), name: "Allowed", kind: "NATIONAL" });
      expect(added.ok).toBe(true);
      expect((await setVenueHolidayKindAction(h.id, "NATIONAL")).ok).toBe(true);
      expect((await deleteVenueHolidayAction(h.id)).ok).toBe(true);
      if (added.ok) expect((await deleteVenueHolidayAction(added.id)).ok).toBe(true);
    } finally {
      current = venueManager();
      await db.delete(s.holidays).where(eq(s.holidays.id, h.id));
    }
  });

  it("a holiday whose type was never chosen takes it from its name (Planning's holidays before this change)", async () => {
    const [r] = await db.insert(s.holidays).values({ date: D(310), name: "Gandhi Jayanti" }).returning();
    const { getVenueHolidays } = await import("@/lib/venue-holidays-data");
    expect((await getVenueHolidays({})).holidays.find((x) => x.id === r.id)?.kind).toBe("NATIONAL");
  });
});
