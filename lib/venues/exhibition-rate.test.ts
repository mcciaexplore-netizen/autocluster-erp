import { describe, expect, it } from "vitest";
import { isRateKind, QuoteError, quoteBooking, RATE_KINDS, RATE_KIND_LABEL, type QuoteHall } from "./booking-rules";
import { hallSchema } from "./rules";

// Made-up halls and rates.
const standardHall: QuoteHall = { name: "Demo Seminar Hall", hallType: "standard", pricingMode: "day", dayPricePaise: 1_000_000, exhibitionDayPricePaise: null, setupDayPricePaise: null, hourlyTiers: [], gstPct: "18", securityDepositPaise: 500_000 };
const twoRates: QuoteHall = { ...standardHall, name: "Demo Two Rate Hall", exhibitionDayPricePaise: 1_500_000 };
const expoHall: QuoteHall = { ...twoRates, name: "Demo Expo Hall", hallType: "exhibition", dayPricePaise: 2_000_000, exhibitionDayPricePaise: 3_000_000, setupDayPricePaise: 800_000 };
const hourly: QuoteHall = { ...standardHall, name: "Demo Hourly Hall", pricingMode: "hourly", dayPricePaise: null, hourlyTiers: [{ hours: 4, pricePaise: 300_000 }] };
const none = new Map();

describe("a hall's two day rates (Admin stage A7)", () => {
  it("knows the two kinds and names them plainly", () => {
    expect(RATE_KINDS).toEqual(["STANDARD", "EXHIBITION"]);
    expect(RATE_KIND_LABEL).toEqual({ STANDARD: "Standard rate", EXHIBITION: "Exhibition rate" });
    expect(isRateKind("EXHIBITION")).toBe(true);
    for (const v of ["", "exhibition", "OTHER", null, 1]) expect(isRateKind(v)).toBe(false);
  });

  it("without a choice the price is exactly what it was before: the day rate", () => {
    const a = quoteBooking(standardHall, "2027-03-01", "2027-03-02", null, none);
    const b = quoteBooking(standardHall, "2027-03-01", "2027-03-02", null, none, "STANDARD");
    expect(a).toEqual(b);
    expect(a.subtotalPaise).toBe(2_000_000);
    expect(a.gstPaise).toBe(360_000);
    expect(a.totalPaise).toBe(2_000_000 + 360_000 + 500_000);
    expect(a.lines.map((l) => l.label)).toEqual(["Day, 1 Mar 2027", "Day, 2 Mar 2027"]);
    // a hall that has a second rate still charges the day rate unless the exhibition rate is chosen
    expect(quoteBooking(twoRates, "2027-03-01", "2027-03-02", null, none).subtotalPaise).toBe(2_000_000);
  });

  it("the exhibition rate charges every event day at that rate, says so on each line, and GST and the deposit follow", () => {
    const q = quoteBooking(twoRates, "2027-03-01", "2027-03-03", null, none, "EXHIBITION");
    expect(q.lines).toEqual([
      { date: "2027-03-01", label: "Day (exhibition rate), 1 Mar 2027", paise: 1_500_000 },
      { date: "2027-03-02", label: "Day (exhibition rate), 2 Mar 2027", paise: 1_500_000 },
      { date: "2027-03-03", label: "Day (exhibition rate), 3 Mar 2027", paise: 1_500_000 },
    ]);
    expect(q.subtotalPaise).toBe(4_500_000);
    expect(q.gstPaise).toBe(810_000);
    expect(q.totalPaise).toBe(4_500_000 + 810_000 + 500_000);
  });

  it("a date's own price on the calendar belongs to the standard rate; the exhibition rate stays flat", () => {
    const special = new Map([["2027-03-02", { pricePaise: 1_200_000, tierPrices: null }]]);
    expect(quoteBooking(twoRates, "2027-03-01", "2027-03-02", null, special).subtotalPaise).toBe(1_000_000 + 1_200_000);
    expect(quoteBooking(twoRates, "2027-03-01", "2027-03-02", null, special, "EXHIBITION").subtotalPaise).toBe(3_000_000);
  });

  it("an exhibition-type hall keeps its set-up and dismantling days at the set-up rate", () => {
    const q = quoteBooking(expoHall, "2027-03-10", "2027-03-11", null, none, "EXHIBITION");
    expect(q.lines.map((l) => [l.label.split(",")[0], l.paise])).toEqual([
      ["Set-up day", 800_000],
      ["Event day (exhibition rate)", 3_000_000],
      ["Event day (exhibition rate)", 3_000_000],
      ["Dismantling day", 800_000],
    ]);
    expect(quoteBooking(expoHall, "2027-03-10", "2027-03-11", null, none).subtotalPaise).toBe(800_000 * 2 + 2_000_000 * 2);
  });

  it("a hall with no exhibition rate refuses it, in plain words, and an hourly hall too", () => {
    expect(() => quoteBooking(standardHall, "2027-03-01", "2027-03-01", null, none, "EXHIBITION")).toThrow(QuoteError);
    expect(() => quoteBooking(standardHall, "2027-03-01", "2027-03-01", null, none, "EXHIBITION")).toThrow(/Demo Seminar Hall has no exhibition rate/);
    expect(() => quoteBooking(hourly, "2027-03-01", "2027-03-01", 4, none, "EXHIBITION")).toThrow(/only for halls priced by the day/);
  });

  it("the hall form: the exhibition rate is optional, never below zero, and only for a day-priced hall", () => {
    const base = { id: null, slug: "demo-hall", name: "Demo Hall", capacity: 100, area: "", description: "", layouts: [], amenities: [], hallType: "standard", pricingMode: "day", dayPricePaise: 1_000_000, setupDayPricePaise: null, hourlyTiers: [], openFrom: "08:00", openTo: "20:00", gstPct: 18, securityDepositPaise: 0, pencilAllowed: true, showOnWebsite: false, isActive: true, rateNote: "" };
    const none = hallSchema.safeParse(base);
    expect(none.success && none.data.exhibitionDayPricePaise).toBe(null);
    const some = hallSchema.safeParse({ ...base, exhibitionDayPricePaise: 1_500_000 });
    expect(some.success && some.data.exhibitionDayPricePaise).toBe(1_500_000);
    expect(hallSchema.safeParse({ ...base, exhibitionDayPricePaise: -1 }).success).toBe(false);
    const onHourly = hallSchema.safeParse({ ...base, pricingMode: "hourly", dayPricePaise: null, hourlyTiers: [{ hours: 4, pricePaise: 300_000 }], exhibitionDayPricePaise: 1_500_000 });
    expect(onHourly.success).toBe(false);
    expect(!onHourly.success && onHourly.error.issues[0].message).toMatch(/only for halls priced by the day/);
  });
});
