/**
 * Phase 8: the home page's Venues cards (and the board filters they open), and Venue insights
 * (days booked per hall, money per month, how bookings ended, pencils paid).
 */
import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { approveBooking, createWebsiteBooking } from "@/db/venue-booking-writer";
import { recordOfflinePayment } from "@/db/venue-payment-writer";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { todayInIndia } from "@/lib/tickets";
import type { WebsiteBookingInput } from "@/lib/venues/booking-rules";
import { outcomeRows, receivedLine, rupees } from "@/lib/venues/insight-charts";
import { addDaysTo } from "@/lib/venues/rules";
import { freshDemoData } from "./helpers";
import { db, pool } from "./shared-db";

const skip = !!process.env.SKIP_DB_TESTS;
const venueManager = (): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === "Venue manager")!;
  const grants = buildGrants([{ scopeOwnDepartments: false, permissions: [...r.permissions] }], { allDepartments: true, departments: [] });
  return { id: "00000000-0000-4000-8000-0000000000ac", authUserId: "t", sessionId: "t", name: "Test Venue", email: "v@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000ad", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: "Venue manager" }], grants };
};
let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", async () => ({ db: (await import("./shared-db")).db }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
afterAll(() => pool.end());

const TODAY = todayInIndia();
const NOW = new Date();
const ADMIN = { name: "Asha Admin", userId: null };
const web = (start: string, choice: "later" | "full", name: string): WebsiteBookingInput => ({
  hallSlug: "exhibition-centre",
  eventStartDate: start,
  eventEndDate: start,
  paymentChoice: choice,
  company: { name, gstin: "", address: "", state: "", pincode: "" },
  contact: { name: "Insight Tester", email: "insight@test.example", phone: "9822000011" },
  event: { name: "Insight expo", description: "" },
});

describe.skipIf(skip)("Venues home cards and insights (database)", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    current = venueManager();
  }, 240_000);

  it("home cards count holds ending today, requests and money to collect; the board shows the same bookings", async () => {
    const { getVenueHomeStats, getVenueBookings } = await import("@/lib/venue-bookings-data");
    const before = await getVenueHomeStats();
    const a = await createWebsiteBooking(db, web(addDaysTo(TODAY, 160), "later", "Ends Today Ltd"), NOW);
    // A pencil (as a deposit leaves one) whose hold ends today.
    await db.update(s.venueBookings).set({ status: "PENCIL", pencilExpiresAt: new Date(Date.now() + 60_000) }).where(eq(s.venueBookings.id, a.booking.id));
    const b = await createWebsiteBooking(db, web(addDaysTo(TODAY, 170), "later", "Asks First Ltd"), NOW);
    await db.update(s.venueBookings).set({ status: "REQUESTED", pencilExpiresAt: null }).where(eq(s.venueBookings.id, b.booking.id));
    const after = await getVenueHomeStats();
    expect(after.endingToday - before.endingToday).toBe(1);
    expect(after.awaitingApproval - before.awaitingApproval).toBe(1);
    expect(after.toCollect - before.toCollect).toBe(1); // the pencil (the request has no amount due yet)
    const ending = await getVenueBookings({ show: "ending-today" });
    expect(ending.bookings.length).toBe(after.endingToday);
    expect(ending.bookings.some((x) => x.id === a.booking.id)).toBe(true);
    expect(ending.filters.show).toBe("ending-today");
    expect((await getVenueBookings({ show: "to-collect" })).bookings.length).toBe(after.toCollect);
    expect((await getVenueBookings({ show: "nonsense" })).filters.show).toBe("");
  });

  it("insights: a pencil paid in full shows as booked, as money received this month, and as a paid pencil", async () => {
    const { getVenueInsights, venueInsightFilters } = await import("@/lib/venue-insights");
    const f = await venueInsightFilters({ from: addDaysTo(TODAY, -5), to: addDaysTo(TODAY, 200) });
    const before = await getVenueInsights(f);
    const start = addDaysTo(TODAY, 180);
    const r = await createWebsiteBooking(db, web(start, "later", "Pays Up Ltd"), NOW);
    await approveBooking(db, r.booking.id, ADMIN, NOW); // pay later is a request: approved first
    await recordOfflinePayment(db, r.booking.id, { amountPaise: r.booking.totalPaise, method: "BANK", reference: "UTR 99881", paidOn: TODAY, note: "" }, ADMIN, NOW);
    const after = await getVenueInsights(f);
    const w = (d: typeof before) => d.sources.find((x) => x.source === "WEBSITE") ?? { made: 0, booked: 0, valuePaise: 0 };
    expect(w(after).made - w(before).made).toBe(1);
    expect(w(after).booked - w(before).booked).toBe(1);
    expect(w(after).valuePaise - w(before).valuePaise).toBe(r.booking.totalPaise);
    expect(after.totals.receivedPaise - before.totals.receivedPaise).toBe(r.booking.totalPaise);
    expect(after.pencils.paid - before.pencils.paid).toBe(1);
    // Exhibition: set-up and dismantling days count too (3 days for a one-day event).
    const ex = (d: typeof before) => d.use.find((h) => h.name === "Exhibition Centre")!.booked;
    expect(ex(after) - ex(before)).toBe(3);
  });

  it("charts: the line's total is the Received card, the donut's total is the Made column, and the demo data shows something", async () => {
    const { getVenueInsights, venueInsightFilters } = await import("@/lib/venue-insights");
    const f = await venueInsightFilters({ from: addDaysTo(TODAY, -400), to: addDaysTo(TODAY, 400) });
    const d = await getVenueInsights(f);
    // The demo data has bookings made and money taken, so neither chart is empty.
    expect(d.sources.length).toBeGreaterThan(0);
    expect(d.totals.receivedPaise).toBeGreaterThan(0);

    const line = receivedLine(d.months, d.from, d.to);
    expect(line.length).toBeGreaterThanOrEqual(d.months.length);
    expect(line.reduce((n, p) => n + p.value, 0) * 100).toBeCloseTo(d.totals.receivedPaise, 5);
    const lineOut = renderToStaticMarkup(createElement(TrendChart, { title: "Money received, per month", unit: "received", fmt: "rupees", points: line }));
    expect(/data-chart-total[^>]*>([^<]*)</.exec(lineOut)?.[1]).toBe(rupees(d.totals.receivedPaise));

    const rows = outcomeRows(d.sources);
    expect(rows.reduce((n, r) => n + r.value, 0)).toBe(d.sources.reduce((n, s) => n + s.made, 0));
    const donutOut = renderToStaticMarkup(createElement(BreakdownChart, { title: "How bookings ended", unit: "bookings", rows, kind: "donut" }));
    expect(donutOut).toContain(`>${d.sources.reduce((n, s) => n + s.made, 0).toLocaleString("en-IN")}</span>`);
  });

  it("dates out of order are swapped; a stranger can't open insights", async () => {
    const { venueInsightFilters } = await import("@/lib/venue-insights");
    expect(await venueInsightFilters({ from: "2027-02-01", to: "2027-01-01" })).toEqual({ from: "2027-01-01", to: "2027-02-01" });
    current = null;
    await expect(venueInsightFilters({})).rejects.toBeTruthy();
    current = venueManager();
  });
});
