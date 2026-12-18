import { describe, expect, it } from "vitest";
import { hourlyTimes, QuoteError } from "./booking-rules";
import { freeSlots, fromMin, isTime, lengthText, slotLabel, slotsOverlap, tierFor, timeLabel, toMin } from "./slots";

const TIERS = [
  { hours: 2, pricePaise: 260000 },
  { hours: 4, pricePaise: 470000 },
  { hours: 8, pricePaise: 860000 },
];

describe("venue time slots", () => {
  it("times to minutes and back, and in words", () => {
    expect(toMin("14:30")).toBe(870);
    expect(fromMin(870)).toBe("14:30");
    expect(fromMin(0)).toBe("00:00");
    expect(["00:00", "09:05", "12:00", "13:00", "14:30", "23:45"].map(timeLabel)).toEqual(["12:00 am", "9:05 am", "12:00 pm", "1:00 pm", "2:30 pm", "11:45 pm"]);
    expect(slotLabel("13:00", "14:00")).toBe("1:00 pm to 2:00 pm");
    expect(["08:00", "8:00", "24:00", "12:60", ""].map(isTime)).toEqual([true, false, false, false, false]);
    expect([60, 90, 45, 120].map(lengthText)).toEqual(["1 hour", "1 hour 30 minutes", "45 minutes", "2 hours"]);
  });

  it("slots that share any time overlap; touching ones don't", () => {
    const a = { from: "13:00", to: "14:00" };
    expect(slotsOverlap(a, { from: "13:30", to: "14:30" })).toBe(true);
    expect(slotsOverlap(a, { from: "12:00", to: "13:01" })).toBe(true);
    expect(slotsOverlap(a, { from: "13:00", to: "14:00" })).toBe(true);
    expect(slotsOverlap(a, { from: "09:00", to: "18:00" })).toBe(true);
    // 1 to 2 and 2:30 to 3:30 fit together, and so do slots that end exactly when the next starts.
    expect(slotsOverlap(a, { from: "14:30", to: "15:30" })).toBe(false);
    expect(slotsOverlap(a, { from: "14:00", to: "15:00" })).toBe(false);
    expect(slotsOverlap(a, { from: "12:00", to: "13:00" })).toBe(false);
  });

  it("a slot is charged at the shortest duration price that covers it", () => {
    expect(tierFor(TIERS, 60)?.hours).toBe(2);
    expect(tierFor(TIERS, 120)?.hours).toBe(2);
    expect(tierFor(TIERS, 121)?.hours).toBe(4);
    expect(tierFor(TIERS, 300)?.hours).toBe(8);
    expect(tierFor(TIERS, 481)).toBeNull();
    expect(tierFor([...TIERS].reverse(), 200)?.hours).toBe(4);
  });

  it("hourly times: a start and an end time, or a start and a duration, inside the opening hours", () => {
    expect(hourlyTimes(TIERS, null, "13:00", "08:00", "20:00", "14:00")).toEqual({ startTime: "13:00", endTime: "14:00", tierHours: 2 });
    expect(hourlyTimes(TIERS, null, "14:30", "08:00", "20:00", "15:30")).toEqual({ startTime: "14:30", endTime: "15:30", tierHours: 2 });
    expect(hourlyTimes(TIERS, 4, "10:00", "08:00", "20:00")).toEqual({ startTime: "10:00", endTime: "14:00", tierHours: 4 });
    expect(() => hourlyTimes(TIERS, null, "14:00", "08:00", "20:00", "14:00")).toThrow("The end time must be after the start time.");
    expect(() => hourlyTimes(TIERS, null, "15:00", "08:00", "20:00", "14:00")).toThrow(QuoteError);
    expect(() => hourlyTimes(TIERS, null, "07:00", "08:00", "20:00", "09:00")).toThrow("Book between 08:00 and 20:00");
    expect(() => hourlyTimes(TIERS, null, "19:00", "08:00", "20:00", "21:00")).toThrow("Book between 08:00 and 20:00");
    expect(() => hourlyTimes(TIERS, null, "08:00", "20:00", "20:00", "18:00")).toThrow(QuoteError);
    expect(() => hourlyTimes(TIERS, null, "08:00", "08:00", "20:00", "17:00")).toThrow("The longest slot is 8 hours");
    expect(() => hourlyTimes(TIERS, null, null, "08:00", "20:00", "10:00")).toThrow("Choose a start time.");
    expect(() => hourlyTimes(TIERS, 3, "10:00", "08:00", "20:00")).toThrow("Choose how many hours you need.");
    expect(() => hourlyTimes(TIERS, 8, "14:00", "08:00", "20:00")).toThrow("Start between 08:00 and 20:00");
  });

  it("the free time of an opening day, around the booked slots", () => {
    const open = { from: "08:00", to: "20:00" };
    expect(freeSlots(open, [])).toEqual([{ from: "08:00", to: "20:00" }]);
    expect(freeSlots(open, [{ from: "13:00", to: "14:00" }])).toEqual([
      { from: "08:00", to: "13:00" },
      { from: "14:00", to: "20:00" },
    ]);
    // Back to back, overlapping and out-of-order bookings, one running past closing time.
    expect(
      freeSlots(open, [
        { from: "15:00", to: "16:00" },
        { from: "08:00", to: "10:00" },
        { from: "10:00", to: "11:30" },
        { from: "11:00", to: "12:00" },
        { from: "19:00", to: "21:00" },
      ]),
    ).toEqual([
      { from: "12:00", to: "15:00" },
      { from: "16:00", to: "19:00" },
    ]);
    expect(freeSlots(open, [{ from: "08:00", to: "20:00" }])).toEqual([]);
    expect(freeSlots(open, [{ from: "00:00", to: "24:00" }])).toEqual([]);
  });
});
