import { describe, expect, it } from "vitest";
import { websiteBookingSchema } from "./booking-rules";
import { fromPrice, isDate, monthGrid, priceForDate, publicStatus, refundPct, slabText, venueSettingsSchema, weekOf } from "./rules";

const SLABS = [
  { minDays: 30, pct: 90 },
  { minDays: 15, pct: 50 },
  { minDays: 0, pct: 0 },
];

describe("venue rules", () => {
  it("refund slabs at each boundary", () => {
    expect([45, 30, 29, 15, 14, 1, 0].map((d) => refundPct(SLABS, d))).toEqual([90, 90, 50, 50, 0, 0, 0]);
    expect(refundPct([...SLABS].reverse(), 20)).toBe(50);
    expect(slabText(SLABS)).toEqual(["30 days or more before: 90% back", "15 to 29 days before: 50% back", "Under 15 days before: 0% back"]);
  });

  it("settings: a 0-day refund row is needed, rows differ, and the reminder comes before the hold ends", () => {
    const base = { venuePaymentMode: "AT_BOOKING", venuePencilHoldHours: 48, venuePencilRemindHours: 24, venueCheckoutHoldMinutes: 15, venueDepositMinPct: 50, venueBalanceDueDays: 7, venueApprovalPayDays: 3, venueSecurityRefundDays: 7, venueEventReminderDays: 2, venueRefundSlabs: SLABS, venueTerms: "", venueBookingPrefix: "VB" } as const;
    expect(venueSettingsSchema.safeParse(base).success).toBe(true);
    const msg = (o: object) => venueSettingsSchema.safeParse({ ...base, ...o }).error?.issues[0]?.message;
    expect(msg({ venueRefundSlabs: SLABS.slice(0, 2) })).toBe("Add a row for 0 days, so every cancellation has a refund rule.");
    expect(msg({ venueRefundSlabs: [...SLABS, { minDays: 15, pct: 40 }] })).toBe("Each refund row needs a different number of days.");
    expect(msg({ venuePencilRemindHours: 48 })).toBe("The reminder must come before the pencil hold ends.");
    expect(msg({ venueBookingPrefix: "vb" })).toBe("Use capital letters, numbers, dashes and slashes only (for example ACDRI/VB).");
    expect(msg({ venueBookingPrefix: "ACDRI/VB" })).toBeUndefined();
  });

  it("a date's price: the hall's usual price unless that date has its own", () => {
    const day = { hallType: "standard", pricingMode: "day", dayPricePaise: 4500000, setupDayPricePaise: null, hourlyTiers: [] };
    expect(priceForDate(day, null)).toEqual({ dayPaise: 4500000, tiers: [], overridden: false });
    expect(priceForDate(day, { pricePaise: 5000000, tierPrices: null })).toMatchObject({ dayPaise: 5000000, overridden: true });
    const hourly = { hallType: "standard", pricingMode: "hourly", dayPricePaise: null, setupDayPricePaise: null, hourlyTiers: [{ hours: 2, pricePaise: 260000 }, { hours: 4, pricePaise: 470000 }] };
    expect(fromPrice(hourly, { pricePaise: null, tierPrices: [{ hours: 2, pricePaise: 300000 }] })).toBe(300000);
    expect(priceForDate(hourly, { pricePaise: null, tierPrices: [{ hours: 2, pricePaise: 300000 }] }).tiers).toEqual([{ hours: 2, pricePaise: 300000 }, { hours: 4, pricePaise: 470000 }]);
  });

  it("calendar days: weeks start on Monday; a month is whole weeks", () => {
    expect(weekOf("2026-12-10")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    const m = monthGrid("2027-02-14");
    expect([m.first, m.last, m.days[0], m.days.at(-1), m.days.length]).toEqual(["2027-02-01", "2027-02-28", "2027-02-01", "2027-02-28", 28]);
    expect(monthGrid("2026-12-01").days.length).toBe(35);
    expect([isDate("2026-02-29"), isDate("2028-02-29"), isDate("2026-1-1")]).toEqual([false, true, false]);
  });

  it("visitors see staff holds as blocked", () => {
    expect(["OPEN", "BLOCKED", "STAFF_HOLD", "HELD", "PENCILLED", "BOOKED"].map((x) => publicStatus(x as never))).toEqual(["available", "blocked", "blocked", "held", "pencilled", "booked"]);
  });

  it("a website booking's daily schedule is taken as from/to or as the website form's startTime/endTime", () => {
    const base = {
      hallSlug: "exhibition-centre",
      eventStartDate: "2027-01-10",
      eventEndDate: "2027-01-11",
      paymentChoice: "later",
      company: { name: "Expo Org" },
      contact: { name: "Asha Rao", email: "asha@expo.in", phone: "9822012345" },
      event: { name: "Auto Expo" },
    };
    const a = websiteBookingSchema.parse({ ...base, dailySchedule: [{ date: "2027-01-10", startTime: "09:00", endTime: "18:00" }] });
    const b = websiteBookingSchema.parse({ ...base, dailySchedule: [{ date: "2027-01-10", from: "09:00", to: "18:00" }] });
    expect(a.dailySchedule).toEqual([{ date: "2027-01-10", from: "09:00", to: "18:00" }]);
    expect(b.dailySchedule).toEqual(a.dailySchedule);
    expect(websiteBookingSchema.safeParse({ ...base, dailySchedule: [{ date: "2027-01-10", startTime: "9am" }] }).success).toBe(false);
    // A day outside the event (a site that shifted every date a day early) is refused.
    expect(websiteBookingSchema.safeParse({ ...base, dailySchedule: [{ date: "2027-01-09", startTime: "09:00", endTime: "18:00" }] }).success).toBe(false);
  });
});
